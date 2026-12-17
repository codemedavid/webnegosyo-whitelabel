/**
 * The date picker's period: one preset, or any day or range of days.
 *
 * Used by the Staff management pages and the Cash & remits Shifts and
 * Cashiers tabs (the Sales reports keep their own longer preset list in
 * `reports/period.ts`, which this builds on). Days are the store's BUSINESS
 * days: "Today" is the business day running now under the store's cutoff, not
 * the last 24 hours, so a 2 AM sale on a 4 AM-cutoff store is still
 * yesterday's.
 *
 * - The URL carries `period` (a preset key) and, for a custom pick, `from` and
 *   `to` (YYYY-MM-DD). Old staff links (`period=7d`, `30d`) still open.
 * - A custom range is 1 to 93 days (one call to a platform report function),
 *   ends today at the latest, and a bad one falls back to the page's default
 *   with a sentence saying so, never an empty page.
 * - Stepping moves a month-shaped period by a month and anything else by its
 *   own length, never past today; the result is named again ("Yesterday",
 *   "This month") when it lands on a preset.
 * - Pure: `now` and the cutoff schedule are passed in.
 */
import { MIDNIGHT_SCHEDULE, tradingDayOf, type CutoffSchedule } from '@/lib/business-day/trading-day'
import { resolveReportPeriod } from '@/lib/reports/period'

export const PICKER_PRESETS = ['today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'last_month'] as const
export type PickerPresetKey = (typeof PICKER_PRESETS)[number]
export type PickerPreset = PickerPresetKey | 'custom'

export const PICKER_PRESET_LABELS: Readonly<Record<PickerPreset, string>> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  this_month: 'This month',
  last_month: 'Last month',
  custom: 'Custom',
}

/** One platform report call covers at most this many days (`SQL_REPORT_MAX_DAYS`). */
export const PICKER_MAX_DAYS = 93

/** Links made before the picker (the staff page's period tabs). */
const LEGACY_PRESETS: Readonly<Record<string, PickerPresetKey>> = {
  '7d': 'last_7_days',
  '30d': 'last_30_days',
}

export interface PickerQuery {
  preset: PickerPreset
  /** Custom only: first business day, YYYY-MM-DD. */
  from: string | null
  /** Custom only: last business day, YYYY-MM-DD. */
  to: string | null
}

export interface PickerPeriod {
  preset: PickerPreset
  /** First business day, inclusive. */
  from: string
  /** Last business day, inclusive. */
  to: string
  /** The business day running now. */
  today: string
  /** Half-open [start, end) epoch ms; end = now while the period is running. */
  start: number
  end: number
  isPartial: boolean
  dayCount: number
  /** "Today", "Last 7 days" … or "" for a custom pick (the dates say it). */
  presetLabel: string
  /** "Thu, Dec 17", "Dec 11 – 17", "Nov 28 – Dec 4". */
  rangeLabel: string
}

export interface PickerResolution {
  period: PickerPeriod
  /** Set when the URL asked for dates that cannot be shown. */
  error: string | null
}

type Raw = Record<string, string | string[] | undefined>

