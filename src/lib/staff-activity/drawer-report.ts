/**
 * The drawer report: what one cash drawer did on one business day, or what a
 * cashier's drawers did together when they held two on the same day.
 *
 * Every money figure here is in centavos so a whole day adds up exactly; the
 * stored shift numbers are pesos and get converted once on the way in.
 *
 * "Cash sales, after refunds" is worked out from the stored drawer numbers
 * (expected − float − pay-ins + pay-outs + pickups) because the till never
 * stores refunds on their own: the expected cash already has them taken off.
 *
 * Pure: the pages fetch, this decides.
 */

import { toBusinessDayKey } from '@/lib/inventory/business-day'
import type { ShiftCashMoveKind } from './shift-cash-moves'
import type { StaffShiftRecord } from './staff-activity-service'
import { judgeShift, type ShiftVerdictKind } from './shift-summary'

/** One payment bucket of a drawer's sales (from the shift sales report). */
export interface DrawerPayment {
  label: string
  cents: number
  count: number
  isCash: boolean
}

/** What the sales report said about one drawer; null = not loaded or hidden. */
export interface DrawerSales {
  payments: readonly DrawerPayment[]
  orders: number
}

export type DrawerLedgerKey = 'float' | 'cash_sales' | 'pay_in' | 'pay_out' | 'collect' | 'expected' | 'counted'

export interface DrawerLedgerLine {
  key: DrawerLedgerKey
  label: string
  /** null = not known yet (an open drawer has no expected or counted cash). */
  cents: number | null
  /** How the line moves the expected cash. */
  sign: 'plus' | 'minus' | 'total'
}

export type DrawerEventKind = 'opened' | ShiftCashMoveKind | 'closed'

export interface DrawerEvent {
  kind: DrawerEventKind
  at: string
  label: string
  cents: number | null
  reason: string | null
  byName: string | null
  /** Which drawer, on a whole-day report. */
  drawerLabel: string | null
}

export interface DrawerPart {
  shiftId: string
  drawerLabel: string
  openedAt: string
  closedAt: string | null
  verdict: ShiftVerdictKind
  varianceCents: number | null
  expectedCents: number | null
  countedCents: number | null
}

export interface DrawerReport {
  kind: 'drawer' | 'whole_day'
  shiftIds: string[]
  staffName: string
  /** "Cashier 1", "Own drawer", or "Whole day · 2 drawers". */
  title: string
  businessDay: string
  openedAt: string
  /** null while any drawer of it is still open. */
  closedAt: string | null
  verdict: ShiftVerdictKind
  varianceCents: number | null
  expectedCents: number | null
  countedCents: number | null
  ledger: DrawerLedgerLine[]
  /** Merged across drawers, biggest first. null = the sales could not be read. */
  payments: DrawerPayment[] | null
  orders: number | null
  events: DrawerEvent[]
  notes: string[]
  closedByName: string | null
  /** The drawers a whole-day report adds up, oldest first. Empty for one drawer. */
  parts: DrawerPart[]
}

export interface DrawerDay {
  businessDay: string
  /** Oldest first. */
  shifts: StaffShiftRecord[]
}

const OWN_DRAWER = 'Own drawer'

function toCents(pesos: number | null | undefined): number | null {
  if (pesos === null || pesos === undefined || !Number.isFinite(pesos)) return null
  return Math.round(pesos * 100)
}

function sumKnown(values: readonly (number | null)[]): number | null {
  if (values.some((value) => value === null)) return null
  return values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
}

export function drawerLabelOf(shift: Pick<StaffShiftRecord, 'drawerName'>): string {
  const name = shift.drawerName?.trim()
  return name ? name : OWN_DRAWER
}

/** The business day a drawer belongs to: the server's stamp, else its Manila open day. */
export function drawerDayOf(shift: Pick<StaffShiftRecord, 'businessDay' | 'openedAt'>): string {
  return shift.businessDay ?? toBusinessDayKey(shift.openedAt)
}

/** Drawers by business day, newest day first, each day's drawers oldest first. */
export function groupDrawersByDay(shifts: readonly StaffShiftRecord[]): DrawerDay[] {
  const byDay = new Map<string, StaffShiftRecord[]>()
  for (const shift of shifts) {
    const day = drawerDayOf(shift)
    const list = byDay.get(day) ?? []
    list.push(shift)
    byDay.set(day, list)
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([businessDay, list]) => ({
      businessDay,
      shifts: [...list].sort((a, b) => a.openedAt.localeCompare(b.openedAt)),
    }))
}

interface DrawerMoney {
  floatCents: number
  payInCents: number
  payOutCents: number
  collectCents: number
  expectedCents: number | null
  countedCents: number | null
  cashSalesCents: number | null
}

