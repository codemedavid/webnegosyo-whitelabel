/**
 * @jest-environment node
 */
import { describe, test, expect, beforeEach } from '@jest/globals'

const mockApplyOrderStock = jest.fn<Promise<'settled' | 'failed'>, unknown[]>()
const mockReverseOrderStock = jest.fn<Promise<'settled' | 'failed'>, unknown[]>()
const mockRedepleteOrderStock = jest.fn<Promise<'settled' | 'failed'>, unknown[]>()

jest.mock('@/lib/inventory/order-stock-service', () => ({
  applyOrderStockBestEffort: (...args: unknown[]) => mockApplyOrderStock(...args),
  reverseOrderStockBestEffort: (...args: unknown[]) => mockReverseOrderStock(...args),
  redepleteOrderStockBestEffort: (...args: unknown[]) => mockRedepleteOrderStock(...args),
}))

import {
  POS_SWEEP_MIN_AGE_MS,
  SWEEP_MAX_FAILED_ATTEMPTS,
  pickLifecycleDriftedOrders,
  pickOrdersToSweep,
  rotateStores,
  runOrderStockSweep,
  type LifecycleCandidateOrder,
  type LifecycleClaimRow,
} from '@/lib/inventory/order-stock-sweep'

const NOW = Date.parse('2026-11-07T12:00:00.000Z')
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString()
const hoursAgo = (h: number) => minutesAgo(h * 60)

const order = (id: string, createdAt: string, extra: Record<string, unknown> = {}) =>
  ({ id, created_at: createdAt, status: 'pending', source: 'web', ...extra })

const base = {
  now: NOW,
  claimedOrderIds: new Set<string>(),
  auditsByOrder: new Map<string, string[]>(),
  firstSaleAuditAt: minutesAgo(60 * 48),
}

beforeEach(() => {
  mockApplyOrderStock.mockReset().mockResolvedValue('settled')
  mockReverseOrderStock.mockReset().mockResolvedValue('settled')
  mockRedepleteOrderStock.mockReset().mockResolvedValue('settled')
})

describe('pickOrdersToSweep', () => {
  test('takes an old-enough web order that nothing has touched', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30))] }).map((o) => o.id)).toEqual(['a'])
  })

  test('leaves a fresh order alone: checkout is still depleting it', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(2))] })).toEqual([])
  })

  test('leaves an order older than 24 hours alone', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', hoursAgo(25))] })).toEqual([])
  })

  test('never takes cancelled orders', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30), { status: 'cancelled' })] })).toEqual([])
  })

  test.each(['canceled', 'voided', 'refunded'])('never takes a %s order', (status) => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30), { status })] })).toEqual([])
  })

  test('never takes an order whose payment was refunded', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30), { payment_status: 'refunded' })] })).toEqual([])
  })

  test('never takes an edited order: its difference is already booked', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30), { revision_number: 1 })] })).toEqual([])
  })

  test('skips a fresh POS order (< POS_SWEEP_MIN_AGE_MS) so the register call lands first', () => {
    const posMinutes = Math.floor(POS_SWEEP_MIN_AGE_MS / 60_000) - 5
    expect(
      pickOrdersToSweep({
        ...base,
        orders: [order('pos-fresh', minutesAgo(posMinutes), { source: 'pos', updated_at: minutesAgo(posMinutes) })],
      }),
    ).toEqual([])
  })

  test('skips an offline-synced POS order whose updated_at is fresh even if created_at is older', () => {
    expect(
      pickOrdersToSweep({
        ...base,
        orders: [order('pos-synced', hoursAgo(2), { source: 'pos', updated_at: minutesAgo(2) })],
      }),
    ).toEqual([])
  })

  test('picks a stranded POS order once POS_SWEEP_MIN_AGE_MS has elapsed since both created_at and updated_at', () => {
    expect(
      pickOrdersToSweep({
        ...base,
        orders: [
          order('pos-stranded', minutesAgo(20), { source: 'pos', updated_at: minutesAgo(20) }),
          order('pos-offline-stranded', hoursAgo(30), { source: 'pos', updated_at: hoursAgo(2) }),
        ],
      }).map((o) => o.id),
    ).toEqual(['pos-stranded', 'pos-offline-stranded'])
  })

  test('skips an order that already holds any stock claim', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30))], claimedOrderIds: new Set(['a']) })).toEqual([])
  })

  test('skips an order whose sale was already audited as applied or as nothing to deduct, so it is not re-read forever', () => {
    const auditsByOrder = new Map([['a', ['nothing_to_deduct']], ['b', ['applied']], ['c', ['failed', 'duplicate']]])
    const orders = ['a', 'b', 'c', 'd'].map((id) => order(id, minutesAgo(30)))
    expect(pickOrdersToSweep({ ...base, orders, auditsByOrder }).map((o) => o.id)).toEqual(['d'])
  })

  test('retries an order whose only attempts failed, until the attempt cap', () => {
    const failures = (n: number) => new Map([['a', Array.from({ length: n }, () => 'failed')]])
    const orders = [order('a', minutesAgo(30))]
    expect(pickOrdersToSweep({ ...base, orders, auditsByOrder: failures(SWEEP_MAX_FAILED_ATTEMPTS - 1) })).toHaveLength(1)
    expect(pickOrdersToSweep({ ...base, orders, auditsByOrder: failures(SWEEP_MAX_FAILED_ATTEMPTS) })).toEqual([])
  })

  test('does not touch orders from before the store ever depleted by sale', () => {
    const orders = [order('old', minutesAgo(600)), order('new', minutesAgo(30))]
    const picked = pickOrdersToSweep({ ...base, orders, firstSaleAuditAt: minutesAgo(120) })
    expect(picked.map((o) => o.id)).toEqual(['new'])
  })

  test('takes nothing for a store that has never recorded a sale deduction', () => {
    expect(pickOrdersToSweep({ ...base, orders: [order('a', minutesAgo(30))], firstSaleAuditAt: null })).toEqual([])
  })
})

