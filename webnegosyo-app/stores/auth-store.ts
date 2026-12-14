import { create } from "zustand";
import type { OrderBackend } from "../lib/order-backend";
import type { TenantSubscriptionRow } from "../lib/subscription";

interface AuthState {
  userId: string | null;
  tenantId: string | null;
  tenantSlug: string | null;
  tenantName: string | null;
  convexUrl: string | null;
  /** The tenant's deployed Convex bundle, or null when unknown. */
  convexSchemaVersion: number | null;
  /**
   * Which database serves this tenant's orders. `lib/hooks.ts` dispatches on it
   * to pick the Convex client or the platform-Supabase adapter.
   */
  orderBackend: OrderBackend | null;
  /** Pilot switch for the Customer Hub. Unknown reads as OFF, never as on. */
  customerHubEnabled: boolean;
  /** Loyalty earning is on for this store. Unknown reads as OFF. */
  loyaltyEnabled: boolean;
  /** The Owl assistant is on for this store. Unknown reads as OFF. */
  assistantEnabled: boolean;
  /** Whether the tenant account is active (`tenants.is_active !== false`). */
  tenantIsActive: boolean;
  /** Current store's `tenant_subscriptions` row, or null when unbilled/superadmin. */
  subscription: TenantSubscriptionRow | null;
  /**
   * The tenant's saved receipt layout (preset name or custom block stack),
   * passed through unvalidated; `lib/receipt-print.ts` shape-checks at print.
   */
  receiptLayout: unknown;
  /** Store logo URL for receipt printing; null when the tenant has none. */
  receiptLogoUrl: string | null;
  isLoading: boolean;
  /**
   * Set when the cold-start session lookup could not reach the server. The
   * stored session is kept; app/index.tsx offers a retry. Null otherwise —
   * a genuine "no account" never sets this (see lib/session-bootstrap.ts).
   */
  bootstrapError: string | null;
  /** Bumped by "Try again" so `useAuthInit` runs the lookup once more. */
  bootstrapAttempt: number;
  isAuthenticated: boolean;
  /**
   * True when the user entered via "Explore Demo" on the login screen instead
   * of signing in. Demo sessions are read-only: screens block mutations so a
   * guest (e.g. an App Store reviewer) can browse a fully-populated store
   * without an account and without altering real merchant data.
   */
  isDemo: boolean;
  /**
   * Platform superadmin. Their app_users row carries no tenant_id, so they sign
   * in without a tenant attached and land on the (superadmin) surface. Stays
   * true while impersonating a tenant — see lib/impersonation.ts.
   */
  isSuperadmin: boolean
  /** Tenant a superadmin is currently viewing; null on the platform surface. */
  impersonatedTenantId: string | null;
  /** Tenant owner — full access. Staff accounts are false. */
  isOwner: boolean;
  /** Per-feature permission keys; null = full access (owner/legacy admins). */
  permissions: string[] | null;
  role: string | null;
  /**
   * Branch this session is confined to; null = the whole store. Order screens
   * filter on it and the register stamps it onto a counter sale.
   */
  outletId: string | null;
  /** The branch's name at sign-in, snapshotted onto counter sales. */
  outletName: string | null;
  /**
   * Screen this account opens on, or null for the app's own choice. Read once
   * per session by lib/use-branch-landing.ts.
   */
  defaultTab: string | null;
  setAuth: (data: Partial<AuthState>) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  userId: null,
  tenantId: null,
  tenantSlug: null,
  tenantName: null,
  convexUrl: null,
  convexSchemaVersion: null,
  orderBackend: null,
  customerHubEnabled: false,
  loyaltyEnabled: false,
  assistantEnabled: false,
  tenantIsActive: true,
  subscription: null,
  receiptLayout: null,
  receiptLogoUrl: null,
  isLoading: true,
  bootstrapError: null,
  bootstrapAttempt: 0,
  isAuthenticated: false,
  isDemo: false,
  isSuperadmin: false,
  impersonatedTenantId: null,
  isOwner: false,
  permissions: null,
  role: null,
  outletId: null,
  outletName: null,
  defaultTab: null,
  setAuth: (data) => set(data),
  clear: () =>
    set({
      userId: null,
      tenantId: null,
      tenantSlug: null,
      tenantName: null,
      convexUrl: null,
      convexSchemaVersion: null,
      orderBackend: null,
      customerHubEnabled: false,
      loyaltyEnabled: false,
      assistantEnabled: false,
      tenantIsActive: true,
      subscription: null,
      receiptLayout: null,
      receiptLogoUrl: null,
      isLoading: false,
      bootstrapError: null,
      isAuthenticated: false,
      isDemo: false,
      isSuperadmin: false,
      impersonatedTenantId: null,
      isOwner: false,
      permissions: null,
      role: null,
      outletId: null,
      outletName: null,
      defaultTab: null,
    }),
}));
