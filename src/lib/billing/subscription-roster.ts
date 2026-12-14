/**
 * The superadmin's collections view: every tenant, ranked by who needs chasing.
 *
 * Pure, so the ordering and the arithmetic are testable without a database.
 * The page fetches; this decides what the rows mean.
 *
 * Ordered by urgency rather than alphabetically. A list of 172 tenants sorted
 * by name buries the three that owe money, and a collections screen that hides
 * the debtors is decoration.
 */

import {
  resolveManualBlock,
  resolveSubscriptionAccess,
  type SubscriptionState,
} from '@/lib/billing/subscription-status'
import { MONTHLY_PRICE_PHP } from '@/lib/billing/plan'
import { toBusinessDayKey } from '@/lib/inventory/business-day'

export interface RosterInput {
  tenantId: string
  name: string
  slug: string
  /** Whether the tenant store itself is active (`tenants.is_active`). Defaults to true when omitted. */
  isActive?: boolean | null
  status?: string | null
  paidThrough?: string | null
  graceDays?: number | null
  monthlyPricePhp?: number | null
  /** `tenants.created_at` — when the store was created on the platform. */
  joinedAt?: string | null
  /** `YYYY-MM-DD`; the date this client's month turns over. */
  billingAnchorDate?: string | null
}

export interface RosterRow {
  tenantId: string
  name: string
  slug: string
  isActive: boolean
  state: SubscriptionState
  isBlocked: boolean
  daysOverdue: number
  /** Days left before the paid period lapses; null when not applicable. */
  daysUntilDue: number | null
  /** Current, but lapsing inside `DUE_SOON_WINDOW_DAYS`. Never true when late. */
  isDueSoon: boolean
  /**
   * No paid-through date and no manual block: nobody has ever set up this
   * client's billing.
   *
   * The gate keeps such a tenant open (`state: 'active'`) — every uncertain
   * case resolves to open — but that is access, not payment. The screen must
   * not call them "Paid", and MRR must not count money they never sent.
   */
  isUnbilled: boolean
  /**
   * Which deliberate act closed this tenant, or null if the calendar did it.
   *
   * All three land on `state: 'paused'`, but only `'paused'` may be lifted
   * with a click: a lapsed tenant has to pay, and a cancelled one ended the
   * relationship. The screen needs the kind, not merely the fact.
   */
  manualBlock: 'paused' | 'cancelled' | null
  paidThroughDayKey: string | null
  monthlyPricePhp: number
  /**
   * The Manila day the store was created, or null.
   *
   * Never the same question as `anchorDayKey`: a client can have joined in
   * March and be anchored to August because that is when they started paying.
   */
  joinedDayKey: string | null
  /** The date this client's month turns over, or null when unanchored. */
  anchorDayKey: string | null
}

export interface RosterSummary {
  total: number
  /** Tenants paid up through a real date. Excludes the never-billed. */
  active: number
  /** Tenants open with no billing set up at all. */
  unbilled: number
  inGrace: number
  paused: number
  /** Tenants still current, but lapsing inside the window. */
  dueSoon: number
  /** Monthly recurring revenue from tenants who are actually paying. */
  mrrPhp: number
  /** Money owed right now, by everyone past their paid-through date. */
  overduePhp: number
  /**
   * Money expected to come in this week. A forecast, deliberately kept apart
   * from `overduePhp`: blending a debt into a projection would let the owner
   * read money already owed as money still on schedule.
   */
  dueSoonPhp: number
}

/**
 * How far ahead the collections screen looks for renewals.
 *
 * A week, because that is the horizon the platform owner actually works to —
 * long enough to send a reminder and be paid before the date, short enough that
 * the list stays a to-do rather than a directory.
 */
export const DUE_SOON_WINDOW_DAYS = 7

/**
 * Sort weight: the more urgent, the lower.
 *
 * Money owed outranks money merely expected, so `dueSoon` sits below both
 * arrears states and above the comfortably paid.
 */
const PAUSED_ORDER = 0
const GRACE_ORDER = 1
const DUE_SOON_ORDER = 2
const ACTIVE_ORDER = 3

function sortWeight(row: RosterRow): number {
  if (row.state === 'paused') return PAUSED_ORDER
  if (row.state === 'grace') return GRACE_ORDER
  return row.isDueSoon ? DUE_SOON_ORDER : ACTIVE_ORDER
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** A real `YYYY-MM-DD`, or null. Rejects "2026-02-31". */
function toDayKeyOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !DAY_KEY_PATTERN.test(value)) return null
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10) === value ? value : null
}

/**
 * The Manila calendar day a timestamp fell on, or null.
 *
 * Guarded rather than allowed to throw: this screen's one job is listing who
 * owes money, and a single corrupt `created_at` must not take the whole
 * collections table down with it.
 */
