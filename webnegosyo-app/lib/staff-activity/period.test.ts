import { staffPeriodWindow } from "./period";

describe("staffPeriodWindow", () => {
  // 2026-10-26 10:13 Manila = 02:13 UTC
  const nowMs = Date.parse("2026-10-26T02:13:00.000Z");

  test("Today starts at Manila midnight, not 24 hours ago", () => {
    const window = staffPeriodWindow(1, nowMs);
    expect(new Date(window.startMs).toISOString()).toBe("2026-10-25T16:00:00.000Z");
    expect(window.endMs).toBe(nowMs);
  });

  test("7 days covers today plus the six days before", () => {
    const window = staffPeriodWindow(7, nowMs);
    expect(new Date(window.startMs).toISOString()).toBe("2026-10-19T16:00:00.000Z");
  });

  test("a late-night instant still belongs to that Manila day", () => {
    const lateNight = Date.parse("2026-10-26T15:59:00.000Z"); // 11:59 PM Manila
    expect(new Date(staffPeriodWindow(1, lateNight).startMs).toISOString()).toBe(
      "2026-10-25T16:00:00.000Z",
    );
  });
});

describe("staffPeriodWindow with a 3 AM business-day cutoff", () => {
  const THREE_AM = [{ effectiveFrom: "2026-01-01", cutoffMinutes: 180 }];

  test("at 1:30 AM, Today is still the previous business day", () => {
    const halfPastOne = Date.parse("2026-10-26T17:30:00.000Z"); // 1:30 AM Manila on the 27th
    const window = staffPeriodWindow(1, halfPastOne, THREE_AM);
    // Business day 2026-10-26 opened at 3:00 AM Manila on the 26th.
    expect(new Date(window.startMs).toISOString()).toBe("2026-10-25T19:00:00.000Z");
    expect(window.endMs).toBe(halfPastOne);
    // Without a schedule the same instant is already the 27th (as before).
    expect(new Date(staffPeriodWindow(1, halfPastOne).startMs).toISOString()).toBe(
      "2026-10-26T16:00:00.000Z",
    );
  });

  test("7 days starts at the cutoff six business days back", () => {
    const nowMs = Date.parse("2026-10-26T02:13:00.000Z"); // 10:13 AM Manila
    expect(new Date(staffPeriodWindow(7, nowMs, THREE_AM).startMs).toISOString()).toBe(
      "2026-10-19T19:00:00.000Z",
    );
  });
});
