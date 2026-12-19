/**
 * Cash > Shifts figures, counted per cashier (JAD, 2026-12-19).
 *
 * Each row is its drawer's OWN cashier's sales, the same figures the drawer
 * report prints, read for up to 100 drawers in one `report_shift_drawer_totals`
 * call (20261219100000). Orders no drawer holds (online orders, and POS
 * orders rung with no drawer open) come from `report_sales_outside_drawers`
 * and show on their own line. Together they hold every order once, so two
 * drawers open at the same time are never counted twice.
 *
 * Both calls go through the caller's own session, so the database still
 * decides who may see which drawer's money. A database without these
 * functions yet (the platform until PR 187's migration is applied) falls
 * back to one drawer report per row, for the first
 * `FALLBACK_LOOKUP_LIMIT` drawers only, so a page never costs hundreds of
 * calls.
 */

import { z } from 'zod'
import { salesFigures, type ShiftSalesFigures } from './shift-figures'
import { callCashRpc, type CashDbError, type CashResult, type CashRpcClient } from './cash-rpc'
import { CASH_SALES_FAILED_MESSAGE, PERIOD_SALES_FORBIDDEN_MESSAGE, isCashPayment, readShiftSales } from './shift-sales'

/** Drawers per `report_shift_drawer_totals` call (the function's own cap). */
export const DRAWER_TOTALS_PER_CALL = 100
/** Calls in flight at once. */
export const DRAWER_TOTALS_CONCURRENCY = 2
/** Without the batch function: drawer reports read per page, a few at a time. */
export const FALLBACK_LOOKUP_LIMIT = 40
const FALLBACK_CONCURRENCY = 4

export const TOO_LONG_MESSAGE = 'Open too long to add up'
export const NOT_YOURS_MESSAGE = 'You can’t see this drawer’s sales'

const cents = z.number().finite()
const paymentSchema = z.object({ key: z.string(), label: z.string(), cents, count: cents })
const shiftId = z.string().uuid()
const rowSchema = z.discriminatedUnion('status', [
  z.object({ shiftId, status: z.literal('ok'), orders: cents, netCents: cents, payments: z.array(paymentSchema) }),
  z.object({ shiftId, status: z.literal('hidden') }),
  z.object({ shiftId, status: z.literal('unavailable') }),
  z.object({ shiftId, status: z.literal('too_long') }),
])
const totalsSchema = z.object({ shifts: z.array(rowSchema) })

type Payment = z.infer<typeof paymentSchema>

function readyFigures(orders: number, netCents: number, payments: readonly Payment[]): ShiftSalesFigures {
  let cashCents = 0
  let nonCashCents = 0
  for (const payment of payments) {
    if (isCashPayment(payment)) cashCents += payment.cents
    else nonCashCents += payment.cents
  }
  return { kind: 'ready', netCents, cashCents, nonCashCents, receipts: orders }
}

function rowFigures(row: z.infer<typeof rowSchema>): ShiftSalesFigures {
  switch (row.status) {
    case 'ok':
      return readyFigures(row.orders, row.netCents, row.payments)
    case 'hidden':
      return { kind: 'hidden', receipts: null }
    case 'unavailable':
      return { kind: 'unavailable' }
    case 'too_long':
      return { kind: 'failed', message: TOO_LONG_MESSAGE }
  }
}

/** PostgREST / Postgres: the function is not in this database yet. */
export function isMissingFunction(error: CashDbError | null): boolean {
  if (!error) return false
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message)
}

