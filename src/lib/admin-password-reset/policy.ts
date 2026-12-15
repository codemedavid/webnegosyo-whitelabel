/**
 * Rules for a store admin (owner or staff) resetting a forgotten password.
 *
 * Pure functions and constants only, so the rules can be tested without a
 * request, a database or Supabase. The flow itself lives in `request-reset.ts`
 * (sending the link) and the `/<slug>/login/confirm` + `/<slug>/login/reset`
 * routes (using it).
 *
 * Security properties the flow keeps:
 * - The answer to "send me a link" never says whether the email has an
 *   account, belongs to this store, or was refused for any other reason.
 * - A link is only ever sent for an `admin` account of the store whose page
 *   asked, so one store's page cannot be used to mail another store's people.
 * - The link itself is Supabase's recovery token: single use, and it expires
 *   on the project's email OTP expiry (Auth settings). Nothing here extends it.
 * - Requests are rate limited per client address and per email address.
 */

import type { RateLimitOptions } from '@/lib/distributed-rate-limit'

/** The same minimum the account settings and staff forms already enforce. */
export const MIN_ADMIN_PASSWORD_LENGTH = 8

/** GoTrue refuses passwords over 72 bytes (bcrypt); say so instead of failing oddly. */
export const MAX_ADMIN_PASSWORD_LENGTH = 72

/** Longest email we bother looking up (RFC 5321 path limit). */
const MAX_EMAIL_LENGTH = 254

/**
 * Reset requests per client address. Generous because a whole store's staff,
 * or many phones behind one Philippine carrier address, can share an IP.
 * A Redis outage degrades to the per-instance limiter, never to no limit:
 * this guards someone else's inbox, not a revenue path.
 */
export const RESET_REQUESTS_PER_ADDRESS: RateLimitOptions = {
  limit: 10,
  windowSec: 15 * 60,
  onRedisFailure: 'instance',
}

/** Reset requests per email address, whoever sends them. */
export const RESET_REQUESTS_PER_EMAIL: RateLimitOptions = {
  limit: 3,
  windowSec: 60 * 60,
  onRedisFailure: 'instance',
}

/** Password changes from a reset link per client address. */
export const RESET_COMPLETIONS_PER_ADDRESS: RateLimitOptions = {
  limit: 10,
  windowSec: 15 * 60,
  onRedisFailure: 'instance',
}

/** What the person sees after asking for a link, whatever happened behind it. */
export const RESET_REQUESTED_MESSAGE =
  'If that email belongs to an account for this store, a reset link is on its way. Check your inbox and spam folder. The link works once and expires after a short time.'

/** Lower-cased and trimmed, or null when it cannot be an email address. */
export function normalizeResetEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (email === '' || email.length > MAX_EMAIL_LENGTH) return null
  // Deliberately loose: one @, something before it, a dot after it, no spaces.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

export type NewPasswordProblem = 'too-short' | 'too-long' | 'mismatch' | 'missing'

/** Why a new password cannot be saved, or null when it can. */
export function checkNewPassword(password: unknown, confirmation: unknown): NewPasswordProblem | null {
  if (typeof password !== 'string' || password === '') return 'missing'
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) return 'too-short'
  if (new TextEncoder().encode(password).length > MAX_ADMIN_PASSWORD_LENGTH) return 'too-long'
  if (password !== confirmation) return 'mismatch'
  return null
}

export function newPasswordProblemMessage(problem: NewPasswordProblem): string {
  switch (problem) {
    case 'missing':
      return 'Enter a new password.'
    case 'too-short':
      return `Use at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`
    case 'too-long':
      return `Use at most ${MAX_ADMIN_PASSWORD_LENGTH} characters.`
    case 'mismatch':
      return 'The two passwords do not match.'
  }
}

/**
 * The platform's own origin (`https://www.webnegosyo.com`), where every reset
 * link lands whatever host the request came from. One origin means one entry
 * in Supabase's redirect allow-list instead of one per custom domain, and the
 * path-based `/<slug>/…` routes work on it for every store.
 */
export function resolvePlatformOrigin(
  env: Record<string, string | undefined>,
  fallbackOrigin: string | null,
): string | null {
  const configured =
    env.NEXT_PUBLIC_APP_URL ??
    env.NEXT_PUBLIC_SITE_URL ??
    (env.PLATFORM_ROOT_DOMAIN ? `https://${env.PLATFORM_ROOT_DOMAIN}` : undefined) ??
    fallbackOrigin ??
    undefined
  if (!configured) return null
  try {
    return new URL(configured).origin
  } catch {
    return null
  }
}

/** Where Supabase sends the person after they press the link in the email. */
export function buildRecoveryRedirectUrl(platformOrigin: string, tenantSlug: string): string {
  return `${platformOrigin}/${encodeURIComponent(tenantSlug)}/login/confirm`
}

export function forgotPasswordPath(tenantSlug: string): string {
  return `/${tenantSlug}/login/forgot`
}

export function resetPasswordPath(tenantSlug: string): string {
  return `/${tenantSlug}/login/reset`
}
