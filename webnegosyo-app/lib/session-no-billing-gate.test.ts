/**
 * The merchant app's billing lock must never lock a register by accident.
 *
 * Until 2026-12-14 the app had no billing gate at all, on purpose: a merchant
 * standing at a register mid-service must not be locked out of taking orders
 * by a billing query. On 2026-12-15 JAD chose to keep the inactive/paused
 * lock added in 14d68c7 (AccessLockedScreen, use-account-access-guard).
 *
 * This file now guards the part of the old decision that still holds: the
 * session itself carries no paused mode, and a failed or missing subscription
 * read never blocks anyone. Only a real inactive or paused state does.
 */
import { readFileSync, existsSync } from "fs";
import { join } from "path";

import * as sessionResolve from "./session-resolve";
import { resolveSession } from "./session-resolve";
import { resolveMerchantBlockReason } from "./subscription";

const ROOT = join(__dirname, "..");

function read(...segments: string[]): string {
  return readFileSync(join(ROOT, ...segments), "utf8");
}

const ADMIN_ROW = {
  tenant_id: "tenant-1",
  role: "admin",
  is_owner: true,
  permissions: null,
};

const TENANT_ROW = {
  id: "tenant-1",
  slug: "coffee",
  name: "Webnegosyo Coffee",
  convex_deployment_url: "https://example.convex.cloud",
};

describe("merchant app session has no billing gate", () => {
  it("signs a merchant in without consulting any subscription", () => {
    const result = resolveSession("user-1", ADMIN_ROW, TENANT_ROW, null);

    expect(result.mode).toBe("merchant");
    expect(result.landingHref).toBe(sessionResolve.MERCHANT_LANDING_HREF);
  });

  it("exposes no paused landing route to redirect to", () => {
    expect(sessionResolve).not.toHaveProperty("PAUSED_LANDING_HREF");
  });

  it("exposes no subscription projection for an entry point to read", () => {
    // The SELECT constant existing at all is the seam the gate grew from.
    expect(sessionResolve).not.toHaveProperty("SUBSCRIPTION_SELECT");
    expect(sessionResolve).not.toHaveProperty("needsSubscriptionLookup");
  });

  it("puts nothing on the session for a screen to gate on", () => {
    const result = resolveSession("user-1", ADMIN_ROW, TENANT_ROW, null);

    expect(result.auth).not.toHaveProperty("isSubscriptionPaused");
  });
});

describe("the billing lock never fires on a failed or missing read", () => {
  // Decision changed on 2026-12-15: JAD chose to keep the inactive/paused lock
  // that commit 14d68c7 added to the app. What this file still guards is the
  // severe failure mode above: a register locked by a billing READ, not by a
  // billing STATE. Each entry point may read tenant_subscriptions, but only a
  // read without an error may change what the session knows.
  const ENTRY_POINTS: readonly string[][] = [
    ["app", "_layout.tsx"],
    ["app", "(auth)", "login.tsx"],
    ["lib", "use-account-access-guard.ts"],
  ];

  it.each(ENTRY_POINTS)("uses the subscription row in %s/%s only when the read succeeded", (...segments) => {
    const source = read(...segments);
    expect(source).toContain("tenant_subscriptions");
    expect(source).toMatch(/if \(!sub(Res\.e|E)rror\)/);
  });

  it("does not block a store whose subscription could not be read", () => {
    expect(
      resolveMerchantBlockReason(
        { isSuperadmin: false, isDemo: false, tenantIsActive: true, subscription: null },
        "2026-12-15T04:00:00.000Z"
      )
    ).toBeNull();
  });

  it("keeps the auth store free of a paused flag", () => {
    expect(read("stores", "auth-store.ts")).not.toContain("isSubscriptionPaused");
  });

  it("ships no paused screen", () => {
    // A screen with no route into it is worse than no screen: it reads as a
    // supported state to the next person who finds it.
    expect(existsSync(join(ROOT, "app", "(main)", "subscription-paused.tsx"))).toBe(false);
  });

  it("keeps the ported billing resolver out of the app entirely", () => {
    expect(existsSync(join(ROOT, "lib", "subscription-access.ts"))).toBe(false);
  });
});
