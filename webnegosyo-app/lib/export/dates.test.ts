import { exportFileName, formatExportDateTime, formatExportDay } from "./dates";

// 2026-08-18T02:05:00Z === 2026-08-18 10:05 Manila (UTC+8)
const AUG_18_MORNING = Date.UTC(2026, 7, 18, 2, 5, 0);
// 2026-08-17T17:00:00Z === 2026-08-18 01:00 Manila — the day differs from UTC's
const AUG_18_PAST_MIDNIGHT = Date.UTC(2026, 7, 17, 17, 0, 0);

const DAY_MS = 24 * 60 * 60 * 1000;

describe("formatExportDay", () => {
  it("renders the Manila calendar day, not the UTC one", () => {
    expect(formatExportDay(AUG_18_PAST_MIDNIGHT)).toBe("2026-08-18");
  });

  it("renders a plain morning timestamp as its day", () => {
    expect(formatExportDay(AUG_18_MORNING)).toBe("2026-08-18");
  });
});

describe("formatExportDateTime", () => {
  it("renders date and minute in Manila time", () => {
    expect(formatExportDateTime(AUG_18_MORNING)).toBe("2026-08-18 10:05");
  });

  it("zero-pads hours and minutes", () => {
    expect(formatExportDateTime(AUG_18_PAST_MIDNIGHT)).toBe("2026-08-18 01:00");
  });
});

describe("exportFileName", () => {
  it("names the file after the prefix and the inclusive day range", () => {
    // Half-open window: [Aug 12 00:00, Aug 19 00:00) Manila covers Aug 12–18.
    const startMs = Date.UTC(2026, 7, 11, 16, 0, 0); // Aug 12 00:00 Manila
    const endMs = Date.UTC(2026, 7, 18, 16, 0, 0); // Aug 19 00:00 Manila
    expect(exportFileName("orders", { startMs, endMs })).toBe(
      "orders_2026-08-12_2026-08-18.csv"
    );
  });

  it("collapses a single-day window to one date", () => {
    const startMs = Date.UTC(2026, 7, 17, 16, 0, 0); // Aug 18 00:00 Manila
    expect(exportFileName("sales", { startMs, endMs: startMs + DAY_MS })).toBe(
      "sales_2026-08-18.csv"
    );
  });
});

describe("business-day schedule (3 AM cutoff)", () => {
  const THREE_AM = [{ effectiveFrom: "2026-01-01", cutoffMinutes: 180 }];

  it("formatExportDay names a 1 AM moment's business day; the date-time stays wall clock", () => {
    // AUG_18_PAST_MIDNIGHT is Aug 18 01:00 Manila.
    expect(formatExportDay(AUG_18_PAST_MIDNIGHT, undefined, THREE_AM)).toBe("2026-08-17");
    expect(formatExportDay(AUG_18_PAST_MIDNIGHT)).toBe("2026-08-18");
    expect(formatExportDateTime(AUG_18_PAST_MIDNIGHT)).toBe("2026-08-18 01:00");
  });

  it("exportFileName does not name the calendar day a cutoff-to-cutoff window spills into", () => {
    const start = Date.UTC(2026, 7, 16, 19, 0, 0); // Aug 17 03:00 Manila
    expect(exportFileName("sales", { startMs: start, endMs: start + DAY_MS }, undefined, THREE_AM)).toBe(
      "sales_2026-08-17.csv"
    );
  });
});