const DAY_MS = 86_400_000
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function first(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value
  const trimmed = raw?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** The calendar day of a UTC midnight, as a day key. Pure date arithmetic, no time zone. */
function dayKeyOfUtc(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export function isDayKey(value: string | null | undefined): value is string {
  if (!value || !DAY_KEY.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && dayKeyOfUtc(parsed) === value
}

function toMs(dayKey: string): number {
  return Date.parse(`${dayKey}T00:00:00.000Z`)
}

export function addDays(dayKey: string, days: number): string {
  return dayKeyOfUtc(new Date(toMs(dayKey) + days * DAY_MS))
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY_MS) + 1
}

function firstOfMonth(dayKey: string): string {
  return `${dayKey.slice(0, 7)}-01`
}

/** The 1st of the month `months` away from `dayKey`'s month. */
export function shiftMonth(dayKey: string, months: number): string {
  const year = Number(dayKey.slice(0, 4))
  const month = Number(dayKey.slice(5, 7)) - 1 + months
  return dayKeyOfUtc(new Date(Date.UTC(year, month, 1)))
}

function lastOfMonth(dayKey: string): string {
  return addDays(shiftMonth(dayKey, 1), -1)
}

function monthDay(dayKey: string): string {
  return `${MONTHS[Number(dayKey.slice(5, 7)) - 1]} ${Number(dayKey.slice(8, 10))}`
}

/** "Thu, Dec 17". */
export function weekdayMonthDay(dayKey: string): string {
  return `${WEEKDAYS[new Date(toMs(dayKey)).getUTCDay()]}, ${monthDay(dayKey)}`
}

/** "Thu, Dec 17" for one day, "Dec 11 – 17" within a month, "Nov 28 – Dec 4" across months. */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return weekdayMonthDay(from)
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${monthDay(from)}, ${from.slice(0, 4)} – ${monthDay(to)}, ${to.slice(0, 4)}`
  return from.slice(0, 7) === to.slice(0, 7) ? `${monthDay(from)} – ${Number(to.slice(8, 10))}` : `${monthDay(from)} – ${monthDay(to)}`
}

/** The preset's days, given the business day running now. */
export function presetDays(preset: PickerPresetKey, today: string): { from: string; to: string } {
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) }
    case 'last_7_days':
      return { from: addDays(today, -6), to: today }
    case 'last_30_days':
      return { from: addDays(today, -29), to: today }
    case 'this_month':
      return { from: firstOfMonth(today), to: today }
    case 'last_month':
      return { from: shiftMonth(today, -1), to: addDays(firstOfMonth(today), -1) }
  }
}

/** Reads `period`, `from` and `to` from a page's search params. */
export function parsePickerQuery(raw: Raw, defaultPreset: PickerPresetKey): PickerQuery {
  const asked = first(raw.period)
  const preset: PickerPreset =
    asked === 'custom'
      ? 'custom'
      : ((PICKER_PRESETS as readonly string[]).includes(asked ?? '') ? (asked as PickerPresetKey) : null) ??
        (asked !== null ? LEGACY_PRESETS[asked] : undefined) ??
        defaultPreset
  if (preset !== 'custom') return { preset, from: null, to: null }
  return { preset, from: first(raw.from), to: first(raw.to) ?? first(raw.from) }
}

/** `null` when a custom range can be shown, else one sentence saying why not. */
export function customRangeProblem(from: string | null, to: string | null, today: string, maxDays = PICKER_MAX_DAYS): string | null {
  if (!isDayKey(from) || !isDayKey(to)) return 'Those dates can’t be read.'
  if (from > to) return 'The first day comes after the last day.'
  if (to > today) return 'Those days haven’t happened yet.'
  if (daysBetween(from, to) > maxDays) return `Pick up to ${maxDays} days at a time.`
  return null
}

/** The preset a range of days IS, or 'custom'. Used to name a stepped or picked range. */
export function namePickedDays(from: string, to: string, today: string): PickerPreset {
  for (const preset of ['today', 'yesterday', 'this_month', 'last_month'] as const) {
    const days = presetDays(preset, today)
    if (days.from === from && days.to === to) return preset
  }
  return 'custom'
}

/**
 * The period a query asks for. A custom range that can't be shown falls back to
 * `defaultPreset` and says why; nothing here throws on a hand-edited URL.
 */
export function resolvePickerPeriod(
  query: PickerQuery,
  now: number,
  options: { schedule?: CutoffSchedule; defaultPreset: PickerPresetKey; maxDays?: number },
): PickerResolution {
  const schedule = options.schedule ?? MIDNIGHT_SCHEDULE
  const today = tradingDayOf(new Date(now).toISOString(), schedule)
  let preset = query.preset
  let days: { from: string; to: string }
  let error: string | null = null

  if (preset === 'custom') {
    const problem = customRangeProblem(query.from, query.to, today, options.maxDays ?? PICKER_MAX_DAYS)
    if (problem === null) {
      days = { from: query.from as string, to: query.to as string }
    } else {
      error = `${problem} Showing ${PICKER_PRESET_LABELS[options.defaultPreset].toLowerCase()} instead.`
      preset = options.defaultPreset
      days = presetDays(options.defaultPreset, today)
    }
  } else {
    days = presetDays(preset, today)
  }

  // The instants come from the reports' own resolver, so a staff "Today" and
  // a sales "Today" start at the same cutoff to the millisecond.
  const resolved = resolveReportPeriod({ preset: 'custom', from: days.from, to: days.to }, now, schedule)
  if (!resolved.ok) throw new Error(`Could not resolve ${days.from}..${days.to}: ${resolved.error}`)

  return {
    period: {
      preset,
      from: days.from,
      to: days.to,
      today,
      start: resolved.period.start,
      end: resolved.period.end,
      isPartial: resolved.period.isPartial,
      dayCount: daysBetween(days.from, days.to),
      presetLabel: preset === 'custom' ? '' : PICKER_PRESET_LABELS[preset],
      rangeLabel: rangeLabel(days.from, days.to),
    },
    error,
  }
}

function isWholeMonths(from: string, to: string, today: string): boolean {
  // Today alone on the 1st is one day, not "this month": it steps to yesterday.
  if (from === to && to !== lastOfMonth(to)) return false
  return from === firstOfMonth(from) && (to === lastOfMonth(to) || to === today)
}

/**
 * The period one step earlier (-1) or later (+1). A month moves by a month;
 * anything else by its own length. Never past today; null when there is no
 * later period to show.
 */
export function stepPickerPeriod(period: Pick<PickerPeriod, 'from' | 'to' | 'today'>, direction: -1 | 1): PickerQuery | null {
  const { from, to, today } = period
  if (direction === 1 && to >= today) return null
  let next: { from: string; to: string }
  if (isWholeMonths(from, to, today) && from.slice(0, 7) === to.slice(0, 7)) {
    const start = shiftMonth(from, direction)
    const end = lastOfMonth(start)
    next = { from: start, to: end > today ? today : end }
  } else {
    const length = daysBetween(from, to)
    let start = addDays(from, direction * length)
    let end = addDays(to, direction * length)
    if (end > today) {
      end = today
      start = addDays(today, 1 - length)
    }
    next = { from: start, to: end }
  }
  const preset = namePickedDays(next.from, next.to, today)
  return preset === 'custom' ? { preset, ...next } : { preset, from: null, to: null }
}

/**
 * Writes a query back into search params, keeping the page's other params.
 * The default preset is left out so links stay short.
 */
export function withPickerQuery(base: URLSearchParams, query: PickerQuery, defaultPreset: PickerPresetKey): URLSearchParams {
  const params = new URLSearchParams(base)
  params.delete('period')
  params.delete('from')
  params.delete('to')
  if (query.preset !== defaultPreset) params.set('period', query.preset)
  if (query.preset === 'custom' && query.from && query.to) {
    params.set('from', query.from)
    params.set('to', query.to)
  }
  return params
}

/** The query that reproduces a resolved period (for links that keep the dates). */
export function queryOf(period: Pick<PickerPeriod, 'preset' | 'from' | 'to'>): PickerQuery {
  return period.preset === 'custom' ? { preset: 'custom', from: period.from, to: period.to } : { preset: period.preset, from: null, to: null }
}
