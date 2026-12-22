/** @jest-environment node */

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/facebook/pages/route'
import { createClient } from '@/lib/supabase/server'
import { getTenantUserAccessToken } from '@/lib/facebook/page-tokens'
import { exchangeCodeForToken, getUserPages } from '@/lib/facebook-api'
import { GET as initiate } from '@/app/api/auth/facebook/route'
import { GET as callback } from '@/app/api/auth/facebook/callback/route'
import { POST as connect } from '@/app/api/auth/facebook/connect/route'
import { POST as disconnect } from '@/app/api/auth/facebook/disconnect/route'

jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))
jest.mock('@/lib/facebook/page-tokens', () => ({
  getTenantUserAccessToken: jest.fn(),
  getTenantPageByPageId: jest.fn().mockResolvedValue(null),
}))
jest.mock('@/lib/facebook-api', () => ({
  getUserPages: jest.fn(),
  exchangeCodeForToken: jest.fn().mockResolvedValue('short-token'),
  getLongLivedToken: jest.fn().mockResolvedValue({ access_token: 'long-token' }),
  subscribePageToWebhook: jest.fn(),
  unsubscribePageFromWebhook: jest.fn(),
}))

function mockCaller(appUser: unknown, signedIn = true, userId = 'staff-1') {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: appUser }),
    single: jest.fn().mockResolvedValue({ data: { slug: 'sample-demo', domain: 'sampledemoweb.com' } }),
  }
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: signedIn ? { id: userId } : null } }) },
    from: jest.fn((table) => table === 'facebook_pages'
      ? { ...query, single: jest.fn().mockResolvedValue({ data: { id: 'temp-1' } }) }
      : query),
  } as never)
  return query
}

function postRequest(path: string) {
  return new NextRequest(`https://example.test${path}`, {
    method: 'POST',
    headers: { origin: 'https://example.test', host: 'example.test' },
    body: JSON.stringify({
      tenant_id: 'store-1', page_id: 'page-1', page_name: 'Page',
      page_access_token: 'page-token', user_access_token: 'user-token', temp_id: 'temp-1',
    }),
  })
}

const platform = 'https://webnegosyo.com'
const callbackPath = '/api/auth/facebook/callback'
const owner = { role: 'admin', tenant_id: 'store-1', is_owner: true }

async function begin(origin: string) {
  mockCaller(owner)
  const start = await initiate(new NextRequest(origin + '/api/auth/facebook?tenant_id=store-1'))
  const dialog = new URL(start.headers.get('location')!)
  const url = new URL(dialog.searchParams.get('redirect_uri')!)
  url.searchParams.set('state', dialog.searchParams.get('state')!)
  url.searchParams.set('code', 'test-code')
  const cookie = start.headers.get('set-cookie')!.split(';')[0]
  return { url, cookie }
}

