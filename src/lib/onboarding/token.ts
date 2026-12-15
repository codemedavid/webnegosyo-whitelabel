/**
 * The buyer's key to their set-up wizard.
 *
 * The checkout lead's reference number is NOT a secret (four characters a day,
 * printed on screen and in chats), so the wizard — which creates a store and
 * its owner login — is opened with a separate 256-bit token. Only its sha256
 * is stored: a leaked database row cannot be replayed into someone's wizard.
 */

import { createHash, randomBytes } from 'crypto'

const TOKEN_BYTES = 32
/** base64url of 32 bytes, no padding. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export interface OnboardingToken {
  token: string
  hash: string
}

export function hashOnboardingToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function createOnboardingToken(): OnboardingToken {
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  return { token, hash: hashOnboardingToken(token) }
}

/** Shape check before any database read, so junk never costs a query. */
export function isWellFormedOnboardingToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value)
}

/** How long a paid buyer's set-up link opens the wizard before it must be reissued. */
export const ONBOARDING_LINK_TTL_DAYS = 14

export function onboardingLinkExpiry(nowMs: number = Date.now()): string {
  return new Date(nowMs + ONBOARDING_LINK_TTL_DAYS * 86_400_000).toISOString()
}

/**
 * Whether a set-up link may still open the wizard.
 *
 * Expiry only bites while the buyer has not handed in their details
 * (`awaiting_details`): that is the stage where the link can still create a
 * store and its owner login. Once the build has started the link only shows
 * progress and the launch checklist for a store that already exists, so it
 * keeps working. A link with no expiry (issued before expiry existed) keeps
 * working until it is reissued.
 */
export function isOnboardingLinkOpen(
  onboarding: { status: string; tokenExpiresAt?: string | null },
  nowMs: number = Date.now(),
): boolean {
  if (onboarding.status !== 'awaiting_details') return true
  if (!onboarding.tokenExpiresAt) return true
  const expiresMs = Date.parse(onboarding.tokenExpiresAt)
  // An unreadable date is treated as expired: fail closed.
  return !Number.isNaN(expiresMs) && expiresMs > nowMs
}
