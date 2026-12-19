/**
 * The drawer report: one drawer's ledger, verdict and events, and the "Whole
 * day" total over every drawer one cashier held on one business day.
 */
import type { StaffShiftRecord } from '@/lib/staff-activity/staff-activity-service'
import {
  buildDrawerReport,
  buildWholeDayReport,
  drawerDayOf,
  drawerLabelOf,
  groupDrawersByDay,
  mergePayments,
  wholeDayVerdict,
  type DrawerSales,
} from '@/lib/staff-activity/drawer-report'
import { drawerSalesTotal, toDrawerSales } from '@/lib/staff-activity/drawer-sales'

function shift(over: Partial<StaffShiftRecord> = {}): StaffShiftRecord {
  return {
    id: 'morning',
    outletId: null,
    staffUserId: 'ana',
    staffName: 'Ana Reyes',
    status: 'closed',
    openingFloat: 2000,
    expectedCash: 9450,
    closingCount: 9370,
    note: null,
    openedAt: '2026-12-16T23:58:00.000Z', // Thu Dec 17, 7:58 AM Manila
    closedAt: '2026-12-17T06:05:00.000Z',
    businessDay: '2026-12-17',
    paidIn: 500,
    paidOut: 250,
    collected: 3000,
    cashMoves: [
      { kind: 'collect', amount: 3000, reason: null, recordedByName: 'Maria Santos', createdAt: '2026-12-17T03:00:00.000Z' },
      { kind: 'pay_out', amount: 250, reason: 'Ice', recordedByName: 'Ana Reyes', createdAt: '2026-12-17T04:00:00.000Z' },
      { kind: 'pay_in', amount: 500, reason: 'More change', recordedByName: 'Maria Santos', createdAt: '2026-12-17T01:00:00.000Z' },
    ],
    ...over,
  }
}

const SALES: DrawerSales = {
  orders: 41,
  payments: [
    { label: 'Cash', cents: 1_020_000, count: 30, isCash: true },
    { label: 'GCash', cents: 480_000, count: 11, isCash: false },
  ],
}

describe('one drawer', () => {
  it('adds up the drawer from opening cash to expected, in centavos', () => {
    const report = buildDrawerReport(shift(), SALES)
    expect(report.verdict).toBe('short')
    expect(report.varianceCents).toBe(-8_000)
    const lines = Object.fromEntries(report.ledger.map((line) => [line.key, line.cents]))
    // cash sales = expected − float − pay in + pay out + pickups
    expect(lines).toEqual({
      float: 200_000,
      cash_sales: 945_000 - 200_000 - 50_000 + 25_000 + 300_000,
      pay_in: 50_000,
      pay_out: 25_000,
      collect: 300_000,
      expected: 945_000,
      counted: 937_000,
    })
    expect(report.ledger.map((line) => line.label)).toEqual([
      'Opening cash', 'Cash sales, after refunds', 'Pay in', 'Pay out', 'Pickups to safe', 'Expected', 'Counted',
    ])
    expect(report.payments?.map((p) => p.label)).toEqual(['Cash', 'GCash'])
    expect(report.orders).toBe(41)
  })

  it('lists cash in and out in time order, opening first and close last', () => {
    const report = buildDrawerReport(shift({ closedByName: 'Maria Santos' }), null)
    expect(report.events.map((e) => [e.kind, e.label])).toEqual([
      ['opened', 'Opened the drawer'],
      ['pay_in', 'Pay in'],
      ['collect', 'Pickup to safe'],
      ['pay_out', 'Pay out'],
      ['closed', 'Closed by Maria Santos'],
    ])
    expect(report.payments).toBeNull()
  })

  it('an open drawer has no expected, counted or verdict yet', () => {
    const report = buildDrawerReport(shift({ status: 'open', closedAt: null, expectedCash: null, closingCount: null }), SALES)
    expect(report.verdict).toBe('open')
    expect(report.expectedCents).toBeNull()
    // Without an expected figure, cash sales come from the sales report.
    expect(report.ledger.find((l) => l.key === 'cash_sales')?.cents).toBe(1_020_000)
    expect(report.events.at(-1)?.kind).not.toBe('closed')
  })

  it('a balanced drawer and an unnamed till', () => {
    const report = buildDrawerReport(shift({ closingCount: 9450 }), null)
    expect(report.verdict).toBe('balanced')
    expect(report.title).toBe('Own drawer')
    expect(drawerLabelOf({ drawerName: ' Cashier 2 ' })).toBe('Cashier 2')
  })
})

