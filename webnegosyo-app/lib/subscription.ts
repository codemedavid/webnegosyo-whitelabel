/**
 * Subscription access verdict and formatting for the SmartMenu merchant app.
 *
 * Mirrors `src/lib/billing/subscription-status.ts` so the web admin, backend
 * APIs, and the SmartMenu POS app always agree on whether a store is active,
 * expiring soon, in grace, or blocked.
 */

/** New-client monthly price; keep in step with `src/lib/billing/plan.ts`. Existing rows keep their own price. */
export const DEFAULT_MONTHLY_PRICE_PHP = 999;
export const DEFAULT_GRACE_DAYS = 3;
export const DUE_SOON_WINDOW_DAYS = 7;

export const SUBSCRIPTION_SELECT =
  "tenant_id, status, monthly_price_php, paid_through, grace_days, billing_anchor_date";

export interface TenantSubscriptionRow {
  tenant_id?: string | null;
  status?: string | null;
  monthly_price_php?: number | null;
  paid_through?: string | null;
  grace_days?: number | null;
  billing_anchor_date?: string | null;
}

export type SubscriptionState = "active" | "grace" | "paused";

export interface SubscriptionAccess {
  state: SubscriptionState;
  isBlocked: boolean;
  daysOverdue: number;
  daysUntilDue: number | null;
  isDueSoon: boolean;
  isUnbilled: boolean;
  manualBlock: "paused" | "cancelled" | null;
  paidThroughDayKey: string | null;
  blockedFromDayKey: string | null;
  monthlyPricePhp: number;
  billingAnchorDate: string | null;
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TERMINAL_STATUSES = new Set(["cancelled", "paused"]);

export function resolveManualBlock(
  status: string | null | undefined
): "paused" | "cancelled" | null {
  const normalized = (status ?? "").toLowerCase();
  if (!TERMINAL_STATUSES.has(normalized)) return null;
  return normalized === "cancelled" ? "cancelled" : "paused";
}

function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_KEY_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Manila (`UTC+8`) `YYYY-MM-DD` calendar day key for an ISO timestamp. */
export function toManilaDayKey(nowIso: string): string {
  const ms = Date.parse(nowIso);
  if (Number.isNaN(ms)) throw new Error("Invalid timestamp");
  return new Date(ms + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

function resolveGraceDays(graceDays: number | null | undefined): number {
  if (graceDays === null || graceDays === undefined) return DEFAULT_GRACE_DAYS;
  if (!Number.isFinite(graceDays)) return DEFAULT_GRACE_DAYS;
  return Math.max(0, Math.floor(graceDays));
}

function resolveMonthlyPrice(price: number | null | undefined): number {
  if (typeof price === "number" && Number.isFinite(price) && price >= 0) {
    return price;
  }
  return DEFAULT_MONTHLY_PRICE_PHP;
}

function daysBetween(fromDayKey: string, toDayKey: string): number {
  const from = Date.parse(`${fromDayKey}T00:00:00.000Z`);
  const to = Date.parse(`${toDayKey}T00:00:00.000Z`);
  return Math.round((to - from) / MILLISECONDS_PER_DAY);
}

export function addDays(dayKey: string, days: number): string {
  const shifted = Date.parse(`${dayKey}T00:00:00.000Z`) + days * MILLISECONDS_PER_DAY;
  return new Date(shifted).toISOString().slice(0, 10);
}

export function resolveSubscriptionAccess(
  subscription: TenantSubscriptionRow | null | undefined,
  nowIso: string
): SubscriptionAccess {
  const monthlyPricePhp = resolveMonthlyPrice(subscription?.monthly_price_php);
  const billingAnchorDate = isDayKey(subscription?.billing_anchor_date)
    ? subscription.billing_anchor_date
    : null;

  if (!subscription) {
    return {
      state: "active",
      isBlocked: false,
      daysOverdue: 0,
      daysUntilDue: null,
      isDueSoon: false,
      isUnbilled: true,
      manualBlock: null,
      paidThroughDayKey: null,
      blockedFromDayKey: null,
      monthlyPricePhp,
      billingAnchorDate: null,
    };
  }

  const paidThroughDayKey = isDayKey(subscription.paid_through)
    ? subscription.paid_through
    : null;
  const manualBlock = resolveManualBlock(subscription.status);

  if (manualBlock !== null) {
    return {
      state: "paused",
      isBlocked: true,
      daysOverdue: 0,
      daysUntilDue: null,
      isDueSoon: false,
      isUnbilled: false,
      manualBlock,
      paidThroughDayKey,
      blockedFromDayKey: null,
      monthlyPricePhp,
      billingAnchorDate,
    };
  }

  if (!paidThroughDayKey) {
    return {
      state: "active",
      isBlocked: false,
      daysOverdue: 0,
      daysUntilDue: null,
      isDueSoon: false,
      isUnbilled: true,
      manualBlock: null,
      paidThroughDayKey: null,
      blockedFromDayKey: null,
      monthlyPricePhp,
      billingAnchorDate,
    };
  }

  let today: string;
  try {
    today = toManilaDayKey(nowIso);
  } catch {
    return {
      state: "active",
      isBlocked: false,
      daysOverdue: 0,
      daysUntilDue: null,
      isDueSoon: false,
      isUnbilled: false,
      manualBlock: null,
      paidThroughDayKey,
      blockedFromDayKey: null,
      monthlyPricePhp,
      billingAnchorDate,
    };
  }

  const graceDays = resolveGraceDays(subscription.grace_days);
  const blockedFromDayKey = addDays(paidThroughDayKey, graceDays + 1);

  if (today <= paidThroughDayKey) {
    const daysUntilDue = daysBetween(today, paidThroughDayKey);
    return {
      state: "active",
      isBlocked: false,
      daysOverdue: 0,
      daysUntilDue,
      isDueSoon: daysUntilDue <= DUE_SOON_WINDOW_DAYS,
      isUnbilled: false,
      manualBlock: null,
      paidThroughDayKey,
      blockedFromDayKey,
      monthlyPricePhp,
      billingAnchorDate,
    };
  }

  const daysOverdue = daysBetween(paidThroughDayKey, today);

  if (daysOverdue <= graceDays) {
    return {
      state: "grace",
      isBlocked: false,
      daysOverdue,
      daysUntilDue: null,
      isDueSoon: false,
      isUnbilled: false,
      manualBlock: null,
      paidThroughDayKey,
      blockedFromDayKey,
      monthlyPricePhp,
      billingAnchorDate,
    };
  }

  return {
    state: "paused",
    isBlocked: true,
    daysOverdue,
    daysUntilDue: null,
    isDueSoon: false,
    isUnbilled: false,
    manualBlock: null,
    paidThroughDayKey,
    blockedFromDayKey,
    monthlyPricePhp,
    billingAnchorDate,
  };
}

export type MerchantBlockReason = "inactive" | "paused" | null;

/**
 * Decides whether a signed-in merchant session must be blocked from using
 * the SmartMenu app & POS.
 *
 * Superadmins (even while impersonating) and demo sessions are never blocked.
 */
export function resolveMerchantBlockReason(
  params: {
    isSuperadmin: boolean;
    isDemo: boolean;
    tenantIsActive: boolean;
    subscription: TenantSubscriptionRow | null | undefined;
  },
  nowIso: string
): MerchantBlockReason {
  if (params.isSuperadmin || params.isDemo) return null;
  if (params.tenantIsActive === false) return "inactive";
  const access = resolveSubscriptionAccess(params.subscription, nowIso);
  if (access.isBlocked) return "paused";
  return null;
}

export function formatPeso(amount: number): string {
  return `₱${amount.toLocaleString("en-PH")}`;
}

export function formatSubscriptionDay(dayKey: string | null): string {
  if (!dayKey) return "—";
  const parsed = new Date(`${dayKey}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return dayKey;
  return parsed.toLocaleDateString("en-PH", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export interface SubscriptionExpiryNotice {
  title: string;
  body: string;
  tone: "danger" | "warning";
}

/**
 * Copy for both the in-app banner and the daily local reminder notification
 * when a merchant's subscription is about to end or in its grace period.
 */
export function buildSubscriptionExpiryNotice(
  access: SubscriptionAccess
): SubscriptionExpiryNotice | null {
  const price = formatPeso(access.monthlyPricePhp);

  if (access.state === "grace") {
    const overdueText = `${access.daysOverdue} ${access.daysOverdue === 1 ? "day" : "days"} overdue`;
    const cutoffText = access.blockedFromDayKey
      ? ` POS access pauses on ${formatSubscriptionDay(access.blockedFromDayKey)}.`
      : " Settle your payment to keep POS access active.";
    return {
      title: `Subscription overdue (${overdueText})`,
      body: `Your monthly fee of ${price} is past due.${cutoffText}`,
      tone: "danger",
    };
  }

  if (access.state === "active" && access.isDueSoon && access.daysUntilDue !== null) {
    const paidThrough = formatSubscriptionDay(access.paidThroughDayKey);
    if (access.daysUntilDue === 0) {
      return {
        title: "Subscription ends today",
        body: `Your ${price}/month plan ends today (${paidThrough}). Renew now to avoid interruption.`,
        tone: "warning",
      };
    }
    const dayWord = access.daysUntilDue === 1 ? "day" : "days";
    return {
      title: `Subscription ends in ${access.daysUntilDue} ${dayWord}`,
      body: `Your ${price}/month plan is paid through ${paidThrough}. Renew soon to keep POS active.`,
      tone: "warning",
    };
  }

  return null;
}

/**
 * Decides whether a local subscription-expiry notification should fire today.
 */
export function shouldFireSubscriptionReminder(
  lastNotifiedDayKey: string | null,
  todayDayKey: string
): boolean {
  return lastNotifiedDayKey !== todayDayKey;
}
