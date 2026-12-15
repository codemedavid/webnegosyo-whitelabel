/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals'
import { isUnauthorizedNotice, resolveLoginBranding, signedInLoginRedirect } from '@/lib/admin-login/login-page'
import { SEED_ACCOUNTS, SEED_STORES, appUserRowOf } from '../../seeders/admin-login'

const cafe = { id: SEED_STORES.cafe.id, slug: SEED_STORES.cafe.slug }

describe('resolveLoginBranding', () => {
  it('uses the store’s name, https logo and brand colour', () => {
    expect(resolveLoginBranding(SEED_STORES.cafe)).toEqual({
      storeName: 'QA Login Cafe',
      logoUrl: 'https://media.webnegosyo.com/qa/login-cafe-logo.png',
      initial: 'Q',
      accent: '#e4572e',
      accentText: '#ffffff',
    })
  })

  it('falls back to the primary colour and the initial when there is no brand colour or logo', () => {
    const b = resolveLoginBranding(SEED_STORES.bistro)
    expect(b.accent).toBe('#0b6e4f')
    expect(b.logoUrl).toBeNull()
  })

  it('picks readable text on a light colour and expands short hex', () => {
    const b = resolveLoginBranding({ slug: 'x', brand_color: '#fe0' })
    expect(b.accent).toBe('#ffee00')
    expect(b.accentText).toBe('#000000')
  })

  it('names the store from its slug when it has no name, and ignores bad colours and non-https logos', () => {
    const b = resolveLoginBranding({ slug: 'kape-ni-juan', brand_color: 'red', primary_color: 'url(x)', logo_url: 'javascript:alert(1)' })
    expect(b.storeName).toBe('Kape Ni Juan')
    expect(b.accent).toBe('#111111')
    expect(b.logoUrl).toBeNull()
    expect(resolveLoginBranding({ slug: 'x', logo_url: 'http://insecure.example/logo.png' }).logoUrl).toBeNull()
  })
})

describe('isUnauthorizedNotice', () => {
  it('reads the middleware’s ?unauthorized=1 as well as the layout’s ?error=unauthorized', () => {
    expect(isUnauthorizedNotice({ unauthorized: '1' })).toBe(true)
    expect(isUnauthorizedNotice({ error: 'unauthorized' })).toBe(true)
    expect(isUnauthorizedNotice({})).toBe(false)
    expect(isUnauthorizedNotice({ error: 'other' })).toBe(false)
  })
})

describe('signedInLoginRedirect', () => {
  it('sends a signed-in owner, staff member or branch cashier straight to the admin', () => {
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.cafeOwner), cafe, {})).toBe('/qa-login-cafe/admin')
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.cafeMakatiCashier), cafe, {})).toBe('/qa-login-cafe/admin')
  })

  it('keeps a safe in-store ?redirect= and drops an unsafe one', () => {
    const owner = appUserRowOf(SEED_ACCOUNTS.cafeOwner)
    expect(signedInLoginRedirect(owner, cafe, { redirect: '/qa-login-cafe/admin/orders' })).toBe('/qa-login-cafe/admin/orders')
    expect(signedInLoginRedirect(owner, cafe, { redirect: '//evil.example' })).toBe('/qa-login-cafe/admin')
    expect(signedInLoginRedirect(owner, cafe, { redirect: '/qa-login-bistro/admin' })).toBe('/qa-login-cafe/admin')
  })

  it('lets a superadmin and platform staff with stores.view through, like the admin gate does', () => {
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.superadmin), cafe, {})).toBe('/qa-login-cafe/admin')
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.platformSupport), cafe, {})).toBe('/qa-login-cafe/admin')
  })

  it('shows the form to anyone signed out, to another store’s account, and whenever the notice is up', () => {
    expect(signedInLoginRedirect(null, cafe, {})).toBeNull()
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.bistroOwner), cafe, {})).toBeNull()
    expect(signedInLoginRedirect(appUserRowOf(SEED_ACCOUNTS.cafeOwner), cafe, { unauthorized: '1' })).toBeNull()
  })
})
