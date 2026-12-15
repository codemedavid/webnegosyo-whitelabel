import { lastOrderLabel, sortActivity, type ActivityRow } from "./activity-report";

function row(overrides: Partial<ActivityRow>): ActivityRow {
  return {
    tenantId: overrides.name ?? "t",
    name: "Store",
    slug: "store",
    isActive: true,
    source: "ok",
    orders: 0,
    cancelled: 0,
    revenue: 0,
    avgOrderValue: 0,
    lastOrderAt: null,
    isTruncated: false,
    ...overrides,
  };
}

describe("sortActivity", () => {
  const busy = row({ name: "Busy", orders: 40, revenue: 8000 });
  const rich = row({ name: "Rich", orders: 10, revenue: 20000 });
  const silent = row({ name: "Silent", lastOrderAt: "2026-11-01T00:00:00Z" });
  const never = row({ name: "Never" });
  const off = row({ name: "Off", isActive: false });
  const unreadable = row({ name: "Unreadable", source: "unreachable" });
  const all = [silent, busy, rich, never, off, unreadable];

  it("puts the most orders first", () => {
    expect(sortActivity(all, "busiest").slice(0, 2).map((r) => r.name)).toEqual(["Busy", "Rich"]);
  });

  it("puts the most sales first", () => {
    expect(sortActivity(all, "revenue")[0].name).toBe("Rich");
  });

  it("lists switched-on stores with no orders, never-ordered first, and not unreadable ones", () => {
    expect(sortActivity(all, "quiet").map((r) => r.name)).toEqual(["Never", "Silent"]);
  });
});

describe("lastOrderLabel", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  it("says how long since the last order", () => {
    expect(lastOrderLabel(null, now)).toBe("Never had an order");
    expect(lastOrderLabel("2026-12-15T01:00:00Z", now)).toBe("Last order today");
    expect(lastOrderLabel("2026-12-14T10:00:00Z", now)).toBe("Last order yesterday");
    expect(lastOrderLabel("2026-12-03T12:00:00Z", now)).toBe("Last order 12 days ago");
  });
});
