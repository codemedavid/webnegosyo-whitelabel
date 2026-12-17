/**
 * @jest-environment node
 *
 * GET /api/menu/dish-profits (the app's Products list). The access pipeline is
 * `defineRoute`'s (tests/unit/platform/define-route.test.ts); this pins what
 * THIS route declares — `costs`, the store from the checked claim — and that a
 * database refusal is a 403, never an empty list priced at ₱0.
 */

import { NextResponse } from 'next/server'

type Declaration = {
  auth: { kind: string; permission: string; access?: string; storeClaim?: (input: { query: { tenantId: string } }) => string }
  query: { safeParse: (value: unknown) => { success: boolean } }
  handler: (context: { tenant: string }) => Promise<NextResponse>
}

let mockDeclaration: Declaration | null = null
jest.mock('@/platform/http/define-route', () => ({
  defineRoute: (declaration: Declaration) => {
    mockDeclaration = declaration
    return () => undefined
  },
}))

const mockTenant = jest.fn()
jest.mock('@/lib/cache', () => ({ getCachedTenantById: (id: string) => mockTenant(id) }))

const mockRead = jest.fn()
jest.mock('@/lib/inventory/dish-list-profit-read', () => ({ readDishListProfits: (tenant: unknown) => mockRead(tenant) }))

async function declaration(): Promise<Declaration> {
  await import('@/app/api/menu/dish-profits/route')
  if (!mockDeclaration) throw new Error('route did not declare itself')
  return mockDeclaration
}

const STORE = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  mockTenant.mockReset()
  mockRead.mockReset()
})

describe('GET /api/menu/dish-profits', () => {
  it('needs the costs key and reads the store the access check admitted', async () => {
    const route = await declaration()
    expect(route.auth).toMatchObject({ kind: 'staff', permission: 'costs', access: 'view' })
    expect(route.auth.storeClaim?.({ query: { tenantId: STORE } })).toBe(STORE)
    expect(route.query.safeParse({ tenantId: 'not-a-uuid' }).success).toBe(false)
  })

  it('answers the profits of the admitted store', async () => {
    mockTenant.mockResolvedValue({ id: STORE, inventory_enabled: true })
    mockRead.mockResolvedValue({ cake: { price: 300, cost: 115, profit: 185, marginPercent: 61.6, isFrom: false, source: 'recipe' } })

    const response = await (await declaration()).handler({ tenant: STORE })

    expect(response.status).toBe(200)
    expect(mockRead).toHaveBeenCalledWith({ id: STORE, inventory_enabled: true })
    expect(await response.json()).toEqual({ success: true, data: { profits: { cake: expect.objectContaining({ profit: 185 }) } } })
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('turns a database costs refusal into 403, never an empty ₱0 list', async () => {
    mockTenant.mockResolvedValue({ id: STORE, inventory_enabled: true })
    mockRead.mockResolvedValue(null)

    const response = await (await declaration()).handler({ tenant: STORE })

    expect(response.status).toBe(403)
  })

  it('answers 404 for a store that no longer exists', async () => {
    mockTenant.mockResolvedValue(null)

    expect((await (await declaration()).handler({ tenant: STORE })).status).toBe(404)
    expect(mockRead).not.toHaveBeenCalled()
  })
})
