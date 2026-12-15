/**
 * The Collect tab's choices and the payment form's checks. Pure, so the tab
 * and its tests agree on what each chip sends.
 *
 * The web decides who is due (src/lib/billing/collections-filter.ts); this
 * module only shapes the question and reads the answer.
 */

export type CollectPreset = "all" | "today" | "this_week" | "this_month" | "custom";

export const COLLECT_PRESET_OPTIONS: readonly { key: CollectPreset; label: string }[] = [
  { key: "all", label: "Any date" },
  { key: "today", label: "Today" },
  { key: "this_week", label: "This week" },
  { key: "this_month", label: "This month" },
  { key: "custom", label: "Pick dates" },
];

export type OverdueStep = "0" | "1" | "7" | "30";

export const OVERDUE_OPTIONS: readonly { key: OverdueStep; label: string }[] = [
  { key: "0", label: "Any" },
  { key: "1", label: "1+ days late" },
  { key: "7", label: "7+ days late" },
  { key: "30", label: "30+ days late" },
];

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDayKey(value: string): boolean {
  if (!DAY_KEY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export interface CollectQuery {
  preset: CollectPreset;
  overdue: OverdueStep;
  from: string;
  to: string;
}

/** The bridge payload for a query, or a message when the custom dates are not usable yet. */
export function collectionsPayload(
  query: CollectQuery,
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const payload: Record<string, unknown> = {
    preset: query.preset,
    minDaysOverdue: Number(query.overdue),
  };
  if (query.preset === "custom") {
    const from = query.from.trim();
    const to = query.to.trim();
    if (!isDayKey(from) || !isDayKey(to)) {
      return { ok: false, error: "Enter both dates as YYYY-MM-DD." };
    }
    if (from > to) return { ok: false, error: "The start date is after the end date." };
    payload.from = from;
    payload.to = to;
  }
  return { ok: true, payload };
}

/** One client the web says to collect from (a subset of its roster row). */
export interface CollectRow {
  tenantId: string;
  name: string;
  slug: string;
  daysOverdue: number;
  monthlyPricePhp: number;
  dueDayKey: string | null;
  manualBlock: "paused" | "cancelled" | null;
}

export interface CollectionsAnswer {
  todayKey: string;
  window: { fromDayKey: string; toDayKey: string } | null;
  rows: CollectRow[];
  totalPhp: number;
  error?: string | null;
}

/** "Due today", "3 days late", "Due Fri, Dec 18". */
export function dueLabel(row: Pick<CollectRow, "daysOverdue" | "dueDayKey">, todayKey: string): string {
  if (row.daysOverdue > 0) return row.daysOverdue === 1 ? "1 day late" : `${row.daysOverdue} days late`;
  if (!row.dueDayKey) return "No due date";
  if (row.dueDayKey === todayKey) return "Due today";
  const date = new Date(`${row.dueDayKey}T00:00:00.000Z`);
  const text = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return `Due ${text}`;
}

// ---- Record a payment ----

export const PAYMENT_METHODS = ["GCash", "Bank transfer", "Cash", "Maya", "Other"] as const;

export interface PaymentForm {
  amount: string;
  months: string;
  method: string;
  reference: string;
  note: string;
}

export type PaymentCheck =
  | { ok: true; payload: { amountPhp: number; periodMonths: number; method: string; reference?: string; note?: string } }
  | { ok: false; error: string };

/**
 * The mark-paid payload, or what to fix. Same limits the bridge enforces, so
 * the person hears about a typo before a round trip.
 */
export function checkPaymentForm(form: PaymentForm): PaymentCheck {
  const amount = Number(form.amount.replace(/[,\s₱]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "Enter the amount received." };
  if (amount > 1_000_000) return { ok: false, error: "That amount looks too large." };
  const months = Number(form.months);
  if (!Number.isInteger(months) || months < 1 || months > 24) {
    return { ok: false, error: "Months covered must be a whole number from 1 to 24." };
  }
  const method = form.method.trim();
  if (!method) return { ok: false, error: "Pick how they paid." };
  const reference = form.reference.trim();
  const note = form.note.trim();
  if (reference.length > 120) return { ok: false, error: "The reference is too long." };
  if (note.length > 1000) return { ok: false, error: "The note is too long." };
  return {
    ok: true,
    payload: {
      amountPhp: Math.round(amount * 100) / 100,
      periodMonths: months,
      method: method.slice(0, 60),
      ...(reference ? { reference } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/** Receipt photo types the web accepts. */
export const RECEIPT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export function receiptMimeOf(mimeType: string | null | undefined): (typeof RECEIPT_MIME_TYPES)[number] | null {
  const normalized = (mimeType ?? "").toLowerCase();
  if (normalized === "image/jpg") return "image/jpeg";
  return (RECEIPT_MIME_TYPES as readonly string[]).includes(normalized)
    ? (normalized as (typeof RECEIPT_MIME_TYPES)[number])
    : null;
}

// ---- Change history ----

const ACTION_LABELS: Record<string, string> = {
  "subscription.pause": "Paused",
  "subscription.resume": "Resumed",
  "subscription.price": "Price changed",
  "subscription.billing_anchor": "Due day changed",
  "subscription.mark_paid": "Payment recorded",
  "tenant.limits": "Allowances changed",
  "tenant.active": "Store switched on or off",
  "tenant.create": "Store created",
  "onboarding.setup_link": "Set-up link made",
};

export function changeLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}
