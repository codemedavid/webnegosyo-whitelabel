import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { checkRateLimit, type RateLimitOptions } from '@/lib/distributed-rate-limit'
import { createClient } from '@/lib/supabase/server'
import { MAX_RECEIPT_BYTES, MAX_RECEIPT_UPLOAD_REQUEST_BYTES, RECEIPT_TOO_LARGE_MESSAGE, sniffReceiptType } from '@/lib/expenses/receipts/rules'
import { toBusinessDayKey } from '@/lib/inventory/business-day'
import {
  SUBSCRIPTION_RECEIPT_BUCKET,
  isDuplicateReference,
  mayPayForStore,
  paidOnProblem,
  receiptObjectPath,
  receiptSubmissionSchema,
  type PayingAccount,
} from '@/lib/billing/receipt-submission'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' }
/** Per person. A store sends one receipt a month; 10 an hour is generous. */
const BURST: RateLimitOptions = { limit: 10, windowSec: 3600, onRedisFailure: 'instance' }

function jsonError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE })
}

async function readForm(request: NextRequest): Promise<FormData | 'too_large' | null> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_RECEIPT_UPLOAD_REQUEST_BYTES) return 'too_large'
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_RECEIPT_UPLOAD_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined)
      return 'too_large'
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  chunks.reduce((offset, chunk) => (body.set(chunk, offset), offset + chunk.byteLength), 0)
  return new Request(request.url, {
    method: 'POST',
    body: new Blob([body as BlobPart]),
    headers: { 'content-type': request.headers.get('content-type') ?? '' },
  })
    .formData()
    .catch(() => null)
}

/**
 * POST /api/subscription/receipts — multipart: tenantId, amountPhp, method,
 * reference, paidOn, note?, file? → `{ id, reviewDueAt }`.
 *
 * The web subscription page (cookie session). The caller must be the owner or
 * a store-wide admin of THAT store, read from their own `app_users` row; only
 * then does the service role write the private file and the row. The file's
 * type comes from its first bytes. Nothing here pays anything: the team checks
 * it and approving it writes the ledger.
 *
 * 400 bad form · 401 signed out · 403 not this store's owner/admin ·
 * 409 reference already sent · 413 too big · 415 not a photo/PDF · 429 slow down.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return jsonError('Please sign in again.', 401)

  if (!(await checkRateLimit(`subscription-receipt:${user.id}`, BURST)).allowed) {
    return jsonError('Too many receipts sent. Try again in an hour, or message us.', 429)
  }

  const form = await readForm(request)
  if (form === 'too_large') return jsonError(RECEIPT_TOO_LARGE_MESSAGE, 413)
  if (!form) return jsonError('Send the form again.', 400)

  const parsed = receiptSubmissionSchema.safeParse({
    tenantId: form.get('tenantId'),
    amountPhp: form.get('amountPhp'),
    method: form.get('method'),
    reference: form.get('reference'),
    paidOn: form.get('paidOn'),
    note: form.get('note') ?? undefined,
  })
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? 'Check the form and try again.', 400)
  const submission = parsed.data

  const dateProblem = paidOnProblem(submission.paidOn, toBusinessDayKey(new Date().toISOString()))
  if (dateProblem) return jsonError(dateProblem, 400)

  const { data: account } = await supabase
    .from('app_users')
    .select('role, tenant_id, is_owner, outlet_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!mayPayForStore(account as PayingAccount | null, submission.tenantId)) {
    return jsonError('Only the store owner can send a payment receipt.', 403)
  }

  const file = form.get('file')
  let bytes: Uint8Array | null = null
  let extension: string | null = null
  let mime: string | null = null
  if (file instanceof Blob && file.size > 0) {
    if (file.size > MAX_RECEIPT_BYTES) return jsonError(RECEIPT_TOO_LARGE_MESSAGE, 413)
    bytes = new Uint8Array(await file.arrayBuffer())
    const sniffed = sniffReceiptType(bytes)
    if (!sniffed) return jsonError('Send a photo (JPG, PNG, WEBP) or a PDF of the receipt.', 415)
    extension = sniffed.extension
    mime = sniffed.mime
  }

  const { createAdminClient, ADMIN_QUERY_TIMEOUT_MS } = await import('@/lib/supabase/admin')
  const admin = createAdminClient({ timeoutMs: ADMIN_QUERY_TIMEOUT_MS })
  const id = randomUUID()
  const path = bytes && extension ? receiptObjectPath(submission.tenantId, id, extension) : null

  if (path && bytes && mime) {
    const { error } = await admin.storage
      .from(SUBSCRIPTION_RECEIPT_BUCKET)
      .upload(path, bytes, { contentType: mime, upsert: false, cacheControl: 'no-store' })
    if (error) {
      console.error('[subscription/receipts] upload failed', { tenantId: submission.tenantId, error: error.message })
      return jsonError('Could not save the receipt. Try again.', 500)
    }
  }

  const { data, error } = await admin
    .from('subscription_payment_submissions')
    .insert({
      id,
      tenant_id: submission.tenantId,
      submitted_by: user.id,
      amount_php: submission.amountPhp,
      method: submission.method,
      reference: submission.reference,
      paid_on: submission.paidOn,
      receipt_path: path,
      note: submission.note,
    })
    .select('id, review_due_at')

  if (error || !data || data.length !== 1) {
    if (path) await admin.storage.from(SUBSCRIPTION_RECEIPT_BUCKET).remove([path]).catch(() => undefined)
    if (isDuplicateReference(error)) return jsonError('That reference number was already sent. We are checking it.', 409)
    console.error('[subscription/receipts] insert failed', { tenantId: submission.tenantId, code: error?.code ?? null })
    return jsonError('Could not save the receipt. Try again.', 500)
  }

  revalidatePath('/superadmin/subscriptions/collections')
  return NextResponse.json({ id: data[0].id, reviewDueAt: data[0].review_due_at }, { status: 201, headers: NO_STORE })
}
