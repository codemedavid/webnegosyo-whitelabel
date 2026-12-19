/**
 * What a Shifts row (or the online and other orders line) shows for money: a
 * figure, or a word. Pure, so "never a false ₱0" is tested: a figure that is
 * hidden, not loaded or failed stays a word.
 */

import type { CashResult } from './cash-rpc'
import { cashAndNonCash, type ShiftSalesReport } from './shift-sales'

export type ShiftSalesFigures =
  | { kind: 'ready'; netCents: number; cashCents: number; nonCashCents: number; receipts: number }
  /** Blind count still open: pesos after the count. Receipts null = not known. */
  | { kind: 'hidden'; receipts: number | null }
  /** The store's orders are not in the platform database. */
  | { kind: 'unavailable' }
  | { kind: 'failed'; message: string }
  /** Not looked up (more shifts than the page reads at once). */
  | { kind: 'not_loaded' }

export function salesFigures(result: CashResult<ShiftSalesReport> | null): ShiftSalesFigures {
  if (result === null) return { kind: 'not_loaded' }
  if (!result.ok) return { kind: 'failed', message: result.error.message }
  const report = result.data
  if (report.source === 'unavailable') return { kind: 'unavailable' }
  const split = cashAndNonCash(report)
  if (report.hidden || report.summary === null || split === null) return { kind: 'hidden', receipts: report.receipts.length }
  return {
    kind: 'ready',
    netCents: report.summary.netCents,
    cashCents: split.cashCents,
    nonCashCents: split.nonCashCents,
    receipts: report.summary.orders,
  }
}