describe('pickLifecycleDriftedOrders', () => {
  const candidate = (id: string, status: string, updatedAt: string, paymentStatus?: string): LifecycleCandidateOrder => ({
    id,
    status,
    payment_status: paymentStatus ?? null,
    updated_at: updatedAt,
  })

  const sampleRestored = [{ inventory_item_id: 'ing-1', outlet_id: null, quantity_delta: 1, entered_quantity: 1, entered_unit_id: 'u-1' }]

  test.each(['cancelled', 'canceled', 'voided', 'refunded'])('picks a %s order with un-reversed order/sale claim for restore', (status) => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['o1', [{ order_id: 'o1', reason: 'sale', revision: 0, kind: 'order', restored: null }]],
    ])
    const picked = pickLifecycleDriftedOrders({
      now: NOW,
      orders: [candidate('o1', status, minutesAgo(20))],
      claimsByOrder,
      failedAuditsByOrder: new Map(),
    })
    expect(picked).toEqual([{ order: candidate('o1', status, minutesAgo(20)), action: 'restore' }])
  })

  test('picks an active order whose payment_status is refunded for restore', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['o1', [{ order_id: 'o1', reason: 'sale', revision: 0, kind: 'order', restored: null }]],
    ])
    const picked = pickLifecycleDriftedOrders({
      now: NOW,
      orders: [candidate('o1', 'delivered', minutesAgo(20), 'refunded')],
      claimsByOrder,
      failedAuditsByOrder: new Map(),
    })
    expect(picked.map((entry) => [entry.order.id, entry.action])).toEqual([['o1', 'restore']])
  })

  test('skips a cancelled order already holding an order/void claim at or above its latest sale', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['o1', [
        { order_id: 'o1', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'o1', reason: 'void', revision: 0, kind: 'order', restored: sampleRestored },
      ]],
    ])
    expect(
      pickLifecycleDriftedOrders({
        now: NOW,
        orders: [candidate('o1', 'cancelled', minutesAgo(20))],
        claimsByOrder,
        failedAuditsByOrder: new Map(),
      }),
    ).toEqual([])
  })

  test('picks a live order with sale@0 + void@0 (with restored movements) for redeplete', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['o1', [
        { order_id: 'o1', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'o1', reason: 'void', revision: 0, kind: 'order', restored: sampleRestored },
      ]],
    ])
    const picked = pickLifecycleDriftedOrders({
      now: NOW,
      orders: [candidate('o1', 'ready', minutesAgo(20))],
      claimsByOrder,
      failedAuditsByOrder: new Map(),
    })
    expect(picked.map((entry) => [entry.order.id, entry.action])).toEqual([['o1', 'redeplete']])
  })

  test('skips a live order already re-depleted at sale@1 or whose void claim restored nothing', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['re-depleted', [
        { order_id: 're-depleted', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 're-depleted', reason: 'void', revision: 0, kind: 'order', restored: sampleRestored },
        { order_id: 're-depleted', reason: 'sale', revision: 1, kind: 'order', restored: null },
      ]],
      ['empty-restored', [
        { order_id: 'empty-restored', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'empty-restored', reason: 'void', revision: 0, kind: 'order', restored: [] },
      ]],
    ])
    expect(
      pickLifecycleDriftedOrders({
        now: NOW,
        orders: [candidate('re-depleted', 'ready', minutesAgo(20)), candidate('empty-restored', 'ready', minutesAgo(20))],
        claimsByOrder,
        failedAuditsByOrder: new Map(),
      }),
    ).toEqual([])
  })

  test('ignores edit claims when checking order-level sale vs void revisions', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      // Live order whose edit swapped an item (edit/void@1) must NOT look cancelled.
      ['live-edited', [
        { order_id: 'live-edited', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'live-edited', reason: 'void', revision: 1, kind: 'edit', restored: sampleRestored },
      ]],
      // Cancelled order with edit/void@1 still needs its order-level cancellation void.
      ['cancelled-edited', [
        { order_id: 'cancelled-edited', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'cancelled-edited', reason: 'void', revision: 1, kind: 'edit', restored: sampleRestored },
      ]],
    ])
    const picked = pickLifecycleDriftedOrders({
      now: NOW,
      orders: [
        candidate('live-edited', 'confirmed', minutesAgo(20)),
        candidate('cancelled-edited', 'cancelled', minutesAgo(20)),
      ],
      claimsByOrder,
      failedAuditsByOrder: new Map(),
    })
    expect(picked.map((entry) => [entry.order.id, entry.action])).toEqual([['cancelled-edited', 'restore']])
  })

  test('skips orders outside the age window or past the failed-attempt cap', () => {
    const claimsByOrder = new Map<string, LifecycleClaimRow[]>([
      ['too-fresh', [{ order_id: 'too-fresh', reason: 'sale', revision: 0, kind: 'order', restored: null }]],
      ['too-old', [{ order_id: 'too-old', reason: 'sale', revision: 0, kind: 'order', restored: null }]],
      ['exhausted', [{ order_id: 'exhausted', reason: 'sale', revision: 0, kind: 'order', restored: null }]],
    ])
    const failedAuditsByOrder = new Map([
      ['exhausted', { restore: SWEEP_MAX_FAILED_ATTEMPTS, redeplete: 0 }],
    ])
    expect(
      pickLifecycleDriftedOrders({
        now: NOW,
        orders: [
          candidate('too-fresh', 'cancelled', minutesAgo(5)),
          candidate('too-old', 'cancelled', hoursAgo(25)),
          candidate('exhausted', 'cancelled', minutesAgo(20)),
        ],
        claimsByOrder,
        failedAuditsByOrder,
      }),
    ).toEqual([])
  })
})

