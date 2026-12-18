/**
 * "Who do I need to collect from, in this time frame?" — one filter shared by
 * the web Subscriptions screen and the mobile console, so a client cannot be
 * inside "this week" on one and outside it on the other.
 *
 * Two questions, combinable:
 *   - WHEN is it due: today, this week (Mon–Sun, Manila), this month, or a
 *     custom from–to. A client's due day is the first day their paid period
 *     does not cover (`dueDayKeyOf`). An overdue client's due day is in the
 *     past, so "this month" includes the ones that lapsed earlier this month.
 *   - HOW LATE: at least N days overdue, whatever the due day.
 *
 * Pure. Day keys are Manila `YYYY-MM-DD`.
 */

import { addDays } from '@/lib/billing/billing-anchor'
import { dueDayKeyOf } from '@/lib/billing/collections-calendar'
import type { RosterRow } from '@/lib/billing/subscription-roster'

export const COLLECTION_PRESETS = ['all', 'today', 'this_week', 'this_month', 'custom'] as const
export type CollectionPreset = (typeof COLLECTION_PRESETS)[number]

export interface CollectionsFilterInput {
  preset?: CollectionPreset
  /** Custom range, inclusive. Required together when preset is 'custom'. */
  from?: string | null
  to?: string | null
  /** Keep only clients at least this many days overdue. */
  minDaysOverdue?: number | null
}

export interface CollectionWindow {
  fromDayKey: string
  toDayKey: string
}

/** Longest custom range accepted, so a typo cannot ask for a century. */
export const MAX_CUSTOM_RANGE_DAYS = 366

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_KEY.test(value)) return false
  // Round-trip the calendar fields so 2027-02-30 is refused.
  const [y, m, d] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(y, m - 1, d))
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d
}

function daysBetween(fromDayKey: string, toDayKey: string): number {
  return Math.round(
    (Date.parse(`${toDayKey}T00:00:00.000Z`) - Date.parse(`${fromDayKey}T00:00:00.000Z`)) / 86_400_000
  )
}

/**
 * The inclusive window a preset covers, null for 'all' (no date limit).
 * Throws on a malformed custom range — the caller turns that into a message.
 */
export function resolveCollectionWindow(
  input: CollectionsFilterInput,
  todayKey: string
): CollectionWindow | null {
  const preset = input.preset ?? 'all'
  switch (preset) {
    case 'all':
      return null
    case 'today':
      return { fromDayKey: todayKey, toDayKey: todayKey }
    case 'this_week': {
      // Monday-start week: getUTCDay() is 0 on Sunday.
      const weekday = new Date(`${todayKey}T00:00:00.000Z`).getUTCDay()
      const monday = addDays(todayKey, -((weekday + 6) % 7))
      return { fromDayKey: monday, toDayKey: addDays(monday, 6) }
    }
    case 'this_month': {
      const first = `${todayKey.slice(0, 7)}-01`
      const [year, month] = todayKey.split('-').map(Number)
      const nextFirst =
        month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
      return { fromDayKey: first, toDayKey: addDays(nextFirst, -1) }
    }
    case 'custom': {
      if (!isDayKey(input.from) || !isDayKey(input.to)) {
        throw new Error('Pick both a start and an end date.')
      }
      if (input.from > input.to) throw new Error('The start date is after the end date.')
      if (daysBetween(input.from, input.to) > MAX_CUSTOM_RANGE_DAYS) {
        throw new Error('Pick a range of one year or less.')
      }
      return { fromDayKey: input.from, toDayKey: input.to }
    }
    default:
      throw new Error('Unknown time frame.')
  }
}

/**
 * The clients to collect from: active, billed, not deliberately paused or
 * cancelled, due inside the window (if any) and late enough (if asked).
 * Sorted most overdue first, then soonest due.
 */
export function filterCollections(
  rows: readonly RosterRow[],
  input: CollectionsFilterInput,
  todayKey: string
): RosterRow[] {
  const window = resolveCollectionWindow(input, todayKey)
  const minDays =
    typeof input.minDaysOverdue === 'number' && Number.isFinite(input.minDaysOverdue)
      ? Math.max(0, Math.floor(input.minDaysOverdue))
      : null

  return rows
    .filter((row) => {
      if (!row.isActive || row.isUnbilled || row.manualBlock !== null) return false
      const due = dueDayKeyOf(row)
      if (due === null) return false
      if (window && (due < window.fromDayKey || due > window.toDayKey)) return false
      if (minDays !== null && row.daysOverdue < minDays) return false
      // Without a lateness filter, a window still only lists money not yet in:
      // a client already paid past the window is due later, not now.
      return true
    })
    .sort((a, b) => {
      if (b.daysOverdue !== a.daysOverdue) return b.daysOverdue - a.daysOverdue
      return (dueDayKeyOf(a) ?? '').localeCompare(dueDayKeyOf(b) ?? '')
    })
}

/** Total pesos the filtered clients owe for their next month. */
export function collectionsTotalPhp(rows: readonly RosterRow[]): number {
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.monthlyPricePhp) ? row.monthlyPricePhp : 0), 0)
}

/** Reads `?due=&from=&to=&overdue=` (or a bridge payload) into a filter; never throws. */
export function parseCollectionsFilter(params: {
  due?: unknown
  from?: unknown
  to?: unknown
  overdue?: unknown
}): CollectionsFilterInput & { preset: CollectionPreset; minDaysOverdue: number } {
  const preset = (COLLECTION_PRESETS as readonly string[]).includes(String(params.due))
    ? (params.due as CollectionPreset)
    : 'all'
  const overdue = Number(params.overdue)
  return {
    preset,
    from: typeof params.from === 'string' ? params.from : null,
    to: typeof params.to === 'string' ? params.to : null,
    minDaysOverdue: Number.isFinite(overdue) && overdue > 0 ? Math.min(Math.floor(overdue), 3650) : 0,
  }
}