async function inPool<T>(items: readonly T[], concurrency: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  async function worker(): Promise<void> {
    while (next < items.length) {
      const item = items[next]
      next += 1
      await work(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export interface DrawerTotalsRead {
  figures: Map<string, ShiftSalesFigures>
  /** True when the database lacked the batch function and drawer reports were read instead. */
  isFallback: boolean
}

/** One drawer report per row, for the first few drawers (a database without the batch function). */
async function readFallback(client: CashRpcClient, ids: readonly string[]): Promise<Map<string, ShiftSalesFigures>> {
  const figures = new Map<string, ShiftSalesFigures>()
  await inPool(ids.slice(0, FALLBACK_LOOKUP_LIMIT), FALLBACK_CONCURRENCY, async (id) => {
    figures.set(id, salesFigures(await readShiftSales(client, id, 'cashier')))
  })
  return figures
}

/** Every drawer's own sales, a hundred drawers per call. A drawer missing from the map was not looked up. */
export async function readDrawerTotals(client: CashRpcClient, shiftIds: readonly string[]): Promise<DrawerTotalsRead> {
  const ids = [...new Set(shiftIds)]
  const figures = new Map<string, ShiftSalesFigures>()
  let isMissing = false
  await inPool(chunks(ids, DRAWER_TOTALS_PER_CALL), DRAWER_TOTALS_CONCURRENCY, async (batch) => {
    if (isMissing) return
    let reply: { data: unknown; error: CashDbError | null }
    try {
      reply = await client.rpc('report_shift_drawer_totals', { p_shift_ids: batch })
    } catch (error) {
      console.error('[cash] report_shift_drawer_totals failed', error instanceof Error ? error.message : String(error))
      for (const id of batch) figures.set(id, { kind: 'failed', message: CASH_SALES_FAILED_MESSAGE })
      return
    }
    if (isMissingFunction(reply.error)) {
      isMissing = true
      return
    }
    const parsed = reply.error ? null : totalsSchema.safeParse(reply.data)
    if (!parsed || !parsed.success) {
      console.error('[cash] report_shift_drawer_totals failed', reply.error ? `${reply.error.code ?? 'no code'}: ${reply.error.message}` : 'unexpected shape')
      for (const id of batch) figures.set(id, { kind: 'failed', message: CASH_SALES_FAILED_MESSAGE })
      return
    }
    const answered = new Map(parsed.data.shifts.map((row) => [row.shiftId, rowFigures(row)]))
    // A drawer the caller may not read is left out by the database.
    for (const id of batch) figures.set(id, answered.get(id) ?? { kind: 'failed', message: NOT_YOURS_MESSAGE })
  })
  if (isMissing) return { figures: await readFallback(client, ids), isFallback: true }
  return { figures, isFallback: false }
}

const outsideSchema = z.union([
  z.object({ source: z.literal('unavailable') }),
  z.object({ source: z.literal('server'), orders: cents, netCents: cents, payments: z.array(paymentSchema) }),
])

export interface OutsideWindow {
  tenantId: string
  /** Half-open [startIso, endIso): the picked business days. */
  startIso: string
  endIso: string
  /** null = every branch the caller reaches. */
  outletId: string | null
}

/**
 * The orders no drawer holds over the picked days. `null` when the line can't
 * be shown at all: a database without the function, a store whose orders
 * live elsewhere, or a caller without the Reports permission.
 */
export async function readSalesOutsideDrawers(client: CashRpcClient, window: OutsideWindow): Promise<ShiftSalesFigures | null> {
  let missing = false
  const probe: CashRpcClient = {
    rpc: async (fn, args) => {
      const reply = await client.rpc(fn, args)
      if (isMissingFunction(reply.error)) missing = true
      return reply
    },
  }
  const args: Record<string, unknown> = {
    p_tenant: window.tenantId,
    p_from: new Date(window.startIso).toISOString(),
    p_to: new Date(window.endIso).toISOString(),
    ...(window.outletId ? { p_outlet: window.outletId } : {}),
  }
  const result: CashResult<z.infer<typeof outsideSchema>> = await callCashRpc(probe, 'report_sales_outside_drawers', args, (data) => outsideSchema.parse(data), {
    forbiddenMessage: PERIOD_SALES_FORBIDDEN_MESSAGE,
    failedMessage: CASH_SALES_FAILED_MESSAGE,
  })
  if (missing) return null
  if (!result.ok) return result.error.kind === 'forbidden' ? null : { kind: 'failed', message: result.error.message }
  if (result.data.source === 'unavailable') return null
  return readyFigures(result.data.orders, result.data.netCents, result.data.payments)
}
