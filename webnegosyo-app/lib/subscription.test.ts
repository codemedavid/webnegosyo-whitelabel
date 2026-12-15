import {
  buildSubscriptionExpiryNotice,
  DEFAULT_MONTHLY_PRICE_PHP,
  resolveMerchantBlockReason,
  resolveSubscriptionAccess,
  shouldFireSubscriptionReminder,
} from "./subscription";

describe("resolveSubscriptionAccess", () => {
  const NOW = "2026-08-10T04:00:00.000Z"; // 2026-08-10 12:00 Manila

  it("fails open when subscription is null", () => {
    const access = resolveSubscriptionAccess(null, NOW);
    expect(access.isBlocked).toBe(false);
    expect(access.state).toBe("active");
    expect(access.isUnbilled).toBe(true);
    expect(access.monthlyPricePhp).toBe(DEFAULT_MONTHLY_PRICE_PHP);
  });

  it("defaults a store with no saved price to the ₱999 new-client price", () => {
    expect(DEFAULT_MONTHLY_PRICE_PHP).toBe(999);
  });

  it("keeps an existing client's saved ₱649 price", () => {
    const access = resolveSubscriptionAccess(
      { status: "active", monthly_price_php: 649, paid_through: "2026-08-30", grace_days: 3 },
      NOW
    );
    expect(access.monthlyPricePhp).toBe(649);
  });

  it("uses custom monthly_price_php when configured", () => {
    const access = resolveSubscriptionAccess(
      {
        status: "active",
        monthly_price_php: 1200,
        paid_through: "2026-08-30",
        grace_days: 3,
      },
      NOW
    );
    expect(access.monthlyPricePhp).toBe(1200);
    expect(access.isBlocked).toBe(false);
    expect(access.daysUntilDue).toBe(20);
    expect(access.isDueSoon).toBe(false);
  });

  it("marks active subscription ending within 7 days as due soon", () => {
    const access = resolveSubscriptionAccess(
      {
        status: "active",
        monthly_price_php: 899,
        paid_through: "2026-08-15",
        grace_days: 3,
      },
      NOW
    );
    expect(access.state).toBe("active");
    expect(access.isBlocked).toBe(false);
    expect(access.daysUntilDue).toBe(5);
    expect(access.isDueSoon).toBe(true);
  });

  it("returns grace state when overdue within grace_days", () => {
    const access = resolveSubscriptionAccess(
      {
        status: "active",
        monthly_price_php: 649,
        paid_through: "2026-08-08",
        grace_days: 3,
      },
      NOW
    );
    expect(access.state).toBe("grace");
    expect(access.isBlocked).toBe(false);
    expect(access.daysOverdue).toBe(2);
    expect(access.blockedFromDayKey).toBe("2026-08-12");
  });

  it("blocks when overdue past grace_days", () => {
    const access = resolveSubscriptionAccess(
      {
        status: "active",
        monthly_price_php: 649,
        paid_through: "2026-08-05",
        grace_days: 3,
      },
      NOW
    );
    expect(access.state).toBe("paused");
    expect(access.isBlocked).toBe(true);
    expect(access.daysOverdue).toBe(5);
    expect(access.manualBlock).toBeNull();
  });

  it("blocks immediately when manually paused even with future paid_through", () => {
    const access = resolveSubscriptionAccess(
      {
        status: "paused",
        monthly_price_php: 950,
        paid_through: "2026-09-30",
        grace_days: 3,
      },
      NOW
    );
    expect(access.state).toBe("paused");
    expect(access.isBlocked).toBe(true);
    expect(access.manualBlock).toBe("paused");
    expect(access.daysUntilDue).toBeNull();
  });
});

describe("resolveMerchantBlockReason", () => {
  const NOW = "2026-08-10T04:00:00.000Z";

  it("blocks inactive merchants even when subscription is active", () => {
    expect(
      resolveMerchantBlockReason(
        {
          isSuperadmin: false,
          isDemo: false,
          tenantIsActive: false,
          subscription: { status: "active", paid_through: "2026-09-01", monthly_price_php: 649 },
        },
        NOW
      )
    ).toBe("inactive");
  });

  it("blocks active merchants whose subscription is paused", () => {
    expect(
      resolveMerchantBlockReason(
        {
          isSuperadmin: false,
          isDemo: false,
          tenantIsActive: true,
          subscription: { status: "paused", paid_through: "2026-09-01", monthly_price_php: 649 },
        },
        NOW
      )
    ).toBe("paused");
  });

  it("never blocks superadmins or demo sessions", () => {
    expect(
      resolveMerchantBlockReason(
        {
          isSuperadmin: true,
          isDemo: false,
          tenantIsActive: false,
          subscription: { status: "paused", paid_through: "2026-01-01" },
        },
        NOW
      )
    ).toBeNull();

    expect(
      resolveMerchantBlockReason(
        {
          isSuperadmin: false,
          isDemo: true,
          tenantIsActive: false,
          subscription: { status: "paused", paid_through: "2026-01-01" },
        },
        NOW
      )
    ).toBeNull();
  });
});

describe("buildSubscriptionExpiryNotice", () => {
  const NOW = "2026-08-10T04:00:00.000Z";

  it("builds a warning notice when ending within 7 days", () => {
    const access = resolveSubscriptionAccess(
      { status: "active", monthly_price_php: 1500, paid_through: "2026-08-13" },
      NOW
    );
    const notice = buildSubscriptionExpiryNotice(access);
    expect(notice).not.toBeNull();
    expect(notice?.tone).toBe("warning");
    expect(notice?.title).toContain("3 days");
    expect(notice?.body).toContain("₱1,500");
  });

  it("builds a danger notice when in grace period", () => {
    const access = resolveSubscriptionAccess(
      { status: "active", monthly_price_php: 800, paid_through: "2026-08-08", grace_days: 3 },
      NOW
    );
    const notice = buildSubscriptionExpiryNotice(access);
    expect(notice).not.toBeNull();
    expect(notice?.tone).toBe("danger");
    expect(notice?.title).toContain("2 days overdue");
    expect(notice?.body).toContain("₱800");
  });

  it("returns null when comfortably paid up", () => {
    const access = resolveSubscriptionAccess(
      { status: "active", monthly_price_php: 649, paid_through: "2026-09-01" },
      NOW
    );
    expect(buildSubscriptionExpiryNotice(access)).toBeNull();
  });
});

describe("shouldFireSubscriptionReminder", () => {
  it("fires once per day and suppresses duplicates on the same day", () => {
    expect(shouldFireSubscriptionReminder(null, "2026-08-10")).toBe(true);
    expect(shouldFireSubscriptionReminder("2026-08-09", "2026-08-10")).toBe(true);
    expect(shouldFireSubscriptionReminder("2026-08-10", "2026-08-10")).toBe(false);
  });
});
