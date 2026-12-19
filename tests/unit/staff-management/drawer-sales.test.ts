/**
 * Drawer reports show the drawer's own cashier's sales, never the whole
 * store's sales during the drawer's hours (QA, PR 187: with two drawers open
 * at once, each report showed both cashiers' sales).
 */
import { DRAWER_SALES_SCOPE, readDrawerSales } from '@/lib/staff-activity/drawer-sales'
import type { CashRpcClient } from '@/lib/cash/cash-rpc'

const ANA = '11111111-1111-4111-8111-111111111111'
const BEN = '22222222-2222-4222-8222-222222222222'

function report(cashCents: number, gcashCents: number) {
  return {
    source: 'server',
    scope: 'cashier',
    hidden: false,
    window: { from: '2026-12-16T15:40:00.000Z', to: '2026-12-16T19:30:00.000Z' },
    shift: null,
    summary: {
      orders: 2, grossCents: cashCents + gcashCents, discountCents: 0, netCents: cashCents + gcashCents, serviceChargeCents: 0,
      deliveryCents: 0, collectedCents: cashCents + gcashCents, unpaidCents: 0, overpaidCents: 0, voidCount: 0, voidCents: 0, refundCents: 0,
    },
    payments: [
      { key: 'name:cash', label: 'Cash', cents: cashCents, count: 1 },
      { key: 'name:gcash', label: 'GCash', cents: gcashCents, count: 1 },
    ],
    orderTypes: [],
    channels: [],
    items: [],
    receipts: [],
    receiptsTruncated: false,
    firstNumber: null,
    lastNumber: null,
  }
}

describe('readDrawerSales', () => {
  it("asks the database for each drawer's own cashier's sales", async () => {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
    const byShift: Record<string, unknown> = { [ANA]: report(15000, 14000), [BEN]: report(41900, 0) }
    const client: CashRpcClient = {
      rpc: (fn, args) => {
        calls.push({ fn, args })
        return Promise.resolve({ data: byShift[args.p_shift_id as string], error: null })
      },
    }

    const { sales, note } = await readDrawerSales(client, [ANA, BEN])

    expect(DRAWER_SALES_SCOPE).toBe('cashier')
    expect(calls).toEqual([
      { fn: 'report_shift_sales', args: { p_shift_id: ANA, p_scope: 'cashier' } },
      { fn: 'report_shift_sales', args: { p_shift_id: BEN, p_scope: 'cashier' } },
    ])
    expect(note).toBeNull()
    // Each drawer keeps its own figures: nothing from the other drawer open at the same time.
    expect(sales.get(ANA)?.payments.map((p) => [p.label, p.cents, p.isCash])).toEqual([
      ['Cash', 15000, true],
      ['GCash', 14000, false],
    ])
    expect(sales.get(BEN)?.payments.map((p) => [p.label, p.cents])).toEqual([
      ['Cash', 41900],
      ['GCash', 0],
    ])
  })
})
