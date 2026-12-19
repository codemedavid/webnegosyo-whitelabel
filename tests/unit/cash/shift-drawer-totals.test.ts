/**
 * Cash > Shifts counts per cashier (JAD 2026-12-19: "Count per cashier").
 * Each row is its drawer's own cashier's sales, read a hundred drawers per
 * call (Security: the old page cost up to 465 report calls), and the orders
 * no drawer holds come back on their own line.
 */
import type { CashRpcClient } from '@/lib/cash/cash-rpc'
import {
  DRAWER_TOTALS_CONCURRENCY,
  DRAWER_TOTALS_PER_CALL,
  FALLBACK_LOOKUP_LIMIT,
  NOT_YOURS_MESSAGE,
  TOO_LONG_MESSAGE,
  readDrawerTotals,
  readSalesOutsideDrawers,
} from '@/lib/cash/shift-drawer-totals'

const id = (n: number) => `5a000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type Call = { fn: string; args: Record<string, unknown> }

function fakeClient(answer: (call: Call) => { data: unknown; error: { code?: string; message: string } | null }) {
  const calls: Call[] = []
  let inFlight = 0
  let maxInFlight = 0
  const client: CashRpcClient = {
    rpc: async (fn, args) => {
      calls.push({ fn, args })
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 1))
      inFlight -= 1
      return answer({ fn, args })
    },
  }
  return { client, calls, maxInFlight: () => maxInFlight }
}

const okRow = (shiftId: string, netCents = 10000) => ({
  shiftId,
  status: 'ok',
  orders: 2,
  netCents,
  payments: [
    { key: 'cash', label: 'Cash', cents: 6000, count: 1 },
    { key: 'gcash', label: 'GCash', cents: netCents - 6000, count: 1 },
  ],
})

describe('readDrawerTotals', () => {
  it('reads 465 drawers in 5 calls of at most 100, never more than 2 at once', async () => {
    const ids = Array.from({ length: 465 }, (_, i) => id(i))
    const fake = fakeClient(({ args }) => ({ data: { shifts: (args.p_shift_ids as string[]).map((x) => okRow(x)) }, error: null }))

    const read = await readDrawerTotals(fake.client, ids)

    expect(fake.calls).toHaveLength(5)
    expect(fake.calls.every((call) => call.fn === 'report_shift_drawer_totals')).toBe(true)
    expect(Math.max(...fake.calls.map((call) => (call.args.p_shift_ids as string[]).length))).toBe(DRAWER_TOTALS_PER_CALL)
    expect(fake.maxInFlight()).toBeLessThanOrEqual(DRAWER_TOTALS_CONCURRENCY)
    expect(read.isFallback).toBe(false)
    expect(read.figures.size).toBe(465)
    expect([...read.figures.values()].every((f) => f.kind === 'ready')).toBe(true)
  })

  it('splits each drawer’s own money into cash and non-cash', async () => {
    const fake = fakeClient(() => ({ data: { shifts: [okRow(id(1), 29000)] }, error: null }))
    const read = await readDrawerTotals(fake.client, [id(1)])
    expect(read.figures.get(id(1))).toEqual({ kind: 'ready', netCents: 29000, cashCents: 6000, nonCashCents: 23000, receipts: 2 })
  })

  it('never turns a hidden, unavailable, too long or someone else’s drawer into ₱0', async () => {
    const fake = fakeClient(() => ({
      data: {
        shifts: [
          { shiftId: id(1), status: 'hidden' },
          { shiftId: id(2), status: 'unavailable' },
          { shiftId: id(3), status: 'too_long' },
        ],
      },
      error: null,
    }))
    const read = await readDrawerTotals(fake.client, [id(1), id(2), id(3), id(4)])
    expect(read.figures.get(id(1))).toEqual({ kind: 'hidden', receipts: null })
    expect(read.figures.get(id(2))).toEqual({ kind: 'unavailable' })
    expect(read.figures.get(id(3))).toEqual({ kind: 'failed', message: TOO_LONG_MESSAGE })
    expect(read.figures.get(id(4))).toEqual({ kind: 'failed', message: NOT_YOURS_MESSAGE })
  })

  it('a failed call marks only its own drawers as failed', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => id(i))
    const fake = fakeClient(({ args }) => {
      const batch = args.p_shift_ids as string[]
      return batch.includes(id(0)) ? { data: null, error: { code: '57014', message: 'timeout' } } : { data: { shifts: batch.map((x) => okRow(x)) }, error: null }
    })
    const read = await readDrawerTotals(fake.client, ids)
    expect(read.figures.get(id(0))?.kind).toBe('failed')
    expect(read.figures.get(id(120))?.kind).toBe('ready')
  })

  it('without the batch function yet, reads at most 40 drawer reports (own cashier) and leaves the rest unread', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => id(i))
    const fake = fakeClient(({ fn }) =>
      fn === 'report_shift_drawer_totals'
        ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.report_shift_drawer_totals' } }
        : { data: { source: 'unavailable' }, error: null },
    )
    const read = await readDrawerTotals(fake.client, ids)
    const reports = fake.calls.filter((call) => call.fn === 'report_shift_sales')
    expect(read.isFallback).toBe(true)
    expect(reports).toHaveLength(FALLBACK_LOOKUP_LIMIT)
    expect(reports.every((call) => call.args.p_scope === 'cashier')).toBe(true)
    expect(read.figures.size).toBe(FALLBACK_LOOKUP_LIMIT)
  })
})

describe('readSalesOutsideDrawers', () => {
  const window = { tenantId: 'bbbbbbbb-0000-4000-8000-000000000001', startIso: '2026-12-15T20:00:00.000Z', endIso: '2026-12-16T20:00:00.000Z', outletId: null }

  it('returns the orders no drawer holds as their own figures', async () => {
    const fake = fakeClient(() => ({
      data: { source: 'server', orders: 1, netCents: 30000, payments: [{ key: 'gcash', label: 'GCash', cents: 30000, count: 1 }] },
      error: null,
    }))
    expect(await readSalesOutsideDrawers(fake.client, window)).toEqual({ kind: 'ready', netCents: 30000, cashCents: 0, nonCashCents: 30000, receipts: 1 })
    expect(fake.calls[0]).toEqual({
      fn: 'report_sales_outside_drawers',
      args: { p_tenant: window.tenantId, p_from: window.startIso, p_to: window.endIso },
    })
  })

  it('shows no line without the function, without the Reports permission, or for an outside store', async () => {
    const missing = fakeClient(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }))
    expect(await readSalesOutsideDrawers(missing.client, window)).toBeNull()
    const forbidden = fakeClient(() => ({ data: null, error: { code: '42501', message: 'no' } }))
    expect(await readSalesOutsideDrawers(forbidden.client, window)).toBeNull()
    const elsewhere = fakeClient(() => ({ data: { source: 'unavailable' }, error: null }))
    expect(await readSalesOutsideDrawers(elsewhere.client, window)).toBeNull()
  })

  it('says it couldn’t load rather than ₱0 when the call fails', async () => {
    const failed = fakeClient(() => ({ data: null, error: { code: '57014', message: 'timeout' } }))
    expect((await readSalesOutsideDrawers(failed.client, window))?.kind).toBe('failed')
  })
})
