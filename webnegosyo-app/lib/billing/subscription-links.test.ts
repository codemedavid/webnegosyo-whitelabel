import { readFileSync } from "fs";
import { join } from "path";
import { SUBSCRIPTION_ROUTE, canSeeSubscription, subscriptionRouteFromPushData } from "./subscription-links";
import { routeFromPushData } from "../merchant-notifications/push-route";

const owner = { isDemo: false, isOwner: true, role: "admin", outletId: null, impersonatedTenantId: null };

describe("subscription in the app", () => {
  it("shows the bill to the owner and store-wide admins only", () => {
    expect(canSeeSubscription(owner)).toBe(true);
    expect(canSeeSubscription({ ...owner, isOwner: false })).toBe(true);
    expect(canSeeSubscription({ ...owner, isOwner: false, outletId: "branch-1" })).toBe(false);
    expect(canSeeSubscription({ ...owner, isDemo: true })).toBe(false);
    expect(canSeeSubscription({ ...owner, impersonatedTenantId: "t" })).toBe(false);
    expect(canSeeSubscription({ ...owner, role: "superadmin" })).toBe(false);
  });

  it("opens the Subscription screen from a reminder push", () => {
    expect(subscriptionRouteFromPushData({ type: "subscription", tenantId: "t" })).toBe(SUBSCRIPTION_ROUTE);
    expect(routeFromPushData({ type: "subscription" })).toBe(SUBSCRIPTION_ROUTE);
    expect(subscriptionRouteFromPushData({ type: "stock_alert" })).toBeNull();
  });

  it("never offers a way to pay inside the app (App Store 3.1.1 / 3.1.3)", () => {
    const files = [
      "app/(main)/subscription.tsx",
      "components/billing/SubscriptionDueBanner.tsx",
      "lib/billing/subscription.ts",
    ].map((file) => readFileSync(join(__dirname, "../..", file), "utf8"));
    for (const source of files) {
      expect(source).not.toMatch(/Linking\.openURL|WebBrowser|https?:\/\//);
      expect(source).not.toMatch(/gcash|qr_code|platform_payment_methods|Pay now|send receipt|upload/i);
    }
  });
});
