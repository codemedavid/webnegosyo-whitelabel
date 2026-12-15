/**
 * Send a store admin a password reset link, or quietly do nothing.
 *
 * Every outcome the caller can see is the same `{ status: 'sent' }`, except a
 * rate limit, which is decided before any account is looked up and so says
 * nothing about whether one exists. Sending happens through `deps.schedule`
 * (Next's `after()` in production) so the response takes the same time
 * whether or not an email went out.
 */

import {
  RESET_REQUESTS_PER_ADDRESS,
  RESET_REQUESTS_PER_EMAIL,
  buildRecoveryRedirectUrl,
  normalizeResetEmail,
} from './policy'
import type { RateLimitOptions } from '@/lib/distributed-rate-limit'

/** A store login account found by email. */
export interface StoreAdminAccount {
  userId: string
  email: string
  tenantId: string
  tenantSlug: string
}

export interface RequestResetDeps {
  /** Counts one call against `key`; `allowed: false` once the window is full. */
  rateLimit(key: string, options: RateLimitOptions): Promise<{ allowed: boolean; retryAfterSec: number }>
  /** The `admin` account (owner or staff) with this login email, if any. Never a superadmin or platform staff. */
  findStoreAdminByEmail(email: string): Promise<StoreAdminAccount | null>
  /** Ask Supabase to email its recovery link. */
  sendRecoveryEmail(email: string, redirectTo: string): Promise<void>
  /** Run work after the response is sent. Tests run it inline. */
  schedule(work: () => Promise<void>): void
  /** Record a failure without the email address or token. */
  logError(message: string, detail?: Record<string, unknown>): void
}

export interface RequestResetInput {
  email: unknown
  /** The store whose page asked. Null when the merchant app asks (it does not know the store yet). */
  tenantSlug: string | null
  /** Client address, or null when it could not be read. */
  clientIp: string | null
  platformOrigin: string
}

export type RequestResetResult =
  | { status: 'sent' }
  | { status: 'invalid-email' }
  | { status: 'rate-limited'; retryAfterSec: number }

/** Not reversible to the address in logs or Redis keys, still stable per address. */
async function emailKey(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email))
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function requestAdminPasswordReset(
  input: RequestResetInput,
  deps: RequestResetDeps,
): Promise<RequestResetResult> {
  const email = normalizeResetEmail(input.email)
  if (!email) return { status: 'invalid-email' }

  const byAddress = await deps.rateLimit(`admin-pw-reset:ip:${input.clientIp ?? 'unknown'}`, RESET_REQUESTS_PER_ADDRESS)
  if (!byAddress.allowed) return { status: 'rate-limited', retryAfterSec: byAddress.retryAfterSec }

  const byEmail = await deps.rateLimit(`admin-pw-reset:email:${await emailKey(email)}`, RESET_REQUESTS_PER_EMAIL)
  if (!byEmail.allowed) return { status: 'rate-limited', retryAfterSec: byEmail.retryAfterSec }

  const requestedSlug = input.tenantSlug?.toLowerCase() ?? null

  deps.schedule(async () => {
    try {
      const account = await deps.findStoreAdminByEmail(email)
      if (!account) return
      // A store's page only ever mails that store's own people.
      if (requestedSlug !== null && account.tenantSlug.toLowerCase() !== requestedSlug) return
      await deps.sendRecoveryEmail(account.email, buildRecoveryRedirectUrl(input.platformOrigin, account.tenantSlug))
    } catch (error) {
      deps.logError('Admin password reset email failed', {
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  })

  return { status: 'sent' }
}
