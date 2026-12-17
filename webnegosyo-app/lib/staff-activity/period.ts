/**
 * The window a staff screen's period chips mean.
 *
 * "Today" is today's BUSINESS day (the store's cutoff schedule; Manila
 * midnight without one), not the last 24 hours: a rolling window shows
 * yesterday's dinner rush under "Today" in the morning and hides this
 * morning's sales by evening. With a 3 AM cutoff, a 1:30 AM sale is still the
 * night before's. "7 days" is today plus the six business days before.
 */

import { MIDNIGHT_SCHEDULE, tradingDayOf, tradingDayWindow, type CutoffSchedule } from "../business-day/trading-day";
import type { ActivityWindow } from "./activity";

const DAY_MS = 24 * 60 * 60 * 1000;

export function staffPeriodWindow(
  days: number,
  nowMs: number,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE,
): ActivityWindow {
  const todayKey = tradingDayOf(new Date(nowMs).toISOString(), schedule);
  const spanDays = Math.max(1, Math.floor(days));
  // Stepped by day key, not by 24 h: the day a cutoff changes is longer or shorter.
  const firstKey = new Date(Date.parse(`${todayKey}T00:00:00.000Z`) - (spanDays - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return { startMs: Date.parse(tradingDayWindow(firstKey, schedule).startIso), endMs: nowMs };
}