function moneyOf(shift: StaffShiftRecord, sales: DrawerSales | null): DrawerMoney {
  const floatCents = toCents(shift.openingFloat) ?? 0
  const payInCents = toCents(shift.paidIn ?? 0) ?? 0
  const payOutCents = toCents(shift.paidOut ?? 0) ?? 0
  const collectCents = toCents(shift.collected ?? 0) ?? 0
  const expectedCents = shift.status === 'open' ? null : toCents(shift.expectedCash)
  const countedCents = shift.status === 'open' ? null : toCents(shift.closingCount)
  const fromLedger =
    expectedCents === null ? null : expectedCents - floatCents - payInCents + payOutCents + collectCents
  const fromSales = sales ? sales.payments.filter((p) => p.isCash).reduce((sum, p) => sum + p.cents, 0) : null
  return {
    floatCents,
    payInCents,
    payOutCents,
    collectCents,
    expectedCents,
    countedCents,
    cashSalesCents: fromLedger ?? fromSales,
  }
}

function ledgerOf(money: DrawerMoney): DrawerLedgerLine[] {
  const lines: DrawerLedgerLine[] = [
    { key: 'float', label: 'Opening cash', cents: money.floatCents, sign: 'plus' },
    { key: 'cash_sales', label: 'Cash sales, after refunds', cents: money.cashSalesCents, sign: 'plus' },
  ]
  if (money.payInCents > 0) lines.push({ key: 'pay_in', label: 'Pay in', cents: money.payInCents, sign: 'plus' })
  if (money.payOutCents > 0) lines.push({ key: 'pay_out', label: 'Pay out', cents: money.payOutCents, sign: 'minus' })
  if (money.collectCents > 0) {
    lines.push({ key: 'collect', label: 'Pickups to safe', cents: money.collectCents, sign: 'minus' })
  }
  lines.push({ key: 'expected', label: 'Expected', cents: money.expectedCents, sign: 'total' })
  lines.push({ key: 'counted', label: 'Counted', cents: money.countedCents, sign: 'total' })
  return lines
}

const MOVE_LABELS: Record<ShiftCashMoveKind, string> = {
  collect: 'Pickup to safe',
  pay_in: 'Pay in',
  pay_out: 'Pay out',
}

function eventsOf(shift: StaffShiftRecord, drawerLabel: string | null): DrawerEvent[] {
  const events: DrawerEvent[] = [
    {
      kind: 'opened',
      at: shift.openedAt,
      label: 'Opened the drawer',
      cents: toCents(shift.openingFloat),
      reason: null,
      byName: shift.staffName,
      drawerLabel,
    },
  ]
  const moves = [...(shift.cashMoves ?? [])].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
  for (const move of moves) {
    events.push({
      kind: move.kind,
      at: move.createdAt ?? shift.openedAt,
      label: MOVE_LABELS[move.kind],
      cents: toCents(move.amount),
      reason: move.reason,
      byName: move.recordedByName,
      drawerLabel,
    })
  }
  if (shift.closedAt) {
    events.push({
      kind: 'closed',
      at: shift.closedAt,
      label: shift.closedByName ? `Closed by ${shift.closedByName}` : 'Counted and closed',
      cents: toCents(shift.closingCount),
      reason: null,
      byName: shift.closedByName ?? shift.staffName,
      drawerLabel,
    })
  }
  return events
}

/** Merge payment buckets by label, biggest first. */
export function mergePayments(lists: readonly (readonly DrawerPayment[])[]): DrawerPayment[] {
  const byLabel = new Map<string, DrawerPayment>()
  for (const list of lists) {
    for (const payment of list) {
      const known = byLabel.get(payment.label)
      byLabel.set(
        payment.label,
        known
          ? { ...known, cents: known.cents + payment.cents, count: known.count + payment.count }
          : { ...payment },
      )
    }
  }
  return [...byLabel.values()].sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label))
}

function verdictFromVariance(varianceCents: number): ShiftVerdictKind {
  if (varianceCents === 0) return 'balanced'
  return varianceCents < 0 ? 'short' : 'over'
}

function verdictOfParts(parts: readonly Pick<DrawerPart, 'verdict' | 'varianceCents'>[]): {
  verdict: ShiftVerdictKind
  varianceCents: number | null
} {
  if (parts.some((part) => part.verdict === 'open')) return { verdict: 'open', varianceCents: null }
  if (parts.some((part) => part.verdict === 'uncounted')) return { verdict: 'uncounted', varianceCents: null }
  const varianceCents = parts.reduce((sum, part) => sum + (part.varianceCents ?? 0), 0)
  return { verdict: verdictFromVariance(varianceCents), varianceCents }
}

