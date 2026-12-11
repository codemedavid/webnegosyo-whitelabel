'use server'

/**
 * "Who to ask" writes (plan 2026-12-11-subscriptions-everyone-can-see.md).
 *
 * Who may do what, checked HERE from the caller's own session:
 *  - subscriptions.view : see the worklist and LOG that they asked a store
 *    (everyone on the team asks; a log keeps two people from asking twice).
 *  - subscriptions.edit : set a plan, assign who asks, approve/reject receipts
 *    (each of these changes what a store owes or whether it is paid).
 * All writes are service role; the new tables have no client grants.
 */

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getConsoleCaller } from '@/lib/platform-staff/guard'
import { hasPlatformPermission, type PlatformPermission } from '@/lib/platform-staff/permissions'
import { createAdminClient } from '@/lib/supabase/admin'
import { createSupabaseSubscriptionStore } from '@/lib/billing/subscription-repository'
import { markPaid } from '@/lib/billing/subscription-service'
import { PLAN_CODES, PLANS } from '@/lib/billing/plans'
import { addDayKeys, isDayKey } from '@/lib/billing/current-bill'

const NOT_ALLOWED = 'You do not have access to do that.'
const WORKLIST_PATH = '/superadmin/subscriptions/collections'

type Result<T = undefined> = { success: true; data?: T } | { success: false; error: string }

async function callerWith(permission: PlatformPermission): Promise<string | null> {
  const caller = await getConsoleCaller()
  if (!caller || !hasPlatformPermission(caller.appUser, permission)) return null
  return caller.user.id
}

function fail(error: unknown, fallback: string): { success: false; error: string } {
  return { success: false, error: error instanceof Error ? error.message : fallback }
}

function refresh(tenantId?: string) {
  revalidatePath(WORKLIST_PATH)
  revalidatePath('/superadmin/subscriptions')
  if (tenantId) revalidatePath(`/superadmin/tenants/${tenantId}`)
}

// ---------------------------------------------------------------------------
// Log an ask
// ---------------------------------------------------------------------------

const dayKey = z.string().refine(isDayKey, 'Pick a date.')

const contactSchema = z.object({
  tenantId: z.string().uuid(),
  channel: z.enum(['messenger', 'sms', 'call', 'email', 'in_person', 'other']),
  note: z.string().trim().max(1000).optional().transform((value) => value || null),
  promisedOn: dayKey.nullish(),
  nextFollowUp: dayKey.nullish(),
})

export async function logCollectionContactAction(input: z.input<typeof contactSchema>): Promise<Result> {
  const staffId = await callerWith('subscriptions.view')
  if (!staffId) return { success: false, error: NOT_ALLOWED }
  const parsed = contactSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' }

  try {
    const { data, error } = await createAdminClient()
      .from('subscription_collection_contacts')
      .insert({
        tenant_id: parsed.data.tenantId,
        staff_user_id: staffId,
        channel: parsed.data.channel,
        note: parsed.data.note,
        promised_on: parsed.data.promisedOn ?? null,
        next_follow_up: parsed.data.nextFollowUp ?? null,
      })
      .select('id')
    if (error || !data || data.length !== 1) throw new Error(error?.message ?? 'The note was not saved.')
    refresh(parsed.data.tenantId)
    return { success: true }
  } catch (error) {
    return fail(error, 'Could not save the note.')
  }
}

// ---------------------------------------------------------------------------
// Assign who asks
// ---------------------------------------------------------------------------

export async function assignCollectorAction(tenantId: string, collectorUserId: string | null): Promise<Result> {
  const staffId = await callerWith('subscriptions.edit')
  if (!staffId) return { success: false, error: NOT_ALLOWED }
  if (!z.string().uuid().safeParse(tenantId).success) return { success: false, error: 'Unknown store.' }
  if (collectorUserId !== null && !z.string().uuid().safeParse(collectorUserId).success) {
    return { success: false, error: 'Unknown team member.' }
  }

  try {
    const admin = createAdminClient()
    if (collectorUserId) {
      // Only a team account may own a store's collections.
      const { data: member } = await admin
        .from('app_users')
        .select('role')
        .eq('user_id', collectorUserId)
        .maybeSingle()
      if (!member || !['superadmin', 'platform_staff'].includes(member.role)) {
        return { success: false, error: 'That person is not on the team.' }
      }
    }
    const { data, error } = await admin
      .from('tenant_subscriptions')
      .update({ collector_user_id: collectorUserId, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId)
      .select('tenant_id')
    if (error) throw new Error(error.message)
    if (!data || data.length !== 1) return { success: false, error: 'Set this store’s plan first.' }
    refresh(tenantId)
    return { success: true }
  } catch (error) {
    return fail(error, 'Could not assign the store.')
  }
}

// ---------------------------------------------------------------------------
// Set the plan a store agreed to
// ---------------------------------------------------------------------------

const planSchema = z.object({
  tenantId: z.string().uuid(),
  planCode: z.enum(PLAN_CODES),
  monthlyPricePhp: z.coerce.number().finite().min(0).max(100000),
  billingMonths: z.coerce.number().int().min(1).max(12),
  cyclePricePhp: z.coerce.number().finite().min(0).max(100000),
  /**
   * Only for a store with no due date yet: the day its first bill is due.
   * Never changes an existing paid_through: that would give away (or take
   * back) paid time with no ledger row behind it.
   */
  firstDueDay: dayKey.nullish(),
})

export async function setStorePlanAction(input: z.input<typeof planSchema>): Promise<Result> {
  const staffId = await callerWith('subscriptions.edit')
  if (!staffId) return { success: false, error: NOT_ALLOWED }
  const parsed = planSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'Check the plan.' }
  const plan = parsed.data
  if (plan.planCode !== 'free' && plan.planCode !== 'custom' && plan.cyclePricePhp === 0) {
    return { success: false, error: 'A billed plan needs a price.' }
  }

  try {
    const admin = createAdminClient()
    const { data: existing, error: readError } = await admin
      .from('tenant_subscriptions')
      .select('tenant_id, paid_through')
      .eq('tenant_id', plan.tenantId)
      .maybeSingle()
    if (readError) throw new Error(readError.message)

    const terms = {
      plan_code: plan.planCode,
      monthly_price_php: plan.monthlyPricePhp,
      billing_months: plan.billingMonths,
      cycle_price_php: plan.cyclePricePhp,
      plan_confirmed_at: new Date().toISOString(),
      plan_confirmed_by: staffId,
      updated_at: new Date().toISOString(),
    }
    const firstPaidThrough = plan.firstDueDay ? addDayKeys(plan.firstDueDay, -1) : null

    if (!existing) {
      const { data, error } = await admin
        .from('tenant_subscriptions')
        .insert({ tenant_id: plan.tenantId, status: 'active', paid_through: firstPaidThrough, ...terms })
        .select('tenant_id')
      if (error || !data || data.length !== 1) throw new Error(error?.message ?? 'The plan was not saved.')
    } else {
      const patch = existing.paid_through ? terms : { ...terms, paid_through: firstPaidThrough }
      const { data, error } = await admin
        .from('tenant_subscriptions')
        .update(patch)
        .eq('tenant_id', plan.tenantId)
        .select('tenant_id')
      if (error || !data || data.length !== 1) throw new Error(error?.message ?? 'The plan was not saved.')
    }

    refresh(plan.tenantId)
    revalidatePath('/[tenant]/subscription', 'page')
    return { success: true }
  } catch (error) {
    return fail(error, 'Could not save the plan.')
  }
}

