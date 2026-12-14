// Post-authentication session resolution. Both the cold-start path
// (app/_layout.tsx) and the interactive sign-in (app/(auth)/login.tsx) read the
// same two rows from Supabase — app_users and tenants — and must agree on what
// they mean. This module owns that decision so the two callers cannot drift.
//
// The platform superadmin is the reason this exists: their app_users row has
// tenant_id = NULL, so a tenant lookup returns nothing. Treating that as a
// failure (the previous behaviour) locked the superadmin out of the app
// entirely. Here it resolves to its own session mode instead.

import { resolveOrderBackend, type OrderBackend } from "./order-backend";
import { isCustomerHubOn } from "./customer-hub/availability";
import type { TenantSubscriptionRow } from "./subscription";

/** Where each session mode lands after sign-in. */
export const MERCHANT_LANDING_HREF = "/(main)/dashboard";
export const SUPERADMIN_LANDING_HREF = "/(superadmin)/tenants";

const DENIED_NOT_ADMIN = "You do not have admin access";
const DENIED_NO_TENANT = "Tenant not found";

/** Shape of the `app_users` row the app selects. */
export interface AppUserRow {
  tenant_id: string | null;
  role: string | null;
  is_owner: boolean | null;
  permissions: string[] | null;
  /** Branch this account is confined to. NULL = the whole store. */
  outlet_id?: string | null;
  /**
   * Screen this account opens on, as an app/(main) route name. NULL means the
   * app decides, which is what every account did before this was settable.
   */
  default_tab?: string | null;
}

/** Shape of the `outlets` row the app selects for a branch-scoped account. */
export interface OutletRow {
  id: string;
  name: string;
}

/**
 * The one `tenants` projection this app reads at sign-in.
 *
 * A constant, not two literals, because it was written out twice — in
 * `app/_layout.tsx` and in `app/(auth)/login.tsx` — and a column added to one
 * copy silently resolves to `undefined` in the other. That failure is invisible:
 * the feature simply never appears for anyone who signed in through the other
 * path, with no error anywhere. `lib/session-tenant-select.test.ts` pins both
 * call sites to this constant.
 */
export const TENANT_SESSION_SELECT =
  "id, slug, name, is_active, convex_deployment_url, convex_schema_version, order_backend, receipt_layout, logo_url, customer_hub_enabled, loyalty_enabled, assistant_enabled";

/** Shape of the `tenants` row the app selects. */
export interface TenantRow {
  id: string;
  slug: string;
  name: string;
  /** Whether the store account itself is active (superadmin switch). */
  is_active?: boolean | null;
  convex_deployment_url: string | null;
  /** The Convex bundle this tenant is running, when it has been recorded. */
  convex_schema_version?: number | null;
  order_backend?: OrderBackend | null;
  /** Saved receipt layout: a preset name or a custom block stack. Untrusted. */
  receipt_layout?: unknown;
  /** Store logo image URL — printed by the receipt's logo block. */
  logo_url?: string | null;
  /** Pilot switch for the Customer Hub; absent or null reads as OFF. */
  customer_hub_enabled?: boolean | null;
  loyalty_enabled?: boolean | null;
  /** The Owl assistant is switched on for this store (superadmin toggle). */
  assistant_enabled?: boolean | null;
}

export type SessionMode = "superadmin" | "merchant" | "denied";

/** Fields handed straight to `useAuthStore.setAuth`. */
export interface SessionAuthPatch {
  userId: string;
  tenantId: string | null;
  tenantSlug: string | null;
  tenantName: string | null;
  convexUrl: string | null;
  /**
   * The tenant's deployed Convex bundle, or `null` when unknown.
   *
   * Read so the app can tell which arguments a deployment will accept. Never
   * defaulted to a number: a validator rejects an argument it does not know,
   * and an optimistic guess blanks the screen rather than degrading.
   */
  convexSchemaVersion: number | null;
  /**
   * Which database serves this tenant's orders. Screens dispatch on it to pick
   * the Convex client or the platform-Supabase adapter. Null for a superadmin,
   * who holds no tenant until they impersonate one.
   */
  orderBackend: OrderBackend | null;
  /**
   * The tenant's saved receipt layout, passed through unvalidated — the print
   * path (`lib/receipt-print.ts`) shape-checks it and falls back to Classic.
   */
  receiptLayout: unknown;
  /** Store logo URL for the receipt's logo block; null when the tenant has none. */
  receiptLogoUrl: string | null;
  /**
   * Whether this store may see the Customer Hub.
   *
   * Defaults to FALSE on anything unknown — unlike most flags in this codebase,
   * whose absence means "on" to preserve existing behaviour. The Hub is new, so
   * there is no behaviour to preserve, and a half-filled customer ledger would
   * render a confident repeat rate that is simply wrong.
   */
  customerHubEnabled: boolean;
  /** Loyalty earning is on for this store. Unknown reads as OFF. */
  loyaltyEnabled: boolean;
  /** The Owl assistant is on for this store. Unknown reads as OFF. */
  assistantEnabled: boolean;
  /** Whether the store is active (`tenants.is_active !== false`). */
  tenantIsActive: boolean;
  /** Latest known `tenant_subscriptions` row for this store, or null. */
  subscription: TenantSubscriptionRow | null;
  isLoading: false;
  isAuthenticated: true;
  isSuperadmin: boolean;
  isOwner: boolean;
  permissions: string[] | null;
  role: string | null;
  /**
   * Branch this session is confined to; null means the whole store. The order
   * screens filter on it, and the register stamps it onto a counter sale.
   */
  outletId: string | null;
  /**
   * The branch's name at sign-in. Written onto counter sales as a snapshot, so
   * renaming a branch does not rewrite the tickets it already took.
   */
  outletName: string | null;
  /**
   * Screen this account is pinned to, or null for the app's own choice. Held
   * as stored — see `lib/default-landing.ts`, which decides whether it is
   * still usable at the moment the app lands.
   */
  defaultTab: string | null;
}

