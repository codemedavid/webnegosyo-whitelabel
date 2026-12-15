/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals'
import {
  RECOVERY_MARKER_TTL_MS,
  createRecoveryMarker,
  isValidRecoveryMarker,
  recoveryMarkerSecret,
} from '@/lib/admin-password-reset/recovery-marker'

const SECRET = 'test-secret-not-real'
const USER = '00000000-0000-4000-8000-0000000a0001'
const OTHER = '00000000-0000-4000-8000-0000000a0004'
const NOW = 1_765_000_000_000

describe('recovery marker', () => {
  const marker = createRecoveryMarker(SECRET, USER, NOW)

  it('is valid for the same user until it expires', () => {
    expect(isValidRecoveryMarker(SECRET, marker, USER, NOW)).toBe(true)
    expect(isValidRecoveryMarker(SECRET, marker, USER, NOW + RECOVERY_MARKER_TTL_MS - 1)).toBe(true)
    expect(isValidRecoveryMarker(SECRET, marker, USER, NOW + RECOVERY_MARKER_TTL_MS)).toBe(false)
  })

  it('is refused for another user, another secret, or any edit', () => {
    expect(isValidRecoveryMarker(SECRET, marker, OTHER, NOW)).toBe(false)
    expect(isValidRecoveryMarker('another-secret', marker, USER, NOW)).toBe(false)
    const [u, exp, sig] = marker.split('.')
    expect(isValidRecoveryMarker(SECRET, `${u}.${Number(exp) + 60_000}.${sig}`, USER, NOW)).toBe(false)
    expect(isValidRecoveryMarker(SECRET, `${OTHER}.${exp}.${sig}`, OTHER, NOW)).toBe(false)
    expect(isValidRecoveryMarker(SECRET, `${u}.${exp}.${sig}x`, USER, NOW)).toBe(false)
  })

  it('refuses missing values and a marker that claims to live longer than allowed', () => {
    expect(isValidRecoveryMarker(SECRET, undefined, USER, NOW)).toBe(false)
    expect(isValidRecoveryMarker('', marker, USER, NOW)).toBe(false)
    expect(isValidRecoveryMarker(SECRET, 'garbage', USER, NOW)).toBe(false)
    const farFuture = createRecoveryMarker(SECRET, USER, NOW + 24 * 3600_000)
    expect(isValidRecoveryMarker(SECRET, farFuture, USER, NOW)).toBe(false)
  })

  it('takes its secret from a dedicated variable, else the service key, else none', () => {
    expect(recoveryMarkerSecret({ ADMIN_RESET_MARKER_SECRET: 'a', SUPABASE_SERVICE_ROLE_KEY: 'b' })).toBe('a')
    expect(recoveryMarkerSecret({ SUPABASE_SERVICE_ROLE_KEY: 'b' })).toBe('b')
    expect(recoveryMarkerSecret({})).toBe('')
  })
})
