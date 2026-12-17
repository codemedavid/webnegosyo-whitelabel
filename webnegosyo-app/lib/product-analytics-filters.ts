// Filter vocabulary for the Products screen's daily view.
//
// The option catalogues and the date maths live here rather than beside the JSX
// so the screen stays presentational and every window boundary is unit-tested.
// Windows are half-open [startMs, endMs) and always land on the merchant's
// LOCAL day boundary — bucketing on UTC would shift a PH merchant's day by 8h
// and drop the first hours of trading onto the previous date. With a
// business-day `schedule` the boundary is the store's cutoff (day D runs from
// D + cutoff to D+1 + cutoff); without one it is local midnight, as before.

import {
  MIDNIGHT_SCHEDULE,
  tradingDayOf,
  tradingDayWindow,
  type CutoffSchedule,
} from "./business-day/trading-day";
import { nextBusinessDayKey } from "./daily-report/business-day";
import {
  DEFAULT_TZ_OFFSET_MS,
  productDateKey,
  type ProductMetric,
} from "./product-daily-analytics";
import { ORDER_SOURCE_LABELS } from "./order-channels";

const DAY_MS = 24 * 60 * 60 * 1000;

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export type DateRangePreset = "today" | "7d" | "30d" | "90d";

export interface DateWindow {
  startMs: number;
  endMs: number;
}

interface Option<T> {
  label: string;
  value: T;
}

/** How many local days each preset covers, counting today. */
const PRESET_DAYS: Record<DateRangePreset, number> = {
  today: 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export const DATE_RANGE_PRESETS: readonly Option<DateRangePreset>[] = [
  { label: "Today", value: "today" },
  { label: "7 Days", value: "7d" },
  { label: "30 Days", value: "30d" },
  { label: "90 Days", value: "90d" },
];

/** `undefined` means "show every product", not "show none". */
export const TOP_N_OPTIONS: readonly Option<number | undefined>[] = [
  { label: "Top 10", value: 10 },
  { label: "Top 25", value: 25 },
  { label: "All", value: undefined },
];

export const METRIC_OPTIONS: readonly Option<ProductMetric>[] = [
  { label: "Sales", value: "sales" },
  { label: "Units", value: "units" },
  { label: "Orders", value: "orders" },
];

// The four channels a merchant can filter by, named from the one map the
// analytics screen also reads so a channel never has two names in one app.
export const SOURCE_OPTIONS: readonly Option<string>[] = (
  ["web", "mobile", "pos", "qr_handoff"] as const
).map((value) => ({ label: ORDER_SOURCE_LABELS[value], value }));

/** Epoch ms of 00:00 local time for the local day containing `atMs`. */
function localDayStartMs(atMs: number, offsetMs: number): number {
  return Math.floor((atMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
}

/** Day key `days` days from `dayKey` (negative = back). */
function shiftDayKey(dayKey: string, days: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function businessDayStartMs(dayKey: string, schedule: CutoffSchedule): number {
  return Date.parse(tradingDayWindow(dayKey, schedule).startIso);
}

/**
 * The half-open window a preset covers, ending at the end of the local today so
 * sales rung up an hour ago are included. With a `schedule`, "today" is the
 * current business day and every bound is a cutoff.
 */
export function resolveDateWindow(
  preset: DateRangePreset,
  nowMs: number,
  offsetMs: number = DEFAULT_TZ_OFFSET_MS,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE
): DateWindow {
  const days = PRESET_DAYS[preset] ?? 1;
  if (schedule.length > 0) {
    const todayKey = tradingDayOf(new Date(nowMs).toISOString(), schedule);
    return {
      startMs: businessDayStartMs(shiftDayKey(todayKey, -(days - 1)), schedule),
      endMs: businessDayStartMs(nextBusinessDayKey(todayKey), schedule),
    };
  }
  const todayStart = localDayStartMs(nowMs, offsetMs);
  return {
    startMs: todayStart - (days - 1) * DAY_MS,
    endMs: todayStart + DAY_MS,
  };
}

/** The half-open window covering one picked day ("YYYY-MM-DD"). */
export function resolveSingleDayWindow(
  dateKey: string,
  offsetMs: number = DEFAULT_TZ_OFFSET_MS,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE
): DateWindow {
  if (schedule.length > 0) {
    const { startIso, endIso } = tradingDayWindow(dateKey, schedule);
    return { startMs: Date.parse(startIso), endMs: Date.parse(endIso) };
  }
  const startMs = Date.parse(`${dateKey}T00:00:00.000Z`) - offsetMs;
  return { startMs, endMs: startMs + DAY_MS };
}

interface DatedOrder {
  id: string;
  createdAtMs: number;
  status: string;
}

/**
 * The distinct local days that actually have (non-cancelled) orders, newest
 * first — the day picker offers only these so it never lands on an empty day.
 */
export function listAvailableDays(
  orders: readonly DatedOrder[],
  offsetMs: number = DEFAULT_TZ_OFFSET_MS,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE
): string[] {
  const days = new Set<string>();
  for (const order of orders) {
    if (order.status === "cancelled") continue;
    days.add(productDateKey(order.createdAtMs, offsetMs, schedule));
  }
  return [...days].sort((a, b) => b.localeCompare(a));
}

/** "Today" / "Yesterday" / "Jul 4" — relative to the merchant's local today. */
export function formatDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return "Today";

  const parsed = Date.parse(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(parsed)) return dateKey;

  const todayParsed = Date.parse(`${todayKey}T00:00:00.000Z`);
  if (!Number.isNaN(todayParsed) && todayParsed - parsed === DAY_MS) {
    return "Yesterday";
  }

  const date = new Date(parsed);
  return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}`;
}
