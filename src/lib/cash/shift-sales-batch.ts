/**
 * Each shift's sales for the Shifts tab, read a few at a time.
 *
 * One `report_shift_sales` call per shift, through the caller's own session,
 * so the database still decides who may see a shift's money. Every store
 * shares one database, so the calls run a few at a time, and a page never
 * reads more than `SHIFT_SALES_LOOKUP_LIMIT` shifts.
 */

import type { CashRpcClient, CashResult } from './cash-rpc'
import { readShiftSales, type ShiftSalesReport } from './shift-sales'
import { PICKER_MAX_DAYS } from '@/lib/date-picker/picker-period'

/** Drawers a busy store opens in one business day, with room to spare. */
const DRAWERS_PER_DAY_ALLOWANCE = 5

/**
 * The most shifts one Shifts page adds up: every drawer of the longest range
 * the date picker allows at a busy store, so the total card covers them all.
 */
export const SHIFT_SALES_LOOKUP_LIMIT = PICKER_MAX_DAYS * DRAWERS_PER_DAY_ALLOWANCE

/** Parallel report calls per page. */
export const SHIFT_SALES_CONCURRENCY = 4

export async function readSalesForShifts(
  client: CashRpcClient,
  shiftIds: readonly string[],
  { limit = SHIFT_SALES_LOOKUP_LIMIT, concurrency = SHIFT_SALES_CONCURRENCY }: { limit?: number; concurrency?: number } = {},
): Promise<Map<string, CashResult<ShiftSalesReport>>> {
  const queue = shiftIds.slice(0, limit)
  const results = new Map<string, CashResult<ShiftSalesReport>>()
  let next = 0
  async function worker(): Promise<void> {
    while (next < queue.length) {
      const id = queue[next]
      next += 1
      results.set(id, await readShiftSales(client, id))
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker))
  return results
}
