/**
 * The owner's Subscription screen and the Home banner, rendered over the real
 * bill engine. Read-only: no pay button, link or payment details.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { resolveCurrentBill, type BillSubscription } from "../../lib/billing/current-bill";

const mockPush = jest.fn();
let mockState: { visible: boolean; data: unknown; isLoading: boolean; isRefetching: boolean; error: string | null; refetch: () => Promise<void> };

jest.mock("expo-router", () => ({ router: { push: (...a: unknown[]) => mockPush(...a), back: jest.fn() } }));
jest.mock("../BackHeader", () => {
  const { Text } = jest.requireActual("react-native");
  return { BackHeader: ({ title }: { title: string }) => <Text>{title}</Text> };
});
jest.mock("../../lib/billing/subscription", () => ({
  SUBSCRIPTION_ROUTE: "/(main)/subscription",
  useStoreSubscription: () => mockState,
}));

import SubscriptionScreen from "../../app/(main)/subscription";
import { SubscriptionDueBanner } from "./SubscriptionDueBanner";

const TODAY = "2026-12-11";
const confirmed: BillSubscription = { status: "active", paid_through: "2026-12-14", grace_days: 3, plan_code: "monthly_1499", monthly_price_php: 1499, billing_months: 1, cycle_price_php: null };

function withBill(sub: BillSubscription | null, extra: { pendingReceipts?: number } = {}) {
  mockState = {
    visible: true,
    data: {
      bill: resolveCurrentBill(sub, TODAY, { receiptUnderReview: (extra.pendingReceipts ?? 0) > 0 }),
      payments: [{ amountPhp: 1499, periodStart: "2026-11-15", periodEnd: "2026-12-14", paidAt: "2026-11-15T02:00:00Z" }],
      pendingReceipts: extra.pendingReceipts ?? 0,
    },
    isLoading: false,
    isRefetching: false,
    error: null,
    refetch: async () => undefined,
  };
}

describe("Subscription screen", () => {
  beforeEach(() => mockPush.mockReset());

  it("shows the plan, price, next billing date and payments", () => {
    withBill(confirmed);
    render(<SubscriptionScreen />);
    expect(screen.getByText("Monthly ₱1,499")).toBeTruthy();
    expect(screen.getByText("Next billing date")).toBeTruthy();
    expect(screen.getByText("Dec 15, 2026")).toBeTruthy();
    expect(screen.getByText("Your subscription is due in 4 days")).toBeTruthy();
    expect(screen.getAllByText("₱1,499").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names no price for a plan the team has not confirmed", () => {
    withBill({ ...confirmed, plan_code: null, paid_through: "2026-10-02" });
    render(<SubscriptionScreen />);
    expect(screen.getByText("Being confirmed")).toBeTruthy();
    expect(screen.getByText("Your admin tools are paused")).toBeTruthy();
    expect(screen.queryByText(/₱649/)).toBeNull();
  });

  it("says when a receipt is being checked", () => {
    withBill(confirmed, { pendingReceipts: 1 });
    render(<SubscriptionScreen />);
    expect(screen.getByText("We got your receipt")).toBeTruthy();
  });

  it("is only for the owner", () => {
    withBill(confirmed);
    mockState.visible = false;
    render(<SubscriptionScreen />);
    expect(screen.getByText("Only the store owner can see the subscription.")).toBeTruthy();
  });
});

describe("Home banner", () => {
  it("opens the Subscription screen when due soon", () => {
    withBill(confirmed);
    render(<SubscriptionDueBanner />);
    fireEvent.press(screen.getByTestId("subscription-due-banner"));
    expect(mockPush).toHaveBeenCalledWith("/(main)/subscription");
  });

  it("says nothing while paid ahead", () => {
    withBill({ ...confirmed, paid_through: "2027-01-31" });
    render(<SubscriptionDueBanner />);
    expect(screen.queryByTestId("subscription-due-banner")).toBeNull();
  });
});
