import { useCallback, useEffect } from "react";
import { AppState } from "react-native";
import { supabase } from "./supabase";
import { useAuthStore } from "../stores/auth-store";
import {
  SUBSCRIPTION_SELECT,
  type TenantSubscriptionRow,
} from "./subscription";
import { saveSessionSnapshot } from "./offline/session-snapshot";
import type { SessionAuthPatch } from "./session-resolve";

const REFRESH_INTERVAL_MS = 60_000;

/**
 * Keeps the signed-in merchant's `tenantIsActive` and `subscription` fresh
 * while the app is open — on mount, on returning to foreground, and every 60s.
 *
 * Without this, a merchant already sitting on the POS screen when superadmin
 * deactivates their store or pauses their subscription would keep ringing up
 * sales until they restarted the app.
 */
export function useAccountAccessGuard(): { refreshAccess: () => Promise<void> } {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const isDemo = useAuthStore((s) => s.isDemo);
  const tenantId = useAuthStore((s) => s.tenantId);

  const refreshAccess = useCallback(async () => {
    const state = useAuthStore.getState();
    if (
      !state.isAuthenticated ||
      state.isSuperadmin ||
      state.isDemo ||
      !state.tenantId
    ) {
      return;
    }

    try {
      const [{ data: tenantRow, error: tenantError }, { data: subRow, error: subError }] =
        await Promise.all([
          supabase
            .from("tenants")
            .select("is_active")
            .eq("id", state.tenantId)
            .maybeSingle(),
          supabase
            .from("tenant_subscriptions")
            .select(SUBSCRIPTION_SELECT)
            .eq("tenant_id", state.tenantId)
            .maybeSingle(),
        ]);

      const patch: Partial<{
        tenantIsActive: boolean;
        subscription: TenantSubscriptionRow | null;
      }> = {};

      if (!tenantError && tenantRow) {
        patch.tenantIsActive =
          (tenantRow as { is_active?: boolean | null }).is_active !== false;
      }
      if (!subError) {
        patch.subscription = (subRow as TenantSubscriptionRow | null) ?? null;
      }

      if (Object.keys(patch).length > 0) {
        useAuthStore.getState().setAuth(patch);
        const next = useAuthStore.getState();
        if (next.userId && next.tenantId && !next.isSuperadmin) {
          const snapshot: SessionAuthPatch = {
            userId: next.userId,
            tenantId: next.tenantId,
            tenantSlug: next.tenantSlug,
            tenantName: next.tenantName,
            convexUrl: next.convexUrl,
            convexSchemaVersion: next.convexSchemaVersion,
            orderBackend: next.orderBackend,
            receiptLayout: next.receiptLayout,
            receiptLogoUrl: next.receiptLogoUrl,
            customerHubEnabled: next.customerHubEnabled,
            loyaltyEnabled: next.loyaltyEnabled,
            assistantEnabled: next.assistantEnabled,
            tenantIsActive: next.tenantIsActive,
            subscription: next.subscription,
            isLoading: false,
            isAuthenticated: true,
            isSuperadmin: false,
            isOwner: next.isOwner,
            permissions: next.permissions,
            role: next.role,
            outletId: next.outletId,
            outletName: next.outletName,
            defaultTab: next.defaultTab,
          };
          void saveSessionSnapshot(snapshot);
        }
      }
    } catch {
      // Offline or transient network failure: keep the last known state.
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || isSuperadmin || isDemo || !tenantId) return;

    void refreshAccess();

    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshAccess();
      }
    });

    const timer = setInterval(() => {
      void refreshAccess();
    }, REFRESH_INTERVAL_MS);

    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [isAuthenticated, isSuperadmin, isDemo, tenantId, refreshAccess]);

  return { refreshAccess };
}
