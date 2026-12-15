/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals'
import { isStoreAccountOf, readConfirmParams, resetLinkProblemMessage } from '@/lib/admin-password-reset/confirm'
import { SEED_ACCOUNTS, SEED_STORES, appUserRowOf } from '../../seeders/admin-login'

const q = (s: string) => new URLSearchParams(s)

describe('readConfirmParams', () => {
  it('takes a recovery token hash', () => {
    expect(readConfirmParams(q('token_hash=pkce_0123456789abcdef0123&type=recovery'))).toEqual({
      kind: 'token',
      tokenHash: 'pkce_0123456789abcdef0123',
    })
  })
  it('reports Supabase’s own error (expired or used link)', () => {
    expect(readConfirmParams(q('error=access_denied&error_code=otp_expired'))).toEqual({
      kind: 'supabase-error',
      code: 'otp_expired',
    })
  })
  it.each([
    ['no params', ''],
    ['another link type', 'token_hash=0123456789abcdef0123&type=signup'],
    ['a malformed token', 'token_hash=<script>alert(1)</script>&type=recovery'],
    ['a short token', 'token_hash=abc&type=recovery'],
  ])('ignores %s', (_label, search) => expect(readConfirmParams(q(search)).kind).toBe('nothing'))
})

describe('isStoreAccountOf', () => {
  const cafe = SEED_STORES.cafe.id
  it('accepts owners, staff and branch staff of this store', () => {
    expect(isStoreAccountOf(appUserRowOf(SEED_ACCOUNTS.cafeOwner), cafe)).toBe(true)
    expect(isStoreAccountOf(appUserRowOf(SEED_ACCOUNTS.cafeMakatiCashier), cafe)).toBe(true)
  })
  it('refuses another store’s account, superadmins, platform staff and nobody', () => {
    expect(isStoreAccountOf(appUserRowOf(SEED_ACCOUNTS.bistroOwner), cafe)).toBe(false)
    expect(isStoreAccountOf(appUserRowOf(SEED_ACCOUNTS.superadmin), cafe)).toBe(false)
    expect(isStoreAccountOf(appUserRowOf(SEED_ACCOUNTS.platformSupport), cafe)).toBe(false)
    expect(isStoreAccountOf(null, cafe)).toBe(false)
  })
})

describe('resetLinkProblemMessage', () => {
  it('explains each problem and ignores anything else', () => {
    expect(resetLinkProblemMessage('expired')).toMatch(/expired or was already used/)
    expect(resetLinkProblemMessage('wrong-store')).toMatch(/different store/)
    expect(resetLinkProblemMessage('<b>hi</b>')).toBeNull()
    expect(resetLinkProblemMessage(undefined)).toBeNull()
  })
})
