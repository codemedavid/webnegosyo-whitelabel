/**
 * One call per export button: window resolution, filtering, CSV building,
 * coverage, and the share — so each screen's handler is a few lines and the
 * whole sequence stays unit-testable by injecting `share`.
 */

import { resolveDateWindow, type DateRangePreset, type DateWindow } from "../product-analytics-filters";
import {
  buildAnalyticsReportCsv,
  type AnalyticsReportInput,
} from "./analytics-export";
import { buildCustomersCsv, type ExportCustomerInput } from "./customers-export";
import { exportFileName, formatExportDay } from "./dates";

/** A period label reduced to something safe in a file name ("Sep 1 – Sep 14" -> "sep-1-sep-14"). */
function slugForFileName(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report";
}
import {
  buildOrdersCsv,
  filterOrdersForExport,
  groupItemsByOrder,
  resolveExportCoverage,
  type ExportCoverage,
  type ExportOrderInput,
  type ExportOrderItemInput,
} from "./orders-export";
import { buildDailySalesCsv, type SalesOrderInput } from "./sales-export";
import { shareCsv, type ShareCsvInput } from "./share";
import { MIDNIGHT_SCHEDULE, type CutoffSchedule } from "../business-day/trading-day";

type ShareFn = (input: ShareCsvInput) => Promise<string>;

function oldestCreationMs(orders: readonly { _creationTime: number }[]): number | undefined {
  if (orders.length === 0) return undefined;
  return orders.reduce((min, o) => Math.min(min, o._creationTime), Number.POSITIVE_INFINITY);
}

export interface RunOrdersExportInput {
  /** Every order the screen fetched (already branch-scoped), unfiltered. */
  orders: readonly ExportOrderInput[];
  items: readonly ExportOrderItemInput[];
  preset: DateRangePreset;
  /** Exact status to keep; omit for all. */
  status?: string;
  nowMs: number;
  /** The page cap the order fetch was issued with, for honest coverage. */
  fetchLimit: number;
  /** Days the merchant picked on the Orders tab: exported instead of `preset`. */
  window?: DateWindow;
  /** File name for a picked period (named from its business days). */
  fileName?: string;
  /** The store's business-day cutoffs: preset windows, file name and the Business Day column follow them. */
  schedule?: CutoffSchedule;
  share?: ShareFn;
}

export async function runOrdersExport({
  orders,
  items,
  preset,
  status,
  nowMs,
  fetchLimit,
  window: pickedWindow,
  fileName,
  schedule = MIDNIGHT_SCHEDULE,
  share = shareCsv,
}: RunOrdersExportInput): Promise<ExportCoverage> {
  const window = pickedWindow ?? resolveDateWindow(preset, nowMs, undefined, schedule);
  const coverage = resolveExportCoverage({
    fetchedCount: orders.length,
    fetchLimit,
    oldestFetchedMs: oldestCreationMs(orders),
    window,
  });
  const filtered = filterOrdersForExport(orders, { window, status });
  const csv = buildOrdersCsv(filtered, groupItemsByOrder(items), undefined, schedule);
  await share({ fileName: fileName ?? exportFileName("orders", window, undefined, schedule), csv });
  return coverage;
}

export interface RunSalesExportInput {
  orders: readonly (SalesOrderInput & ExportOrderInput)[] | readonly SalesOrderInput[];
  preset: DateRangePreset;
  nowMs: number;
  fetchLimit: number;
  /** The store's business-day cutoffs: the window and every row are business days. */
  schedule?: CutoffSchedule;
  share?: ShareFn;
}

export async function runSalesExport({
  orders,
  preset,
  nowMs,
  fetchLimit,
  schedule = MIDNIGHT_SCHEDULE,
  share = shareCsv,
}: RunSalesExportInput): Promise<ExportCoverage> {
  const window = resolveDateWindow(preset, nowMs, undefined, schedule);
  const coverage = resolveExportCoverage({
    fetchedCount: orders.length,
    fetchLimit,
    oldestFetchedMs: oldestCreationMs(orders),
    window,
  });
  const csv = buildDailySalesCsv(orders, window, undefined, schedule);
  await share({ fileName: exportFileName("sales", window, undefined, schedule), csv });
  return coverage;
}

export interface RunCustomersExportInput {
  customers: readonly ExportCustomerInput[];
  nowMs: number;
  share?: ShareFn;
}

export async function runCustomersExport({
  customers,
  nowMs,
  share = shareCsv,
}: RunCustomersExportInput): Promise<void> {
  const csv = buildCustomersCsv(customers);
  await share({ fileName: `customers_${formatExportDay(nowMs)}.csv`, csv });
}

export interface RunAnalyticsExportInput extends AnalyticsReportInput {
  share?: ShareFn;
}

export async function runAnalyticsExport({
  share = shareCsv,
  ...report
}: RunAnalyticsExportInput): Promise<void> {
  const csv = buildAnalyticsReportCsv(report);
  await share({
    fileName: `analytics_${slugForFileName(report.periodLabel)}_${formatExportDay(report.nowMs)}.csv`,
    csv,
  });
}
