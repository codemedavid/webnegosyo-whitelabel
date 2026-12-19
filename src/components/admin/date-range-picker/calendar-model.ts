/**
 * The date picker's calendar, without React: the weeks of a month and what a
 * tap on a day does to the selection. Pure, so the rules are tested directly.
 */
import { daysBetween } from '@/lib/date-picker/picker-period'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

export interface DaySelection {
  /** First day picked; null before the first tap. */
  from: string | null
  /** Last day picked; null = one day (or waiting for the second tap). */
  to: string | null
  /** Which end the next tap sets. */
  editing: 'from' | 'to'
}

/** "December 2026" for a YYYY-MM-01 key. */
export function monthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
}

/** The month's days as weeks starting Sunday; null pads the first and last week. */
export function calendarWeeks(month: string): Array<Array<string | null>> {
  const year = Number(month.slice(0, 4))
  const monthIndex = Number(month.slice(5, 7)) - 1
  const lead = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay()
  const dayCount = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  const cells: Array<string | null> = Array.from({ length: lead }, () => null)
  for (let day = 1; day <= dayCount; day += 1) {
    cells.push(`${month.slice(0, 7)}-${String(day).padStart(2, '0')}`)
  }
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks: Array<Array<string | null>> = []
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7))
  return weeks
}

/** Days from the earlier of two days to the later, both counted. */
export function spanDays(a: string, b: string): number {
  return a <= b ? daysBetween(a, b) : daysBetween(b, a)
}

/**
 * A tap: the first sets the start and waits for the end; the second sets the
 * end (an earlier day swaps the two), then the next tap starts again.
 */
export function pickDay(selection: DaySelection, day: string): DaySelection {
  if (selection.editing === 'from' || selection.from === null) return { from: day, to: null, editing: 'to' }
  if (day === selection.from) return { from: day, to: null, editing: 'from' }
  return day < selection.from
    ? { from: day, to: selection.from, editing: 'from' }
    : { from: selection.from, to: day, editing: 'from' }
}