export interface SessionResult {
  mode: SessionMode;
  /** User-facing denial message; only set when mode is "denied". */
  reason?: string;
  /** Only set when the session is granted. */
  auth?: SessionAuthPatch;
  /** Only set when the session is granted. */
  landingHref?: string;
}

function isSuperadminRow(appUser: AppUserRow): boolean {
  return appUser.role === "superadmin";
}

/**
 * Whether the caller still needs to fetch the tenant row. False for a
 * superadmin, whose tenant_id is NULL — skipping the query avoids a guaranteed
 * miss that would otherwise read as a denial.
 */
export function needsTenantLookup(appUser: AppUserRow): boolean {
  return !isSuperadminRow(appUser);
}

/**
 * Whether the caller still needs to fetch the branch row.
 *
 * Only a branch-confined account has one. An owner or a superadmin is never
 * confined, so asking would be a guaranteed miss.
 */
export function needsOutletLookup(appUser: AppUserRow): boolean {
  if (isSuperadminRow(appUser) || appUser.is_owner) return false;
  return typeof appUser.outlet_id === "string" && appUser.outlet_id.trim() !== "";
}

/**
 * The branch this account is confined to, read from the account row itself.
 *
 * Mirrors `needsOutletLookup`: an owner or superadmin is never confined, and a
 * blank id means the whole store.
 */
function confinedOutletId(appUser: AppUserRow): string | null {
  if (!needsOutletLookup(appUser)) return null;
  return (appUser.outlet_id as string).trim();
}

export function resolveSession(
  userId: string,
  appUser: AppUserRow | null,
  tenant: TenantRow | null,
  outlet?: OutletRow | null,
  subscription?: TenantSubscriptionRow | null
): SessionResult {
  if (!appUser) return { mode: "denied", reason: DENIED_NOT_ADMIN };

  if (isSuperadminRow(appUser)) {
    return {
      mode: "superadmin",
      landingHref: SUPERADMIN_LANDING_HREF,
      auth: {
        userId,
        // A superadmin holds no tenant of their own. Impersonation fills these
        // in later; see lib/impersonation.ts.
        tenantId: null,
        tenantSlug: null,
        tenantName: null,
        convexUrl: null,
        // No tenant attached, so no deployment to have a version.
        convexSchemaVersion: null,
        orderBackend: null,
        receiptLayout: null,
        receiptLogoUrl: null,
        // A superadmin holds no store, so no store's Hub switch. Impersonating
        // one fills this in from that tenant's row.
        customerHubEnabled: false,
        loyaltyEnabled: false,
        assistantEnabled: false,
        tenantIsActive: true,
        subscription: null,
        isLoading: false,
        isAuthenticated: true,
        isSuperadmin: true,
        isOwner: false,
        permissions: null,
        role: appUser.role,
        // A superadmin is never confined to a branch, impersonating or not.
        outletId: null,
        outletName: null,
        // The platform surface has no merchant tabs to open on.
        defaultTab: null,
      },
    };
  }

  if (appUser.role !== "admin") {
    return { mode: "denied", reason: DENIED_NOT_ADMIN };
  }

  if (!tenant) return { mode: "denied", reason: DENIED_NO_TENANT };

  // Carry `is_active` and the subscription row onto the session so the main
  // layout can immediately block inactive or paused/lapsed accounts (including
  // POS) while still showing the merchant their billing status and a retry/sign-out.
  return {
    mode: "merchant",
    landingHref: MERCHANT_LANDING_HREF,
    auth: {
      userId,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      convexUrl: tenant.convex_deployment_url ?? null,
      convexSchemaVersion: tenant.convex_schema_version ?? null,
      orderBackend: resolveOrderBackend(tenant),
      receiptLayout: tenant.receipt_layout ?? null,
      receiptLogoUrl: tenant.logo_url ?? null,
      customerHubEnabled: isCustomerHubOn(tenant),
      loyaltyEnabled: tenant.loyalty_enabled === true,
      assistantEnabled: tenant.assistant_enabled === true,
      tenantIsActive: tenant.is_active !== false,
      subscription: subscription ?? null,
      isLoading: false,
      isAuthenticated: true,
      isSuperadmin: false,
      isOwner: appUser.is_owner ?? false,
      permissions: appUser.permissions ?? null,
      role: appUser.role,
      // The account column is the boundary; the outlets row only supplies a
      // label. Taking the scope from the join meant any failed lookup — a
      // cold-start network blip, a deleted branch, a projection that quietly
      // stopped selecting the column — widened a manager to the whole store.
      // Convex tenants have no server-side backstop, so that was the only gate.
      // A missing branch row now costs the *name*, never the confinement.
      outletId: confinedOutletId(appUser),
      outletName: outlet?.name ?? null,
      // Passed through unvalidated: what counts as a usable screen depends on
      // the branch count, which is not known yet at sign-in. lib/default-landing.ts
      // makes that call once the branch list lands.
      defaultTab: appUser.default_tab ?? null,
    },
  };
}
