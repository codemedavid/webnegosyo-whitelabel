/**
 * Date rendering for exports, in the merchant's local day.
 *
 * Uses the same fixed Manila offset as the analytics screens
 * (`lib/product-daily-analytics.ts`) so an exported day always matches the day
 * the merchant sees in the app — never the UTC day, which flips at 8am.
 *
 * Where a function NAMES A DAY (the day a sale counts toward) it takes the
 * store's business-day `schedule`, as the screens do: with a 3 AM cutoff a
 * 1 AM sale is the night before's. Wall-clock timestamps
 * (`formatExportDateTime`) stay the calendar date and time the order was rung.
 */

import { DEFAULT_TZ_OFFSET_MS } from "../product-daily-analytics";
import { MIDNIGHT_SCHEDULE, tradingDayOf, type CutoffSchedule } from "../business-day/trading-day";
import type { DateWindow } from "../product-analytics-filters";

const DAY_MS = 24 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * "YYYY-MM-DD": the business day `ms` counts toward under a non-empty
 * `schedule` (Manila-based; `offsetMs` is then ignored), else the local
 * calendar day at `offsetMs`.
 */
export function formatExportDay(
  ms: number,
  offsetMs: number = DEFAULT_TZ_OFFSET_MS,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE
): string {
  if (schedule.length > 0) return tradingDayOf(new Date(ms).toISOString(), schedule);
  const local = new Date(ms + offsetMs);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
}

/** "YYYY-MM-DD HH:mm" in the merchant's local time (wall clock, never the business day). */
export function formatExportDateTime(
  ms: number,
  offsetMs: number = DEFAULT_TZ_OFFSET_MS
): string {
  const local = new Date(ms + offsetMs);
  return `${formatExportDay(ms, offsetMs)} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/**
 * "orders_2026-08-12_2026-08-18.csv" — the inclusive day range of a half-open
 * window. A single-day window collapses to one date so "today's sales" does
 * not read as a range. With a `schedule` the days are business days, so a
 * window ending at a 3 AM cutoff does not name the calendar day it spills into.
 */
export function exportFileName(
  prefix: string,
  window: DateWindow,
  offsetMs: number = DEFAULT_TZ_OFFSET_MS,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE
): string {
  const firstDay = formatExportDay(window.startMs, offsetMs, schedule);
  const lastDay = formatExportDay(window.endMs - 1, offsetMs, schedule);
  const range = firstDay === lastDay ? firstDay : `${firstDay}_${lastDay}`;
  return `${prefix}_${range}.csv`;
}

export { DAY_MS };