function toJoinedDayKey(joinedAt: string | null | undefined): string | null {
  if (typeof joinedAt !== 'string') return null
  try {
    return toBusinessDayKey(joinedAt)
  } catch {
    return null
  }
}

function toRow(input: RosterInput, nowIso: string): RosterRow {
  const access = resolveSubscriptionAccess(
    { status: input.status, paid_through: input.paidThrough, grace_days: input.graceDays },
    nowIso
  )

  return {
    tenantId: input.tenantId,
    name: input.name,
    slug: input.slug,
    isActive: input.isActive !== false,
    state: access.state,
    isBlocked: access.isBlocked,
    daysOverdue: access.daysOverdue,
    daysUntilDue: access.daysUntilDue,
    // `daysUntilDue` is null for everyone without a live due date — the
    // unbilled, the late and the manually paused alike — so this cannot
    // mistake an unconfigured account for a renewal falling due today.
    isDueSoon: access.daysUntilDue !== null && access.daysUntilDue <= DUE_SOON_WINDOW_DAYS,
    isUnbilled: access.paidThroughDayKey === null && resolveManualBlock(input.status) === null,
    manualBlock: resolveManualBlock(input.status),
    paidThroughDayKey: access.paidThroughDayKey,
    monthlyPricePhp: input.monthlyPricePhp ?? MONTHLY_PRICE_PHP,
    joinedDayKey: toJoinedDayKey(input.joinedAt),
    // Validated, not echoed: the period arithmetic ignores an anchor it cannot
    // parse, so displaying one would promise a turnover date billing does not
    // keep.
    anchorDayKey: toDayKeyOrNull(input.billingAnchorDate),
  }
}

/**
 * Every tenant, most urgent first.
 *
 * Within a state, the longest-overdue comes first — that is the one whose
 * relationship is closest to being lost, not merely the one who owes most.
 */
export function buildSubscriptionRoster(
  inputs: readonly RosterInput[],
  nowIso: string
): RosterRow[] {
  return [...inputs]
    .map((input) => toRow(input, nowIso))
    .sort((a, b) => {
      const byState = sortWeight(a) - sortWeight(b)
      if (byState !== 0) return byState

      const byOverdue = b.daysOverdue - a.daysOverdue
      if (byOverdue !== 0) return byOverdue

      // Soonest to lapse first, so the top of the due-soon group is the tenant
      // to ring today.
      if (a.daysUntilDue !== null && b.daysUntilDue !== null) {
        const byDue = a.daysUntilDue - b.daysUntilDue
        if (byDue !== 0) return byDue
      }

      return a.name.localeCompare(b.name)
    })
}

/** Current on a real paid-through date — open AND billed. */
function isPaying(row: RosterRow): boolean {
  return row.state === 'active' && !row.isUnbilled
}

/**
 * The headline figures.
 *
 * MRR counts only tenants who are genuinely current. Counting a paused tenant's
 * ₱649 would report revenue that is not arriving, and a number that flatters is
 * worse than no number.
 */
export function summarizeRoster(rows: readonly RosterRow[]): RosterSummary {
  return rows.reduce<RosterSummary>(
    (summary, row) => ({
      total: summary.total + 1,
      active: summary.active + (isPaying(row) ? 1 : 0),
      unbilled: summary.unbilled + (row.isUnbilled ? 1 : 0),
      inGrace: summary.inGrace + (row.state === 'grace' ? 1 : 0),
      paused: summary.paused + (row.state === 'paused' ? 1 : 0),
      dueSoon: summary.dueSoon + (row.isDueSoon ? 1 : 0),
      mrrPhp: summary.mrrPhp + (isPaying(row) ? row.monthlyPricePhp : 0),
      dueSoonPhp: summary.dueSoonPhp + (row.isDueSoon ? row.monthlyPricePhp : 0),
      // Anyone past their date owes, grace or not. Grace buys them access, not
      // forgiveness.
      //
      // `paused` is counted even at zero days overdue, and that case is not
      // hypothetical: `resolveSubscriptionAccess` hardcodes `daysOverdue: 0`
      // for the terminal `paused`/`cancelled` statuses however stale their
      // `paid_through` is. On a days-overdue test alone, a tenant the platform
      // owner manually cut off months ago contributes ₱0 to the one figure on
      // this screen that means "money owed right now" — the most delinquent
      // accounts excluded from the collections total.
      overduePhp:
        summary.overduePhp +
        (row.daysOverdue > 0 || row.state === 'paused' ? row.monthlyPricePhp : 0),
    }),
    {
      total: 0,
      active: 0,
      unbilled: 0,
      inGrace: 0,
      paused: 0,
      dueSoon: 0,
      mrrPhp: 0,
      overduePhp: 0,
      dueSoonPhp: 0,
    }
  )
}
