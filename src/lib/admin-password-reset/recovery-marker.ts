/**
 * A short-lived, signed cookie that says "this browser just opened a valid
 * reset link for user X". The reset page and its action require it, so the
 * set-a-new-password screen cannot be used by an ordinary signed-in session to
 * skip the current password — only by someone who has the email.
 *
 * Format: `<userId>.<expiresAtMs>.<hmac>`. The key is derived from a
 * server-only secret, never sent anywhere.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

export const RECOVERY_MARKER_COOKIE = 'wn_admin_pw_reset'

/** How long after opening the link the person has to choose a new password. */
export const RECOVERY_MARKER_TTL_MS = 15 * 60 * 1000

const CONTEXT = 'webnegosyo:admin-password-reset:v1'

function sign(secret: string, payload: string): string {
  const key = createHmac('sha256', CONTEXT).update(secret).digest()
  return createHmac('sha256', key).update(payload).digest('base64url')
}

export function createRecoveryMarker(secret: string, userId: string, nowMs: number): string {
  const payload = `${userId}.${nowMs + RECOVERY_MARKER_TTL_MS}`
  return `${payload}.${sign(secret, payload)}`
}

/** True only for an unexpired marker, signed with `secret`, for exactly `userId`. */
export function isValidRecoveryMarker(
  secret: string,
  marker: string | undefined | null,
  userId: string,
  nowMs: number,
): boolean {
  if (!secret || !marker || !userId) return false
  const parts = marker.split('.')
  if (parts.length !== 3) return false
  const [markedUser, expiresRaw, signature] = parts
  if (markedUser !== userId) return false
  const expiresAt = Number(expiresRaw)
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) return false
  if (expiresAt - nowMs > RECOVERY_MARKER_TTL_MS) return false

  const expected = Buffer.from(sign(secret, `${markedUser}.${expiresRaw}`))
  const actual = Buffer.from(signature)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** The server-only secret the marker is signed with. Empty when unset: then every marker is refused. */
export function recoveryMarkerSecret(env: Record<string, string | undefined> = process.env): string {
  return env.ADMIN_RESET_MARKER_SECRET ?? env.SUPABASE_SERVICE_ROLE_KEY ?? ''
}

export function recoveryMarkerCookiePath(tenantSlug: string): string {
  return `/${tenantSlug}/login`
}