describe('the sweep route', () => {
  test('refuses a caller without the cron secret', async () => {
    process.env.CRON_SECRET = 'secret'
    const { GET } = await import('@/app/api/inventory/sweep-order-stock/route')
    const { NextRequest } = await import('next/server')
    const res = await GET(new NextRequest('http://localhost/api/inventory/sweep-order-stock', { headers: { authorization: 'Bearer nope' } }))
    expect(res.status).toBe(401)
  })
})

describe('runOrderStockSweep', () => {
  beforeEach(async () => {
    const { resetStoreTracksStockCache } = await import('@/lib/inventory/store-tracks-stock')
    resetStoreTracksStockCache()
  })

  function fakeDb(tables: Record<string, unknown[]>, inserts: unknown[] = []) {
    return {
      from: (table: string) => {
        const b: Record<string, unknown> = {}
        for (const m of ['select', 'eq', 'gte', 'lte', 'neq', 'not', 'or', 'order', 'limit', 'in']) b[m] = () => b
        b.insert = (row: unknown) => { inserts.push({ table, row }); return Promise.resolve({ error: null }) }
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null })
        return b
      },
    } as never
  }

  test('sweeps a platform store order, skips a Convex store, and records nothing-to-deduct once for an empty order', async () => {
    const recent = new Date(NOW - 30 * 60_000).toISOString()
    const inserts: unknown[] = []
    const db = fakeDb({
      tenants: [
        { id: 't-platform', order_backend: 'auto', convex_deployment_url: null },
        { id: 't-convex', order_backend: 'auto', convex_deployment_url: 'https://x.convex.cloud' },
      ],
      orders: [{ id: 'o1', created_at: recent, updated_at: recent, status: 'pending', source: 'web', outlet_id: null, customer_data: {} }],
      order_stock_applications: [],
      inventory_audit_log: [{ created_at: new Date(NOW - 3 * 86_400_000).toISOString(), order_id: 'zz', outcome: 'applied' }],
      order_items: [],
      inventory_items: [{ id: 'ingredient' }],
    }, inserts)

    const summary = await runOrderStockSweep(db, NOW)

    expect(summary.stores).toBe(1)
    expect(summary.nothingToDeduct).toBe(1)
    expect(summary.restored).toBe(0)
    expect(summary.redepleted).toBe(0)
    expect(inserts).toHaveLength(1)
  })

  test('skips a store that keeps no stock at all: its orders are never read', async () => {
    const read: string[] = []
    const inserts: unknown[] = []
    const baseDb = fakeDb({
      tenants: [{ id: 't-nostock', order_backend: 'auto', convex_deployment_url: null }],
      orders: [{ id: 'o1', created_at: new Date(NOW - 30 * 60_000).toISOString(), status: 'pending', source: 'web', outlet_id: null, customer_data: {} }],
    }, inserts) as unknown as { from: (table: string) => unknown }
    const db = { from: (table: string) => { read.push(table); return baseDb.from(table) } } as never

    const summary = await runOrderStockSweep(db, NOW)

    expect(summary).toEqual({ stores: 0, swept: 0, nothingToDeduct: 0, restored: 0, redepleted: 0, failed: 0 })
    expect(read).toEqual(['tenants', 'inventory_items', 'simple_option_stock_movements'])
    expect(inserts).toEqual([])
  })

  test('resolves variation_selections and addon_details via menu_items for stranded POS orders without _inventory_selections', async () => {
    const strandedAt = minutesAgo(30)
    const db = fakeDb({
      tenants: [{ id: 't-1', order_backend: 'platform', convex_deployment_url: null }],
      orders: [{
        id: 'pos-1',
        created_at: strandedAt,
        updated_at: strandedAt,
        status: 'confirmed',
        source: 'pos',
        outlet_id: 'branch-1',
        customer_data: {},
      }],
      order_stock_applications: [],
      inventory_audit_log: [{ created_at: hoursAgo(48), order_id: 'zz', outcome: 'applied' }],
      order_items: [{
        menu_item_id: 'dish-1',
        quantity: 2,
        variation_selections: [{ typeName: 'Choice of', optionName: 'Iced' }],
        addon_details: [{ name: 'Extra Shot', quantity: 2 }],
      }],
      menu_items: [{
        id: 'dish-1',
        modifier_groups: [
          { id: 'g1', name: 'Choice of', options: [{ id: 'opt-iced', name: 'Iced' }] },
          { id: 'g2', name: 'Add-ons', options: [{ id: 'opt-shot', name: 'Extra Shot' }] },
        ],
      }],
      inventory_items: [{ id: 'ingredient' }],
    })

    const summary = await runOrderStockSweep(db, NOW)

    expect(summary.swept).toBe(1)
    expect(mockApplyOrderStock).toHaveBeenCalledWith(
      't-1',
      'pos-1',
      [{
        menuItemId: 'dish-1',
        quantity: 2,
        optionIds: ['opt-iced'],
        addonIds: ['opt-shot'],
        modifierOptionIds: ['opt-iced', 'opt-shot'],
        addonQuantities: { 'opt-shot': 2 },
      }],
      'sale',
      0,
      'branch-1',
      { context: { source: 'system' } },
    )
  })

  test('prefers _inventory_selections snapshot on POS orders when present', async () => {
    const strandedAt = minutesAgo(30)
    const db = fakeDb({
      tenants: [{ id: 't-1', order_backend: 'platform', convex_deployment_url: null }],
      orders: [{
        id: 'pos-snap',
        created_at: strandedAt,
        updated_at: strandedAt,
        status: 'confirmed',
        source: 'pos',
        outlet_id: null,
        customer_data: {
          _inventory_selections: {
            version: 1,
            items: [{ menuItemId: 'dish-1', quantity: 1, optionIds: ['snap-opt'], addonIds: [] }],
          },
        },
      }],
      order_stock_applications: [],
      inventory_audit_log: [{ created_at: hoursAgo(48), order_id: 'zz', outcome: 'applied' }],
      order_items: [{
        menu_item_id: 'dish-1',
        quantity: 1,
        variation_selections: [{ typeName: 'Choice of', optionName: 'Iced' }],
      }],
      inventory_items: [{ id: 'ingredient' }],
    })

    const summary = await runOrderStockSweep(db, NOW)

    expect(summary.swept).toBe(1)
    expect(mockApplyOrderStock).toHaveBeenCalledWith(
      't-1',
      'pos-snap',
      [{
        menuItemId: 'dish-1',
        quantity: 1,
        optionIds: ['snap-opt'],
        addonIds: [],
        modifierOptionIds: ['snap-opt'],
      }],
      'sale',
      0,
      null,
      { context: { source: 'system' } },
    )
  })

  test('recovers cancelled-still-depleted and un-cancelled-still-voided orders via system context', async () => {
    const updatedAt = minutesAgo(25)
    const createdAt = hoursAgo(2)
    const db = fakeDb({
      tenants: [{ id: 't-1', order_backend: 'platform', convex_deployment_url: null }],
      orders: [
        { id: 'ord-cancel', created_at: createdAt, updated_at: updatedAt, status: 'cancelled', source: 'pos', outlet_id: null, customer_data: {} },
        { id: 'ord-reopen', created_at: createdAt, updated_at: updatedAt, status: 'ready', source: 'pos', outlet_id: null, customer_data: {} },
      ],
      order_stock_applications: [
        { order_id: 'ord-cancel', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'ord-reopen', reason: 'sale', revision: 0, kind: 'order', restored: null },
        { order_id: 'ord-reopen', reason: 'void', revision: 0, kind: 'order', restored: [{ inventory_item_id: 'ing-1', outlet_id: null, quantity_delta: 1, entered_quantity: 1, entered_unit_id: 'u-1' }] },
      ],
      inventory_audit_log: [{ created_at: hoursAgo(48), order_id: 'zz', outcome: 'applied' }],
      order_items: [],
      inventory_items: [{ id: 'ingredient' }],
    })

    const summary = await runOrderStockSweep(db, NOW)

    expect(summary.restored).toBe(1)
    expect(summary.redepleted).toBe(1)
    expect(mockReverseOrderStock).toHaveBeenCalledWith('t-1', 'ord-cancel', { source: 'system' })
    expect(mockRedepleteOrderStock).toHaveBeenCalledWith('t-1', 'ord-reopen', { source: 'system' })
  })
})

describe('rotateStores', () => {
  const stores = [{ id: 'c' }, { id: 'a' }, { id: 'b' }]
  const TEN_MINUTES = 10 * 60 * 1000

  test('gives each store a turn at the front, one per run', () => {
    const fronts = [0, 1, 2].map((run) => rotateStores(stores, run * TEN_MINUTES)[0].id)
    expect(fronts).toEqual(['a', 'b', 'c'])
  })

  test('keeps every store and handles none', () => {
    expect(rotateStores(stores, TEN_MINUTES).map((store) => store.id).sort()).toEqual(['a', 'b', 'c'])
    expect(rotateStores([], 0)).toEqual([])
  })
})
