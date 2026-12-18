/**
 * The sales behind each drawer, for the drawer report and the drawer list.
 *
 * Read through the caller's own session (`report_shift_sales`), so the
 * database decides who may see a drawer's money: the cashier who held it or
 * someone who handles cash. Capped, because each drawer is one call.
 *
 * Always the drawer's own cashier's sales (scope 'cashier'), never the whole
 * store's sales during the drawer's hours: when two drawers are open at once,
 * each report shows only what its own cashier rang.
 */

import { readShiftSales, isCashPayment, type ShiftSalesReport, type ShiftSalesScope } from '@/lib/cash/shift-sales'
import type { CashRpcClient } from '@/lib/cash/cash-rpc'
import type { DrawerSales } from './drawer-report'

/** A drawer report's sales are its cashier's own. */
export const DRAWER_SALES_SCOPE: ShiftSalesScope = 'cashier'

/** The most drawers whose sales one page reads. */
export const MAX_DRAWER_SALES_READS = 40

export const DRAWER_SALES_UNAVAILABLE_NOTE =
  'This store’s orders aren’t kept where the drawer reports can read them, so sales by payment can’t show here.'

export interface DrawerSalesRead {
  sales: Map<string, DrawerSales | null>
  /** Why some or all sales are missing; null when every read worked. */
  note: string | null
}

/** A shift sales report as the drawer report needs it; null when its money is hidden or unknown. */
export function toDrawerSales(report: ShiftSalesReport): DrawerSales | null {
  if (report.source !== 'server' || report.hidden || report.payments === null) return null
  return {
    orders: report.summary?.orders ?? 0,
    payments: report.payments.map((payment) => ({
      label: payment.label,
      cents: payment.cents,
      count: payment.count,
      isCash: isCashPayment(payment),
    })),
  }
}

export async function readDrawerSales(
  client: CashRpcClient,
  shiftIds: readonly string[],
  max = MAX_DRAWER_SALES_READS,
): Promise<DrawerSalesRead> {
  const wanted = shiftIds.slice(0, max)
  const results = await Promise.all(wanted.map((id) => readShiftSales(client, id, DRAWER_SALES_SCOPE)))
  const sales = new Map<string, DrawerSales | null>()
  let note: string | null = null
  results.forEach((result, index) => {
    if (result.ok) {
      sales.set(wanted[index], toDrawerSales(result.data))
      if (result.data.source === 'unavailable') note = DRAWER_SALES_UNAVAILABLE_NOTE
    } else {
      sales.set(wanted[index], null)
      note = result.error.message
    }
  })
  return { sales, note }
}

/** Total sales of one drawer, in centavos; null when unknown. */
export function drawerSalesTotal(sales: DrawerSales | null | undefined): number | null {
  if (!sales) return null
  return sales.payments.reduce((sum, payment) => sum + payment.cents, 0)
}