/** One day's drawers as one verdict: open while any is open, not counted while any closed one has no count. */
export function wholeDayVerdict(shifts: readonly StaffShiftRecord[]): { verdict: ShiftVerdictKind; varianceCents: number | null } {
  return verdictOfParts(
    shifts.map((shift) => {
      const judged = judgeShift(shift)
      return { verdict: judged.kind, varianceCents: toCents(judged.variance) }
    }),
  )
}

function partOf(shift: StaffShiftRecord): DrawerPart {
  const verdict = judgeShift(shift)
  const money = moneyOf(shift, null)
  return {
    shiftId: shift.id,
    drawerLabel: drawerLabelOf(shift),
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    verdict: verdict.kind,
    varianceCents: toCents(verdict.variance),
    expectedCents: money.expectedCents,
    countedCents: money.countedCents,
  }
}

/** One drawer's report. */
export function buildDrawerReport(shift: StaffShiftRecord, sales: DrawerSales | null): DrawerReport {
  const verdict = judgeShift(shift)
  const money = moneyOf(shift, sales)
  return {
    kind: 'drawer',
    shiftIds: [shift.id],
    staffName: shift.staffName,
    title: drawerLabelOf(shift),
    businessDay: drawerDayOf(shift),
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    verdict: verdict.kind,
    varianceCents: toCents(verdict.variance),
    expectedCents: money.expectedCents,
    countedCents: money.countedCents,
    ledger: ledgerOf(money),
    payments: sales ? mergePayments([sales.payments]) : null,
    orders: sales ? sales.orders : null,
    events: eventsOf(shift, null),
    notes: shift.note?.trim() ? [shift.note.trim()] : [],
    closedByName: shift.closedByName ?? null,
    parts: [],
  }
}

/**
 * Every drawer one person held on one business day, added up. The verdict is
 * open while any drawer is open, not counted while any closed drawer has no
 * count, and otherwise the sum of the drawers' differences.
 */
export function buildWholeDayReport(
  shifts: readonly StaffShiftRecord[],
  salesByShift: ReadonlyMap<string, DrawerSales | null>,
): DrawerReport {
  if (shifts.length === 0) throw new Error('A whole-day report needs at least one drawer.')
  const ordered = [...shifts].sort((a, b) => a.openedAt.localeCompare(b.openedAt))
  const moneys = ordered.map((shift) => moneyOf(shift, salesByShift.get(shift.id) ?? null))
  const parts = ordered.map(partOf)

  const money: DrawerMoney = {
    floatCents: moneys.reduce((sum, m) => sum + m.floatCents, 0),
    payInCents: moneys.reduce((sum, m) => sum + m.payInCents, 0),
    payOutCents: moneys.reduce((sum, m) => sum + m.payOutCents, 0),
    collectCents: moneys.reduce((sum, m) => sum + m.collectCents, 0),
    expectedCents: sumKnown(moneys.map((m) => m.expectedCents)),
    countedCents: sumKnown(moneys.map((m) => m.countedCents)),
    cashSalesCents: sumKnown(moneys.map((m) => m.cashSalesCents)),
  }

  const { verdict, varianceCents } = verdictOfParts(parts)

  const salesLists = ordered.map((shift) => salesByShift.get(shift.id) ?? null)
  const allSales = salesLists.every((sales) => sales !== null)
  const anyOpen = ordered.some((shift) => !shift.closedAt)
  const latestClose = ordered.reduce<string | null>(
    (latest, shift) => (shift.closedAt && (!latest || shift.closedAt > latest) ? shift.closedAt : latest),
    null,
  )

  return {
    kind: 'whole_day',
    shiftIds: ordered.map((shift) => shift.id),
    staffName: ordered[0].staffName,
    title: `Whole day · ${ordered.length} ${ordered.length === 1 ? 'drawer' : 'drawers'}`,
    businessDay: drawerDayOf(ordered[0]),
    openedAt: ordered[0].openedAt,
    closedAt: anyOpen ? null : latestClose,
    verdict,
    varianceCents,
    expectedCents: money.expectedCents,
    countedCents: money.countedCents,
    ledger: ledgerOf(money),
    payments: allSales ? mergePayments(salesLists.map((sales) => sales?.payments ?? [])) : null,
    orders: allSales ? salesLists.reduce((sum, sales) => sum + (sales?.orders ?? 0), 0) : null,
    events: ordered
      .flatMap((shift) => eventsOf(shift, drawerLabelOf(shift)))
      .sort((a, b) => a.at.localeCompare(b.at)),
    notes: ordered.flatMap((shift) => (shift.note?.trim() ? [`${drawerLabelOf(shift)}: ${shift.note.trim()}`] : [])),
    closedByName: null,
    parts,
  }
}
