import { NextResponse } from 'next/server'
import { z } from 'zod'
import { defineRoute } from '@/platform/http/define-route'
import type { Refusal } from '@/platform/http/entry'
import { getClientIP } from '@/lib/rate-limit'
import { requestAdminPasswordReset } from '@/lib/admin-password-reset/request-reset'
import { createRequestResetDeps } from '@/lib/admin-password-reset/supabase-deps'
import { RESET_REQUESTED_MESSAGE, resolvePlatformOrigin } from '@/lib/admin-password-reset/policy'

/**
 * "Forgot password?" from the merchant app. The app does not know which store
 * the person belongs to yet, so the server finds it from the email and sends
 * that store's reset link. The answer never says whether an account exists.
 *
 * Body: `{ "email": string }`. 200 for every well-formed request, 400 for a
 * malformed one, 429 once a limit is reached. Besides the per-address limit
 * declared here, the service also limits per email (`request-reset.ts`).
 */
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const INVALID_EMAIL = 'Enter a valid email address.'

function refusalResponse(refusal: Refusal): Response {
  const headers: Record<string, string> = { ...NO_STORE }
  if (refusal.retryAfterSec !== undefined) headers['Retry-After'] = String(refusal.retryAfterSec)
  const error =
    refusal.code === 'invalid'
      ? INVALID_EMAIL
      : refusal.code === 'rate-limited'
        ? 'Too many reset requests. Please wait a few minutes and try again.'
        : refusal.message
  return NextResponse.json({ error }, { status: refusal.status, headers })
}

export const POST = defineRoute({
  auth: { kind: 'public' },
  rateLimit: { bucket: 'admin-pw-reset:request', per: 'ip', max: 10, window: '15m', onRedisFailure: 'instance' },
  body: z.object({ email: z.string().max(320) }),
  onRefusal: refusalResponse,
  handler: async ({ request, body }) => {
    const platformOrigin = resolvePlatformOrigin(process.env, request.nextUrl.origin)
    if (!platformOrigin) {
      return NextResponse.json({ error: 'Password reset is not available right now.' }, { status: 503, headers: NO_STORE })
    }

    const result = await requestAdminPasswordReset(
      { email: body.email, tenantSlug: null, clientIp: getClientIP(request), platformOrigin },
      createRequestResetDeps(),
    )

    switch (result.status) {
      case 'sent':
        return NextResponse.json({ message: RESET_REQUESTED_MESSAGE }, { headers: NO_STORE })
      case 'invalid-email':
        return NextResponse.json({ error: INVALID_EMAIL }, { status: 400, headers: NO_STORE })
      case 'rate-limited':
        return refusalResponse({
          code: 'rate-limited',
          status: 429,
          message: '',
          retryAfterSec: result.retryAfterSec,
        } as Refusal)
    }
  },
})
