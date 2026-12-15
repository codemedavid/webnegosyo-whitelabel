/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals'
import {
  buildRecoveryRedirectUrl,
  checkNewPassword,
  normalizeResetEmail,
  resolvePlatformOrigin,
  MIN_ADMIN_PASSWORD_LENGTH,
} from '@/lib/admin-password-reset/policy'

describe('normalizeResetEmail', () => {
  it.each([
    ['  Owner+Cafe@WebNegosyo.test ', 'owner+cafe@webnegosyo.test'],
    ['a@b.co', 'a@b.co'],
  ])('keeps %j as %j', (raw, expected) => expect(normalizeResetEmail(raw)).toBe(expected))

  it.each([[''], ['   '], ['no-at-sign'], ['two@@x.com'], ['sp ace@x.com'], ['a@nodot'], [null], [42], [`${'a'.repeat(250)}@x.com`]])(
    'refuses %j',
    (raw) => expect(normalizeResetEmail(raw)).toBeNull(),
  )
})

describe('checkNewPassword', () => {
  it('accepts a long enough matching password', () => {
    expect(checkNewPassword('kape-at-pandesal', 'kape-at-pandesal')).toBeNull()
  })
  it('wants the same minimum as the rest of the admin', () => {
    expect(MIN_ADMIN_PASSWORD_LENGTH).toBe(8)
    expect(checkNewPassword('1234567', '1234567')).toBe('too-short')
    expect(checkNewPassword('12345678', '12345678')).toBeNull()
  })
  it('refuses a mismatch, an empty value and anything over 72 bytes', () => {
    expect(checkNewPassword('kape-at-pandesal', 'kape-at-pandesaL')).toBe('mismatch')
    expect(checkNewPassword('', '')).toBe('missing')
    expect(checkNewPassword(undefined, undefined)).toBe('missing')
    // 25 three-byte characters = 75 bytes, though only 25 "characters".
    const wide = 'ñ'.repeat(10) + '₱'.repeat(25)
    expect(checkNewPassword(wide, wide)).toBe('too-long')
  })
})

describe('resolvePlatformOrigin', () => {
  it('prefers the configured app URL and keeps only its origin', () => {
    expect(resolvePlatformOrigin({ NEXT_PUBLIC_APP_URL: 'https://www.webnegosyo.com/some/path' }, 'https://cafe.ph')).toBe(
      'https://www.webnegosyo.com',
    )
  })
  it('falls back through site URL, root domain, then the request origin', () => {
    expect(resolvePlatformOrigin({ NEXT_PUBLIC_SITE_URL: 'https://site.example' }, null)).toBe('https://site.example')
    expect(resolvePlatformOrigin({ PLATFORM_ROOT_DOMAIN: 'webnegosyo.com' }, null)).toBe('https://webnegosyo.com')
    expect(resolvePlatformOrigin({}, 'http://localhost:3100')).toBe('http://localhost:3100')
    expect(resolvePlatformOrigin({}, null)).toBeNull()
    expect(resolvePlatformOrigin({ NEXT_PUBLIC_APP_URL: 'not a url' }, null)).toBeNull()
  })
})

describe('buildRecoveryRedirectUrl', () => {
  it('lands on the store’s confirm route on the platform origin', () => {
    expect(buildRecoveryRedirectUrl('https://www.webnegosyo.com', 'qa-login-cafe')).toBe(
      'https://www.webnegosyo.com/qa-login-cafe/login/confirm',
    )
  })
})