describe('Whole day', () => {
  const morning = shift()
  const evening = shift({
    id: 'evening',
    drawerName: 'Cashier 2',
    openingFloat: 1500,
    expectedCash: 6200,
    closingCount: 6300,
    paidIn: 0,
    paidOut: 0,
    collected: 0,
    cashMoves: [],
    openedAt: '2026-12-17T09:00:00.000Z',
    closedAt: '2026-12-17T14:00:00.000Z',
  })

  it('adds both drawers, and short plus over nets out', () => {
    const report = buildWholeDayReport([evening, morning], new Map())
    expect(report.kind).toBe('whole_day')
    expect(report.title).toBe('Whole day · 2 drawers')
    expect(report.parts.map((p) => p.shiftId)).toEqual(['morning', 'evening'])
    expect(report.varianceCents).toBe(-8_000 + 10_000)
    expect(report.verdict).toBe('over')
    expect(report.expectedCents).toBe(945_000 + 620_000)
    expect(report.countedCents).toBe(937_000 + 630_000)
    expect(report.ledger.find((l) => l.key === 'float')?.cents).toBe(350_000)
    expect(report.payments).toBeNull()
  })

  it('is open while any drawer is open, and not counted while any is uncounted', () => {
    const open = { ...evening, status: 'open' as const, closedAt: null, expectedCash: null, closingCount: null }
    expect(buildWholeDayReport([morning, open], new Map()).verdict).toBe('open')
    const uncounted = { ...evening, closingCount: null }
    const report = buildWholeDayReport([morning, uncounted], new Map())
    expect(report.verdict).toBe('uncounted')
    expect(report.varianceCents).toBeNull()
    expect(report.countedCents).toBeNull()
  })

  it('merges sales by payment when every drawer has them', () => {
    const sales = new Map<string, DrawerSales | null>([
      ['morning', SALES],
      ['evening', { orders: 9, payments: [{ label: 'GCash', cents: 100_000, count: 3, isCash: false }] }],
    ])
    const report = buildWholeDayReport([morning, evening], sales)
    expect(report.payments).toEqual([
      { label: 'Cash', cents: 1_020_000, count: 30, isCash: true },
      { label: 'GCash', cents: 580_000, count: 14, isCash: false },
    ])
  })

  it('closes at the latest close, even when an earlier drawer closed last', () => {
    const late = { ...morning, closedAt: '2026-12-17T15:30:00.000Z' }
    expect(buildWholeDayReport([late, evening], new Map()).closedAt).toBe('2026-12-17T15:30:00.000Z')
  })

  it('the list line gives the same verdict as the report', () => {
    expect(wholeDayVerdict([morning, evening])).toEqual({ verdict: 'over', varianceCents: 2_000 })
    const open = { ...evening, status: 'open' as const, closedAt: null, expectedCash: null, closingCount: null }
    expect(wholeDayVerdict([morning, open])).toEqual({ verdict: 'open', varianceCents: null })
    expect(wholeDayVerdict([morning, { ...evening, closingCount: null }])).toEqual({ verdict: 'uncounted', varianceCents: null })
  })

  it('needs at least one drawer', () => {
    expect(() => buildWholeDayReport([], new Map())).toThrow()
  })
})

describe('grouping by business day', () => {
  it('uses the server stamp, else the Manila day it opened', () => {
    expect(drawerDayOf({ businessDay: '2026-12-16', openedAt: '2026-12-16T18:00:00.000Z' })).toBe('2026-12-16')
    // 18:00Z on Dec 16 is 2 AM Dec 17 in Manila.
    expect(drawerDayOf({ businessDay: null, openedAt: '2026-12-16T18:00:00.000Z' })).toBe('2026-12-17')
  })

  it('puts the newest day first and each day oldest drawer first', () => {
    const days = groupDrawersByDay([
      shift({ id: 'b', openedAt: '2026-12-17T09:00:00.000Z' }),
      shift({ id: 'old', businessDay: '2026-12-15' }),
      shift({ id: 'a', openedAt: '2026-12-17T01:00:00.000Z' }),
    ])
    expect(days.map((d) => [d.businessDay, d.shifts.map((s) => s.id)])).toEqual([
      ['2026-12-17', ['a', 'b']],
      ['2026-12-15', ['old']],
    ])
  })
})

describe('sales helpers', () => {
  it('merges payments by label, biggest first', () => {
    expect(mergePayments([[{ label: 'B', cents: 1, count: 1, isCash: false }], [{ label: 'A', cents: 5, count: 1, isCash: true }, { label: 'B', cents: 1, count: 2, isCash: false }]])).toEqual([
      { label: 'A', cents: 5, count: 1, isCash: true },
      { label: 'B', cents: 2, count: 3, isCash: false },
    ])
  })
  it('totals a drawer and hides money a blind count keeps back', () => {
    expect(drawerSalesTotal(SALES)).toBe(1_500_000)
    expect(drawerSalesTotal(null)).toBeNull()
    expect(toDrawerSales({ source: 'server', hidden: true, payments: null } as never)).toBeNull()
    expect(toDrawerSales({ source: 'unavailable', hidden: false, payments: [] } as never)).toBeNull()
  })
})
