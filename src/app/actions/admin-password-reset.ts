'use server'

import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { defineAction } from '@/platform/http/define-action'
import { createClient } from '@/lib/supabase/server'
import { getCachedTenantBySlug } from '@/lib/cache'
import { getActionClientIp } from '@/lib/action-rate-limit'
import { asAppUserQueryClient, fetchAppUserScope } from '@/lib/queries/fetch-app-user-scope'
import { requestAdminPasswordReset } from '@/lib/admin-password-reset/request-reset'
import { createRequestResetDeps } from '@/lib/admin-password-reset/supabase-deps'
import { isStoreAccountOf } from '@/lib/admin-password-reset/confirm'
import {
  MAX_ADMIN_PASSWORD_LENGTH,
  RESET_REQUESTED_MESSAGE,
  checkNewPassword,
  newPasswordProblemMessage,
  resolvePlatformOrigin,
} from '@/lib/admin-password-reset/policy'
import {
  RECOVERY_MARKER_COOKIE,
  isValidRecoveryMarker,
  recoveryMarkerCookiePath,
  recoveryMarkerSecret,
} from '@/lib/admin-password-reset/recovery-marker'

export type PasswordResetActionResult =
  | { success: true; message: string }
  | { success: false; error: string }

async function requestOrigin(): Promise<string | null> {
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host')
  if (!host) return null
  const proto = h.get('x-forwarded-proto') ?? 'https'
  return `${proto}://${host}`
}

/** "Forgot password?" on a store's login page. Same answer whether or not the email has an account. */
export const requestAdminPasswordResetAction = defineAction({
  auth: { kind: 'public' },
  // Per address here; the service adds a per-email limit (request-reset.ts).
  rateLimit: { bucket: 'admin-pw-reset:request-web', per: 'ip', max: 10, window: '15m', onRedisFailure: 'instance' },
  args: [z.string().max(100), z.string().max(320)],
  handler: async ({ args: [tenantSlug, email] }): Promise<PasswordResetActionResult> => {
    const tenant = typeof tenantSlug === 'string' ? await getCachedTenantBySlug(tenantSlug) : null
    if (!tenant) return { success: false, error: 'This store could not be found.' }

    const platformOrigin = resolvePlatformOrigin(process.env, await requestOrigin())
    if (!platformOrigin) return { success: false, error: 'Password reset is not available right now. Please try again later.' }

    const result = await requestAdminPasswordReset(
      { email, tenantSlug: tenant.slug, clientIp: await getActionClientIp(), platformOrigin },
      createRequestResetDeps(),
    )

    switch (result.status) {
      case 'sent':
        return { success: true, message: RESET_REQUESTED_MESSAGE }
      case 'invalid-email':
        return { success: false, error: 'Enter a valid email address.' }
      case 'rate-limited':
        return {
          success: false,
          error: `Too many reset requests. Please wait ${Math.max(1, Math.ceil(result.retryAfterSec / 60))} minute(s) and try again.`,
        }
    }
  },
})

/**
 * Save the new password chosen on `/<slug>/login/reset`. Needs the session the
 * reset link created AND the signed marker the link left in this browser, so
 * an ordinary signed-in session cannot use this screen to skip the current
 * password.
 */
// `public`: the caller is checked inside (session, marker and store membership),
// because a reset session belongs to a store that may be paused or lack features.
const passwordArg = z.string().max(MAX_ADMIN_PASSWORD_LENGTH * 4)

export const completeAdminPasswordResetAction = defineAction({
  auth: { kind: 'public' },
  rateLimit: { bucket: 'admin-pw-reset:complete', per: 'ip', max: 10, window: '15m', onRedisFailure: 'instance' },
  args: [z.string().max(100), passwordArg, passwordArg],
  handler: async ({ args: [tenantSlug, password, confirmation] }): Promise<PasswordResetActionResult> => {
    const problem = checkNewPassword(password, confirmation)
    if (problem) return { success: false, error: newPasswordProblemMessage(problem) }

    const tenant = typeof tenantSlug === 'string' ? await getCachedTenantBySlug(tenantSlug) : null
    if (!tenant) return { success: false, error: 'This store could not be found.' }

    const expired = { success: false as const, error: 'This reset link has expired. Ask for a new one from the login page.' }

    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return expired

    const cookieStore = await cookies()
    const marker = cookieStore.get(RECOVERY_MARKER_COOKIE)?.value
    if (!isValidRecoveryMarker(recoveryMarkerSecret(), marker, user.id, Date.now())) return expired

    const { appUser } = await fetchAppUserScope(asAppUserQueryClient(supabase), user.id)
    if (!isStoreAccountOf(appUser, tenant.id)) return expired

    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      // GoTrue's own password rules (strength, leaked-password check) when the project enables them.
      if (error.code === 'weak_password') {
        return { success: false, error: 'That password is too easy to guess, or has appeared in a data breach. Choose another.' }
      }
      if (error.code === 'same_password') {
        return { success: false, error: 'Choose a password different from your old one.' }
      }
      return { success: false, error: 'Could not save the new password. Please try again.' }
    }

    // One use: the marker goes as soon as it has done its job.
    cookieStore.set(RECOVERY_MARKER_COOKIE, '', { path: recoveryMarkerCookiePath(tenant.slug), maxAge: 0 })
    return { success: true, message: 'Your password has been changed.' }
  },
})
