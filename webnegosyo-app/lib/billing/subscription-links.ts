// Pure: where the subscription lives and who sees it. No imports, so the push
// router and Manage can use it without pulling in Supabase.

export const SUBSCRIPTION_ROUTE = "/(main)/subscription" as const;

/** Owner or store-wide account: the people who pay the store's bill. */
export function canSeeSubscription(session: {
  isDemo: boolean;
  isOwner: boolean;
  role: string | null;
  outletId: string | null;
  impersonatedTenantId: string | null;
}): boolean {
  if (session.isDemo || session.impersonatedTenantId) return false;
  if (session.role !== "admin") return false;
  return session.isOwner || session.outletId === null;
}

/** A subscription push (`{type:'subscription'}` from the web reminder cron). */
export function subscriptionRouteFromPushData(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  return (data as { type?: unknown }).type === "subscription" ? SUBSCRIPTION_ROUTE : null;
}
