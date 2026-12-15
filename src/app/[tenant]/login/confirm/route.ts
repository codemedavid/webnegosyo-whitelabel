import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { signOutThisDevice } from '@/lib/supabase/sign-out'
import { getCachedTenantBySlug } from '@/lib/cache'
import { asAppUserQueryClient, fetchAppUserScope } from '@/lib/queries/fetch-app-user-scope'
import { isStoreAccountOf, readConfirmParams, type ResetLinkProblem } from '@/lib/admin-password-reset/confirm'
import { forgotPasswordPath, resetPasswordPath } from '@/lib/admin-password-reset/policy'
import {
  RECOVERY_MARKER_COOKIE,
  RECOVERY_MARKER_TTL_MS,
  createRecoveryMarker,
  recoveryMarkerCookiePath,
  recoveryMarkerSecret,
} from '@/lib/admin-password-reset/recovery-marker'

/**
 * Where the password reset email lands. Uses the one-time token (Supabase
 * spends it here, so the same link cannot be used twice), checks the account
 * belongs to this store, marks this browser as allowed to choose a new
 * password for the next few minutes, and moves on to the reset form.
 *
 * Never cached: every hit spends or refuses a token.
 */
export const dynamic = 'force-dynamic'

/**
 * `redirect()` (not a returned NextResponse) so the session cookies the
 * cookie-bound client wrote through `cookies()` go out with it, as in
 * Supabase's own server-side confirm route.
 */
function goTo(path: string, problem?: ResetLinkProblem): never {
  redirect(problem ? `${path}?link=${problem}` : path)
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params
  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) return new NextResponse('Not found', { status: 404 })

  const forgot = forgotPasswordPath(tenantSlug)
  const confirm = readConfirmParams(request.nextUrl.searchParams)
  if (confirm.kind !== 'token') goTo(forgot, 'expired')

  const supabase = await createClient()
  const { data, error } = await supabase.auth.verifyOtp({ type: 'recovery', token_hash: confirm.tokenHash })
  if (error || !data.user) goTo(forgot, 'expired')

  const { appUser } = await fetchAppUserScope(asAppUserQueryClient(supabase), data.user.id)
  if (!isStoreAccountOf(appUser, tenant.id)) {
    await signOutThisDevice(supabase)
    goTo(forgot, 'wrong-store')
  }

  const secret = recoveryMarkerSecret()
  if (!secret) {
    await signOutThisDevice(supabase)
    goTo(forgot, 'expired')
  }

  const cookieStore = await cookies()
  cookieStore.set(RECOVERY_MARKER_COOKIE, createRecoveryMarker(secret, data.user.id, Date.now()), {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax',
    path: recoveryMarkerCookiePath(tenantSlug),
    maxAge: Math.floor(RECOVERY_MARKER_TTL_MS / 1000),
  })
  goTo(resetPasswordPath(tenantSlug))
}