describe('Facebook management authorization', () => {
  const originalEnv = process.env

  beforeEach(() => {
    jest.clearAllMocks()
    process.env = {
      ...originalEnv, FACEBOOK_APP_ID: 'test-app', FACEBOOK_STATE_SECRET: 'test-state-secret',
      FACEBOOK_REDIRECT_URI: platform + callbackPath, NEXT_PUBLIC_APP_URL: platform,
    }
    mockCaller({ role: 'admin', tenant_id: 'store-1', is_owner: false, permissions: ['orders'] })
    jest.mocked(getTenantUserAccessToken).mockResolvedValue('user-access-token')
    jest.mocked(getUserPages).mockResolvedValue([
      { id: 'page-1', name: 'Merchant page', access_token: 'page-access-token' },
    ])
  })

  afterEach(() => { process.env = originalEnv })

  it('refuses page token enumeration by staff without Settings permission', async () => {
    const response = await GET(new NextRequest(
      'https://example.test/api/facebook/pages?tenant_id=store-1&temp_id=temp-1',
    ))

    expect(response.status).toBe(403)
    expect(getTenantUserAccessToken).not.toHaveBeenCalled()
    expect(getUserPages).not.toHaveBeenCalled()
  })

  it('refuses OAuth initiation by staff without Settings permission', async () => {
    const response = await initiate(new NextRequest('https://example.test/api/auth/facebook?tenant_id=store-1'))
    expect(response.status).toBe(403)
  })

  it.each([
    'https://sample-demo.webnegosyo.com',
    'https://sampledemoweb.com',
    'https://www.sampledemoweb.com',
    'https://sample-demo.smartmenu.ph',
    'https://www.webnegosyo.com',
    platform,
  ])('finishes Facebook login on %s using the original admin session', async (origin) => {
    const { url, cookie } = await begin(origin)
    expect(url.origin + url.pathname).toBe(platform + callbackPath)
    let destination = url
    // Also exercise the platform's apex-to-www redirect.
    if (origin === 'https://sampledemoweb.com') url.hostname = 'www.webnegosyo.com'
    if (url.origin !== origin) {
      jest.mocked(createClient).mockClear()
      const relay = await callback(new NextRequest(url))
      expect(createClient).not.toHaveBeenCalled()
      expect(exchangeCodeForToken).not.toHaveBeenCalled()
      destination = new URL(relay.headers.get('location')!)
      expect(destination.origin + destination.pathname).toBe(origin + callbackPath)
    }

    const query = mockCaller(owner)
    const result = await callback(new NextRequest(destination, { headers: { cookie } }))
    expect(exchangeCodeForToken).toHaveBeenCalledWith('test-code', platform + callbackPath)
    expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({
      tenant_id: 'store-1', user_access_token: 'long-token', is_active: false,
    }))
    expect(result.headers.get('location')).toBe(
      origin + '/sample-demo/admin/settings/messenger?facebook_connect=true&temp_id=temp-1',
    )
    expect(result.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  it('uses the platform URL when there is no explicit Facebook redirect URI', async () => {
    delete process.env.FACEBOOK_REDIRECT_URI
    const { url } = await begin('https://sampledemoweb.com')
    expect(url.origin + url.pathname).toBe(platform + callbackPath)
  })

  it.each(['other.webnegosyo.com', 'other.sample-demo.webnegosyo.com', 'sampledemoweb.com.example.org', 'unknown.example.org'])(
    'will not sign a return to %s', async (host) => {
      mockCaller(owner)
      const response = await initiate(new NextRequest('https://' + host + '/api/auth/facebook?tenant_id=store-1'))
      expect(response.status).toBe(403)
    },
  )

  it('rejects tampered and expired state before forwarding a code', async () => {
    const { url } = await begin('https://sampledemoweb.com')
    const tampered = new URL(url)
    tampered.searchParams.set('state', url.searchParams.get('state') + 'x')
    expect((await callback(new NextRequest(tampered))).status).toBe(400)
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
    try {
      expect((await callback(new NextRequest(url))).status).toBe(400)
    } finally {
      now.mockRestore()
    }
    expect(exchangeCodeForToken).not.toHaveBeenCalled()
  })

  it('rechecks Settings permission at the OAuth callback', async () => {
    const { url, cookie } = await begin(platform)
    mockCaller({ role: 'admin', tenant_id: 'store-1', permissions: ['orders'] })
    const response = await callback(new NextRequest(url, { headers: { cookie } }))
    expect(new URL(response.headers.get('location')!).searchParams.get('facebook_error')).toBe('forbidden')
    expect(exchangeCodeForToken).not.toHaveBeenCalled()
  })

  it('requires the initiating browser and signed-in account', async () => {
    const { url, cookie } = await begin(platform)
    expect((await callback(new NextRequest(url))).status).toBe(400)
    mockCaller(owner, true, 'other-owner')
    const response = await callback(new NextRequest(url, { headers: { cookie } }))
    expect(new URL(response.headers.get('location')!).searchParams.get('facebook_error')).toBe('session')
    expect(exchangeCodeForToken).not.toHaveBeenCalled()
  })

  it('returns cancellations to the originating settings screen', async () => {
    const { url, cookie } = await begin('https://sampledemoweb.com')
    url.searchParams.delete('code')
    url.searchParams.set('error', 'access_denied')
    const relay = await callback(new NextRequest(url))
    const response = await callback(new NextRequest(relay.headers.get('location')!, { headers: { cookie } }))
    expect(response.headers.get('location')).toBe(
      'https://sampledemoweb.com/sample-demo/admin/settings/messenger?facebook_error=cancelled',
    )
    expect(exchangeCodeForToken).not.toHaveBeenCalled()
  })

  it.each([
    ['connect', connect], ['disconnect', disconnect],
  ] as const)('refuses %s by staff without Settings permission', async (name, handler) => {
    expect((await handler(postRequest(`/api/auth/facebook/${name}`))).status).toBe(403)
  })

  it.each([
    ['a customer with a tenant assignment', { role: 'customer', tenant_id: 'store-1', permissions: null }],
    ['another store administrator', { role: 'admin', tenant_id: 'store-2', is_owner: true }],
    ['a missing application user', null],
  ])('refuses page access for %s', async (_name, user) => {
    mockCaller(user)
    expect((await GET(new NextRequest('https://example.test/api/facebook/pages?tenant_id=store-1&temp_id=temp-1'))).status).toBe(403)
    expect(getTenantUserAccessToken).not.toHaveBeenCalled()
  })

  it.each([
    ['settings staff', { role: 'admin', tenant_id: 'store-1', permissions: ['settings'] }],
    ['owner', { role: 'admin', tenant_id: 'store-1', is_owner: true, permissions: [] }],
    ['legacy administrator', { role: 'admin', tenant_id: 'store-1', permissions: null }],
    ['superadmin', { role: 'superadmin', tenant_id: null, permissions: [] }],
  ])('allows page access for %s', async (_name, user) => {
    mockCaller(user)
    const response = await GET(new NextRequest('https://example.test/api/facebook/pages?tenant_id=store-1&temp_id=temp-1'))
    expect(response.status).toBe(200)
    // Page tokens never reach the browser; the connect route reads them itself.
    expect(await response.json()).toEqual({ success: true, data: [
      { id: 'page-1', name: 'Merchant page' },
    ] })
  })

  it('requires a signed-in session', async () => {
    mockCaller(null, false)
    expect((await GET(new NextRequest('https://example.test/api/facebook/pages?tenant_id=store-1&temp_id=temp-1'))).status).toBe(401)
    expect(getTenantUserAccessToken).not.toHaveBeenCalled()
  })
})
