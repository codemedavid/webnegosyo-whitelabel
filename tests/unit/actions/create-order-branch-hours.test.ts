/**
 * Per-branch opening hours at the authoritative checkout guard.
 *
 * A branch with its own week answers for itself; a branch on "Same as store
 * hours" (NULL) follows the store. The store's enforce switch and pre-launch
 * still decide for every branch. Same scaffold as create-order-store-closed.
 */

import { describe, test, expect, jest, beforeEach, afterEach } from '@jest/globals'

interface TableRows {
  tenants?: Record<string, unknown> | null
  outlets?: Array<Record<string, unknown>> | null
  order_types?: Record<string, unknown> | null
  menu_items?: Array<Record<string, unknown>> | null
}

const insertedTables: string[] = []
let tableRows: TableRows = {}

const MENU_ITEMS = [{ id: 'mi-1', name: 'Tapsilog', price: 160, discounted_price: null, is_available: true }]

function makeQuery(table: string) {
  const row = (tableRows as Record<string, unknown>)[table] ?? null
  const result = { data: row, error: null }
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    single: async () => result,
    maybeSingle: async () => result,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  }
  return chain
}

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      ...makeQuery(table),
      insert: () => {
        insertedTables.push(table)
        return makeQuery(table)
      },
    }),
  }),
}))

const BACKEND_STOP = 'backend write reached'
type BackendWrite = (...args: unknown[]) => Promise<never>
const stopAtBackend: BackendWrite = async () => {
  throw new Error(BACKEND_STOP)
}
const mockCreateOrder = jest.fn<BackendWrite>(stopAtBackend)

jest.mock('@/lib/orders-service', () => ({
  getOrdersByTenant: jest.fn(),
  getOrderById: jest.fn(),
  updateOrderStatus: jest.fn(),
  getOrderStats: jest.fn(),
  createOrder: (...args: unknown[]) => mockCreateOrder(...args),
  createOrderConvex: jest.fn(),
}))

const TENANT_ID = 'tenant-1'
const ORDER_TYPE_ID = 'ot-1'

/** Every weekday explicitly closed: closed whatever the clock reads. */
const ALWAYS_CLOSED_HOURS = Object.fromEntries(
  ['0', '1', '2', '3', '4', '5', '6'].map((day) => [day, { closed: true, open: '09:00', close: '17:00' }])
)

function tenant(overrides: Record<string, unknown> = {}) {
  return {
    order_backend: 'platform',
    is_active: true,
    name: 'Island Silog',
    slug: 'island-silog',
    inventory_enabled: false,
    convex_deployment_url: null,
    multi_branch_enabled: true,
    lalamove_enabled: false,
    distance_delivery_enabled: false,
    email_notifications_enabled: false,
    is_prelaunch: false,
    enforce_operating_hours: false,
    operating_hours: null,
    timezone: 'Asia/Manila',
    ...overrides,
  }
}

const SCHEDULABLE_PICKUP = {
  id: ORDER_TYPE_ID,
  type: 'pickup',
  name: 'Pickup',
  available_on_web: true,
  advance_order_enabled: true,
  advance_order_lead_time_minutes: 30,
  advance_order_max_days_ahead: 7,
}

const ALWAYS_OPEN_HOURS = Object.fromEntries(
  ['0', '1', '2', '3', '4', '5', '6'].map((day) => [day, { closed: false, open: '09:00', close: '17:00' }])
)

function branch(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, name: `Branch ${id}`, is_active: true, address: null, latitude: null, longitude: null,
    delivery_radius_km: null, operating_hours: null, timezone: null, supports_pickup: true,
    supports_delivery: true, supports_dine_in: false, sort_order: 0, slug: id,
    ...overrides,
  }
}

const items = [
  { menu_item_id: 'mi-1', menu_item_name: 'Tapsilog', addons: [], quantity: 2, price: 160, subtotal: 320 },
]

type Reply = { success: boolean; refused?: boolean; error?: string }

/** createOrderAction's positional signature; outletId is the 15th argument. */
async function placeOrder(outletId: string): Promise<Reply> {
  const { createOrderAction } = await import('@/app/actions/orders')
  return (await createOrderAction(
    TENANT_ID, items, undefined, ORDER_TYPE_ID, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, outletId,
  )) as Reply
}

// Wednesday 2026-11-25 12:00 in Manila (04:00 UTC): inside 09:00–17:00.
const WEDNESDAY_NOON_MANILA = new Date('2026-11-25T04:00:00.000Z')

describe('createOrderAction — the order\'s branch decides opening hours', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    insertedTables.length = 0
    tableRows = {}
    // Only the clock is faked: the action awaits real promises.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'] })
    jest.setSystemTime(WEDNESDAY_NOON_MANILA)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('a branch with its own open hours takes an order while the store is closed', async () => {
    tableRows = {
      tenants: tenant({ enforce_operating_hours: true, operating_hours: ALWAYS_CLOSED_HOURS }),
      outlets: [branch('b-open', { operating_hours: ALWAYS_OPEN_HOURS }), branch('b-same')],
      menu_items: MENU_ITEMS,
      order_types: SCHEDULABLE_PICKUP,
    }

    const result = await placeOrder('b-open')

    // Reached the backend writer: not refused for hours.
    expect(mockCreateOrder).toHaveBeenCalledTimes(1)
    expect(result.refused).toBeUndefined()
  })

  test('a branch on "Same as store hours" is refused while the store is closed', async () => {
    tableRows = {
      tenants: tenant({ enforce_operating_hours: true, operating_hours: ALWAYS_CLOSED_HOURS }),
      outlets: [branch('b-open', { operating_hours: ALWAYS_OPEN_HOURS }), branch('b-same')],
      menu_items: MENU_ITEMS,
      order_types: SCHEDULABLE_PICKUP,
    }

    const result = await placeOrder('b-same')

    expect(result.refused).toBe(true)
    expect(result.error).toMatch(/ordering is currently closed/i)
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  test('a branch with its own closed week is refused while the store is open', async () => {
    tableRows = {
      tenants: tenant({ enforce_operating_hours: true, operating_hours: ALWAYS_OPEN_HOURS }),
      outlets: [branch('b-closed', { operating_hours: ALWAYS_CLOSED_HOURS }), branch('b-same')],
      menu_items: MENU_ITEMS,
      order_types: SCHEDULABLE_PICKUP,
    }

    const result = await placeOrder('b-closed')

    expect(result.refused).toBe(true)
    expect(mockCreateOrder).not.toHaveBeenCalled()
  })

  test('a closed branch still takes orders while the store does not enforce hours', async () => {
    tableRows = {
      tenants: tenant({ enforce_operating_hours: false, operating_hours: ALWAYS_OPEN_HOURS }),
      outlets: [branch('b-closed', { operating_hours: ALWAYS_CLOSED_HOURS }), branch('b-same')],
      menu_items: MENU_ITEMS,
      order_types: SCHEDULABLE_PICKUP,
    }

    const result = await placeOrder('b-closed')

    expect(mockCreateOrder).toHaveBeenCalledTimes(1)
    expect(result.refused).toBeUndefined()
  })

  test('pre-launch refuses even an open branch', async () => {
    tableRows = {
      tenants: tenant({ is_prelaunch: true }),
      outlets: [branch('b-open', { operating_hours: ALWAYS_OPEN_HOURS }), branch('b-same')],
      menu_items: MENU_ITEMS,
      order_types: SCHEDULABLE_PICKUP,
    }

    const result = await placeOrder('b-open')

    expect(result.refused).toBe(true)
    expect(result.error).toMatch(/isn't taking orders yet/i)
  })
})
