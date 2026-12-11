// The store's own subscription, read straight from platform Supabase (every
// store's bill lives there, whatever its order backend). RLS gives an account
// only its own store's row; receipts only to the owner / store-wide admins.
//
// Read-only on purpose: the app shows the bill and never offers a way to pay
// in the app (App Store 3.1.1 / 3.1.3, owner 2026-11-15). Paying and receipts
// happen on the web page or on Messenger with the team.
//
// NEVER import this from app/_layout.tsx, (auth)/login.tsx or
// lib/session-resolve.ts: the app does not gate on billing
// (lib/session-no-billing-gate.test.ts).

import { useCallback } from "react";
import { supabase } from "../supabase";
import { useAuthStore } from "../../stores/auth-store";
import { resourceKey } from "../backends/query-keys";
import { useResource } from "../query/use-resource";
import { resolveCurrentBill, type BillSubscription, type CurrentBill } from "./current-bill";
import { canSeeSubscription } from "./subscription-links";

export { SUBSCRIPTION_ROUTE, canSeeSubscription, subscriptionRouteFromPushData } from "./subscription-links";

export const SUBSCRIPTION_RESOURCE = "subscription";
const STALE_MS = 5 * 60_000;

export interface SubscriptionPayment {
  amountPhp: number;
  periodStart: string;
  periodEnd: string;
  paidAt: string;
}

export interface StoreSubscription {
  bill: CurrentBill;
  payments: SubscriptionPayment[];
  pendingReceipts: number;
}

/** Manila calendar day, the same boundary the web uses. */
export function manilaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

export async function loadStoreSubscription(tenantId: string, now: Date = new Date()): Promise<StoreSubscription> {
  const [subscriptionRead, paymentsRead, pendingRead] = await Promise.all([
    supabase
      .from("tenant_subscriptions")
      .select("status, paid_through, grace_days, plan_code, monthly_price_php, billing_months, cycle_price_php")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    supabase
      .from("subscription_payments")
      .select("amount_php, period_start, period_end, paid_at")
      .eq("tenant_id", tenantId)
      .order("paid_at", { ascending: false })
      .limit(24),
    supabase
      .from("subscription_payment_submissions")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("status", "pending"),
  ]);
  if (subscriptionRead.error) throw new Error(subscriptionRead.error.message);
  if (paymentsRead.error) throw new Error(paymentsRead.error.message);

  const pendingReceipts = pendingRead.error ? 0 : pendingRead.count ?? 0;
  return {
    bill: resolveCurrentBill((subscriptionRead.data ?? null) as BillSubscription | null, manilaToday(now), {
      receiptUnderReview: pendingReceipts > 0,
    }),
    payments: ((paymentsRead.data ?? []) as { amount_php: number | string; period_start: string; period_end: string; paid_at: string }[]).map((row) => ({
      amountPhp: Number(row.amount_php),
      periodStart: row.period_start,
      periodEnd: row.period_end,
      paidAt: row.paid_at,
    })),
    pendingReceipts,
  };
}

export function useStoreSubscription() {
  const tenantId = useAuthStore((s) => s.tenantId);
  const visible = useAuthStore((s) =>
    canSeeSubscription({
      isDemo: s.isDemo,
      isOwner: s.isOwner,
      role: s.role,
      outletId: s.outletId,
      impersonatedTenantId: s.impersonatedTenantId,
    })
  );
  const fetcher = useCallback(() => loadStoreSubscription(tenantId ?? ""), [tenantId]);
  const result = useResource(visible && tenantId ? resourceKey(SUBSCRIPTION_RESOURCE, tenantId) : null, fetcher, {
    staleTime: STALE_MS,
  });
  return { visible, ...result };
}
