/**
 * The Activity tab: every store's orders over a time frame, as the web's
 * /superadmin/activity page computes them. Pure helpers for the screen.
 */

export type ActivityRange = "today" | "7d" | "30d" | "90d";

export const ACTIVITY_RANGE_OPTIONS: readonly { key: ActivityRange; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
];

export type ActivitySort = "busiest" | "quiet" | "revenue";

export const ACTIVITY_SORT_OPTIONS: readonly { key: ActivitySort; label: string }[] = [
  { key: "busiest", label: "Most orders" },
  { key: "revenue", label: "Most sales" },
  { key: "quiet", label: "No orders" },
];

export interface ActivityRow {
  tenantId: string;
  name: string;
  slug: string;
  isActive: boolean;
  source: "ok" | "unreachable";
  orders: number;
  cancelled: number;
  revenue: number;
  avgOrderValue: number;
  lastOrderAt: string | null;
  isTruncated: boolean;
  error?: string;
}

export interface ActivityAnswer {
  window: { fromDayKey: string; toDayKey: string; dayCount: number };
  rows: ActivityRow[];
  summary: {
    totalStores: number;
    activeStores: number;
    totalOrders: number;
    totalRevenue: number;
    cancelled: number;
    unreachableStores: number;
  };
  generatedAt: string;
  platformError: string | null;
}

/**
 * Rows for a sort. "No orders" lists switched-on stores that took nothing in
 * the window (the ones worth a call), longest silent first. Stores whose
 * numbers could not be read are never counted as quiet.
 */
export function sortActivity(rows: readonly ActivityRow[], sort: ActivitySort): ActivityRow[] {
  if (sort === "quiet") {
    return rows
      .filter((row) => row.isActive && row.source === "ok" && row.orders === 0)
      .sort((a, b) => (a.lastOrderAt ?? "").localeCompare(b.lastOrderAt ?? "") || a.name.localeCompare(b.name));
  }
  const key = sort === "revenue" ? "revenue" : "orders";
  return [...rows].sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
}

/** "Last order today", "Last order 12 days ago", "Never had an order". */
export function lastOrderLabel(lastOrderAt: string | null, nowMs: number): string {
  if (!lastOrderAt) return "Never had an order";
  const at = Date.parse(lastOrderAt);
  if (Number.isNaN(at)) return "Last order unknown";
  const days = Math.floor((nowMs - at) / 86_400_000);
  if (days <= 0) return "Last order today";
  if (days === 1) return "Last order yesterday";
  return `Last order ${days} days ago`;
}
