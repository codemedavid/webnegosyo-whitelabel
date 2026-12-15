import { NextResponse, type NextRequest } from 'next/server'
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
 * malformed one, 429 once a limit is reached.
 */
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(request: NextRequest) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400, headers: NO_STORE })
  }
  const email = typeof body === 'object' && body !== null ? (body as { email?: unknown }).email : undefined

  const platformOrigin = resolvePlatformOrigin(process.env, request.nextUrl.origin)
  if (!platformOrigin) {
    return NextResponse.json({ error: 'Password reset is not available right now.' }, { status: 503, headers: NO_STORE })
  }

  const result = await requestAdminPasswordReset(
    { email, tenantSlug: null, clientIp: getClientIP(request), platformOrigin },
    createRequestResetDeps(),
  )

  switch (result.status) {
    case 'sent':
      return NextResponse.json({ message: RESET_REQUESTED_MESSAGE }, { headers: NO_STORE })
    case 'invalid-email':
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400, headers: NO_STORE })
    case 'rate-limited':
      return NextResponse.json(
        { error: 'Too many reset requests. Please wait a few minutes and try again.' },
        { status: 429, headers: { ...NO_STORE, 'Retry-After': String(result.retryAfterSec) } },
      )
  }
}
