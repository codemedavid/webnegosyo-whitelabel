/** @jest-environment node */

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/assistant/brief/route'
import { getRequestBearerToken } from '@/lib/supabase/bearer-session'

jest.mock('server-only', () => ({}))
const mockVerify = jest.fn()
const mockLimit = jest.fn()
const mockOrders = jest.fn()
jest.mock('@/lib/admin-service', () => ({
  verifyTenantAdmin: (...args: unknown[]) => mockVerify(...args),
  verifyTenantPermission: async (tenant: string, permission: string, access: string) => {
    const verified = await mockVerify(tenant, access)
    if (!verified.userRole.permissions.includes(permission)) throw new Error('Unauthorized: Missing permission for this feature')
    return verified
  },
}))
jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { order_backend: 'platform' } }) }) }) }),
  }),
}))
jest.mock('@/lib/distributed-rate-limit', () => ({ checkRateLimit: () => mockLimit() }))
jest.mock('@/lib/dashboard/live-orders', () => ({ readLiveOrderStats: () => mockOrders() }))

const tenantId = '11111111-1111-4111-8111-111111111111'
const mockTenant = { id: tenantId, slug: 'demo', name: 'Demo', assistant_enabled: true, order_backend: 'platform' }
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: mockTenant }),
    }) }) }),
  }),
}))

function request(id = tenantId) {
  return new NextRequest('https://web.test/api/assistant/brief?tenantId=' + id + '&window=auto', {
    headers: { authorization: 'Bearer merchant-session' },
  })
}

beforeEach(() => {
  jest.resetAllMocks()
  mockLimit.mockResolvedValue({ allowed: true })
  mockVerify.mockImplementation(async () => {
    if (getRequestBearerToken() !== 'merchant-session') throw new Error('Not authenticated')
    return {
      user: { id: 'user-1' },
      userRole: { role: 'admin', is_owner: false, outlet_id: null, permissions: ['assistant', 'orders'] },
    }
  })
})

test('the merchant bearer request returns a private, store-scoped brief with actionable order data', async () => {
  mockOrders.mockResolvedValue({
    todayOrders: 6, todayRevenue: 500, pendingOrders: 3, confirmedOrders: 1, preparingOrders: 1, readyOrders: 1,
  })
  const response = await GET(request())
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(mockVerify).toHaveBeenCalledWith(tenantId, 'view')
  const { brief } = await response.json()
  expect(brief).toMatchObject({ storeId: tenantId, storeName: 'Demo', requestedWindow: 'auto' })
  expect(brief.kpis).toContainEqual(expect.objectContaining({ id: 'live-queue', value: '5 active' }))
  expect(brief.signals).toMatchObject([{ id: 'orders-backlog', primaryAction: { kind: 'link', path: '/orders' } }])
  expect(brief.coverage.activeModules).toEqual(['Live Orders'])
  expect(brief.quickPrompts.length).toBeGreaterThan(0)
})

test('a failed queue read cannot produce zero sales or an all-clear message', async () => {
  mockOrders.mockResolvedValue(null)
  const { brief } = await (await GET(request())).json()
  expect(brief.kpis).toEqual([])
  expect(brief.coverage.missingDataNotes).toContain('Live orders could not be loaded right now.')
  expect(brief.headline).not.toMatch(/all clear/i)
})

test('invalid store identifiers return JSON before any tenant lookup', async () => {
  const response = await GET(request('invalid'))
  expect(response.status).toBe(400)
  expect(await response.json()).toEqual({ error: 'Invalid store identifier.' })
  expect(mockVerify).not.toHaveBeenCalled()
})

test.each([
  { outlet_id: 'branch-1', permissions: ['assistant', 'orders'] },
  { outlet_id: null, permissions: ['orders'] },
])('refuses branch-only or ungranted staff before reading any figures', async (role) => {
  mockVerify.mockResolvedValue({ user: { id: 'user-2' }, userRole: { role: 'admin', is_owner: false, ...role } })
  const response = await GET(request())
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ error: expect.any(String) })
  expect(mockOrders).not.toHaveBeenCalled()
})

test('respects the per-user refresh limit before running readers', async () => {
  mockLimit.mockResolvedValue({ allowed: false, retryAfterSec: 15 })
  const response = await GET(request())
  expect(response.status).toBe(429)
  expect(response.headers.get('Retry-After')).toBe('15')
  expect(mockOrders).not.toHaveBeenCalled()
})