// ---------------------------------------------------------------------------
// Check a receipt
// ---------------------------------------------------------------------------

const reviewSchema = z.discriminatedUnion('decision', [
  z.object({ submissionId: z.string().uuid(), decision: z.literal('approve') }),
  z.object({
    submissionId: z.string().uuid(),
    decision: z.literal('reject'),
    reason: z.string().trim().min(3, 'Say why, so the store can fix it.').max(300),
  }),
])

interface SubmissionRow {
  id: string
  tenant_id: string
  amount_php: number
  method: string
  reference: string
  status: string
}

/**
 * Approve = claim the receipt (pending → approved, compare-and-set), then
 * record the payment through `markPaid` (ledger first, then paid_through), then
 * link the ledger row. If recording fails the claim is given back, so the
 * receipt returns to the queue instead of reading "approved" with nothing paid.
 */
export async function reviewReceiptAction(input: z.input<typeof reviewSchema>): Promise<Result<{ periodEnd?: string }>> {
  const staffId = await callerWith('subscriptions.edit')
  if (!staffId) return { success: false, error: NOT_ALLOWED }
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'Check the review.' }

  const admin = createAdminClient()
  const now = new Date().toISOString()

  const claim = await admin
    .from('subscription_payment_submissions')
    .update(
      parsed.data.decision === 'approve'
        ? { status: 'approved', reviewed_by: staffId, reviewed_at: now }
        : { status: 'rejected', reviewed_by: staffId, reviewed_at: now, reject_reason: parsed.data.reason }
    )
    .eq('id', parsed.data.submissionId)
    .eq('status', 'pending')
    .select('id, tenant_id, amount_php, method, reference, status')
  if (claim.error) return fail(new Error(claim.error.message), 'Could not update the receipt.')
  const submission = (claim.data?.[0] ?? null) as SubmissionRow | null
  if (!submission) return { success: false, error: 'Someone already checked this receipt.' }

  if (parsed.data.decision === 'reject') {
    refresh(submission.tenant_id)
    return { success: true }
  }

  try {
    const { data: subscription } = await admin
      .from('tenant_subscriptions')
      .select('billing_months, plan_code')
      .eq('tenant_id', submission.tenant_id)
      .maybeSingle()
    const periodMonths = subscription?.billing_months ?? PLANS.monthly_649.billingMonths
    const result = await markPaid(
      createSupabaseSubscriptionStore(admin),
      {
        tenantId: submission.tenant_id,
        amountPhp: Number(submission.amount_php),
        periodMonths,
        method: submission.method,
        reference: submission.reference,
        note: `Receipt ${submission.id}`,
        recordedBy: staffId,
      },
      now
    )

    const { data: payment } = await admin
      .from('subscription_payments')
      .select('id')
      .eq('tenant_id', submission.tenant_id)
      .eq('note', `Receipt ${submission.id}`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (payment?.id) {
      await admin.from('subscription_payment_submissions').update({ payment_id: payment.id }).eq('id', submission.id)
    }

    refresh(submission.tenant_id)
    revalidatePath('/[tenant]/admin', 'layout')
    return { success: true, data: { periodEnd: result.periodEnd } }
  } catch (error) {
    await admin
      .from('subscription_payment_submissions')
      .update({ status: 'pending', reviewed_by: null, reviewed_at: null })
      .eq('id', submission.id)
      .eq('status', 'approved')
      .is('payment_id', null)
    return fail(error, 'Could not record the payment. The receipt is back in the queue.')
  }
}
