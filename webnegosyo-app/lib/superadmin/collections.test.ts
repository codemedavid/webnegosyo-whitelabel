import { changeLabel, checkPaymentForm, collectionsPayload, dueLabel, receiptMimeOf } from "./collections";

describe("collectionsPayload", () => {
  it("sends the preset and lateness floor", () => {
    expect(collectionsPayload({ preset: "this_week", overdue: "7", from: "", to: "" })).toEqual({
      ok: true,
      payload: { preset: "this_week", minDaysOverdue: 7 },
    });
  });

  it("needs two real dates in order for a custom range", () => {
    expect(collectionsPayload({ preset: "custom", overdue: "0", from: "2026-12-01", to: "" }).ok).toBe(false);
    expect(collectionsPayload({ preset: "custom", overdue: "0", from: "2026-02-30", to: "2026-03-01" }).ok).toBe(false);
    expect(collectionsPayload({ preset: "custom", overdue: "0", from: "2026-12-31", to: "2026-12-01" }).ok).toBe(false);
    expect(collectionsPayload({ preset: "custom", overdue: "0", from: " 2026-12-01", to: "2026-12-31" })).toEqual({
      ok: true,
      payload: { preset: "custom", minDaysOverdue: 0, from: "2026-12-01", to: "2026-12-31" },
    });
  });
});

describe("dueLabel", () => {
  const today = "2026-12-15";
  it("says how late, or when it is due", () => {
    expect(dueLabel({ daysOverdue: 1, dueDayKey: "2026-12-14" }, today)).toBe("1 day late");
    expect(dueLabel({ daysOverdue: 30, dueDayKey: "2026-11-15" }, today)).toBe("30 days late");
    expect(dueLabel({ daysOverdue: 0, dueDayKey: today }, today)).toBe("Due today");
    expect(dueLabel({ daysOverdue: 0, dueDayKey: "2026-12-18" }, today)).toBe("Due Fri, Dec 18");
  });
});

describe("checkPaymentForm", () => {
  const form = { amount: "₱649", months: "1", method: "GCash", reference: " 1234 ", note: "" };

  it("builds the payload, trimming and dropping empty fields", () => {
    expect(checkPaymentForm(form)).toEqual({
      ok: true,
      payload: { amountPhp: 649, periodMonths: 1, method: "GCash", reference: "1234" },
    });
  });

  it("reads an amount with thousands separators", () => {
    expect(checkPaymentForm({ ...form, amount: "1,947" })).toMatchObject({ ok: true, payload: { amountPhp: 1947 } });
  });

  it("refuses a zero amount, a fractional month and a missing method", () => {
    expect(checkPaymentForm({ ...form, amount: "0" }).ok).toBe(false);
    expect(checkPaymentForm({ ...form, months: "1.5" }).ok).toBe(false);
    expect(checkPaymentForm({ ...form, months: "25" }).ok).toBe(false);
    expect(checkPaymentForm({ ...form, method: " " }).ok).toBe(false);
  });
});

describe("receiptMimeOf", () => {
  it("accepts photos only", () => {
    expect(receiptMimeOf("image/jpg")).toBe("image/jpeg");
    expect(receiptMimeOf("IMAGE/PNG")).toBe("image/png");
    expect(receiptMimeOf("image/heic")).toBeNull();
    expect(receiptMimeOf(undefined)).toBeNull();
  });
});

describe("changeLabel", () => {
  it("names known changes in plain words and passes unknown ones through", () => {
    expect(changeLabel("subscription.pause")).toBe("Paused");
    expect(changeLabel("something.new")).toBe("something.new");
  });
});
