/**
 * The order screen's payment flow, driven through the hook with every write
 * injected. What is under test is the ORDER of things: money is recorded
 * before the status that depends on it, and a part payment never marks an
 * order delivered (delivery settles an order, which would hide the rest).
 */
import { act, renderHook } from "@testing-library/react-native";
import { useOrderPaymentFlow, type OrderPaymentFlowInput } from "./use-order-payment-flow";

const CASH = { id: "cash", name: "Cash", isCash: true };

function setup(overrides: Partial<OrderPaymentFlowInput> = {}) {
  const calls: string[] = [];
  const advance = jest.fn(async (status: string) => {
    calls.push(`status:${status}`);
    return true;
  });
  const recordPayment = jest.fn(async (args: Record<string, unknown>) => {
    calls.push(`ledger:${args.amount}`);
  });
  const updatePaymentStatus = jest.fn(async (args: { paymentStatus: string }) => {
    calls.push(`payment:${args.paymentStatus}`);
  });
  const printBill = jest.fn();
  const alert = jest.fn();
  const input: OrderPaymentFlowInput = {
    order: {
      _id: "order-1",
      status: "pending",
      total: 450,
      paymentStatus: "pending",
      paymentMethod: "GCash",
      customerData: { payment_proof_reference: "GC-77" },
    },
    balanceDue: 450,
    isUnpaid: true,
    collectGate: { allowed: true },
    methods: [CASH],
    isDemo: false,
    userId: "user-1",
    advance,
    recordPayment,
    updatePaymentStatus,
    printBill,
    alert,
    ...overrides,
  };
  const hook = renderHook(() => useOrderPaymentFlow(input));
  return { hook, calls, advance, recordPayment, updatePaymentStatus, printBill, alert };
}

describe("confirming an unpaid web order", () => {
  it("asks before confirming", () => {
    const { hook, advance } = setup();
    act(() => hook.result.current.requestStatusChange("confirmed"));
    expect(hook.result.current.decisionSheet.visible).toBe(true);
    expect(hook.result.current.decisionSheet.summary.reference).toBe("GC-77");
    expect(advance).not.toHaveBeenCalled();
  });

  it("confirm only: moves the order and leaves it unpaid", async () => {
    const { hook, calls } = setup();
    act(() => hook.result.current.requestStatusChange("confirmed"));
    await act(async () => hook.result.current.decisionSheet.onUnpaid());
    expect(calls).toEqual(["status:confirmed"]);
    expect(hook.result.current.decisionSheet.visible).toBe(false);
  });

  it("payment received by GCash: confirms, records a ledger charge under this cashier, then marks paid", async () => {
    const { hook, calls, recordPayment } = setup({
      methods: [CASH, { id: "gcash-id", name: "GCash", isCash: false }],
    });
    act(() => hook.result.current.requestStatusChange("confirmed"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    expect(calls).toEqual(["status:confirmed", "ledger:450", "payment:paid"]);
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: "order-1",
        kind: "charge",
        amount: 450,
        paymentMethodId: "gcash-id",
        paymentMethodName: "GCash",
        reference: "GC-77",
        recordedBy: "user-1",
      }),
    );
  });

  it("payment received by GCash on a backend without a ledger: confirms and marks paid without recording", async () => {
    const { hook, calls, recordPayment } = setup({
      collectGate: { allowed: false, reason: "update", code: "ledger_absent" },
    });
    act(() => hook.result.current.requestStatusChange("confirmed"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    expect(calls).toEqual(["status:confirmed", "payment:paid"]);
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it("payment received in cash: opens the cash pad, records the money, THEN confirms", async () => {
    const { hook, calls, recordPayment } = setup({
      order: { _id: "order-1", status: "pending", total: 450, paymentStatus: "pending", paymentMethod: "Cash" },
    });
    act(() => hook.result.current.requestStatusChange("confirmed"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    expect(hook.result.current.collectSheet.visible).toBe(true);
    expect(hook.result.current.collectSheet.submitLabel).toBe("Record payment & confirm");

    await act(async () =>
      hook.result.current.collectSheet.onSubmit({
        amount: 450,
        methodId: "cash",
        methodName: "Cash",
        cashTendered: 500,
        changeDue: 50,
      }),
    );
    expect(calls).toEqual(["ledger:450", "payment:paid", "status:confirmed"]);
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({ note: "Cash received ₱500.00 · change ₱50.00" }),
    );
  });

  it("explains, rather than offers, a cash collection this person cannot make", () => {
    const { hook } = setup({
      order: { _id: "order-1", status: "pending", total: 450, paymentStatus: "pending", paymentMethod: "Cash" },
      collectGate: { allowed: false, reason: "You do not have permission to take payments." },
    });
    act(() => hook.result.current.requestStatusChange("confirmed"));
    expect(hook.result.current.decisionSheet.paidDisabledReason).toBe(
      "You do not have permission to take payments.",
    );
  });

  it("confirms a paid order without asking", () => {
    const { hook, advance } = setup({ isUnpaid: false });
    act(() => hook.result.current.requestStatusChange("confirmed"));
    expect(hook.result.current.decisionSheet.visible).toBe(false);
    expect(advance).toHaveBeenCalledWith("confirmed");
  });
});

describe("handing over an unpaid order", () => {
  const readyOrder = {
    _id: "order-1",
    status: "ready",
    total: 450,
    paymentStatus: "pending",
    customerData: { pos: { payLater: true } },
  };

  it("collects in full, then marks delivered", async () => {
    const { hook, calls, printBill } = setup({ order: readyOrder });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    await act(async () =>
      hook.result.current.collectSheet.onSubmit({ amount: 450, cashTendered: 500, changeDue: 50 }),
    );
    expect(calls).toEqual(["ledger:450", "payment:paid", "status:delivered"]);
    expect(printBill).toHaveBeenCalled();
  });

  it("never marks delivered after a part payment", async () => {
    const { hook, calls, alert } = setup({ order: readyOrder });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    await act(async () => hook.result.current.collectSheet.onSubmit({ amount: 200 }));
    expect(calls).toEqual(["ledger:200"]);
    expect(alert).toHaveBeenCalledWith("Part payment recorded", expect.any(String));
  });

  it("already paid, no method on the order: asks how, records it, then delivers", async () => {
    // Koko Coffee 2026-11-24: this tap used to write `paid` with no method and
    // no ledger row, filing the sale under "Paid, method not picked".
    const { hook, calls } = setup({ order: readyOrder });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onUnpaid());
    expect(calls).toEqual([]);
    expect(hook.result.current.collectSheet.visible).toBe(true);
    expect(hook.result.current.collectSheet.isAlreadyPaid).toBe(true);
    expect(hook.result.current.collectSheet.title).toBe("How was it paid?");

    await act(async () =>
      hook.result.current.collectSheet.onSubmit({ amount: 450, methodId: "cash", methodName: "Cash" }),
    );
    expect(calls).toEqual(["ledger:450", "payment:paid", "status:delivered"]);
  });

  it("already paid by the order's own method: delivered, records a ledger charge, then marked paid", async () => {
    const { hook, calls, recordPayment } = setup({
      order: { ...readyOrder, paymentMethod: "GCash" },
      methods: [CASH, { id: "gcash-id", name: "GCash", isCash: false }],
    });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onUnpaid());
    expect(calls).toEqual(["status:delivered", "ledger:450", "payment:paid"]);
    expect(recordPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: "order-1",
        kind: "charge",
        amount: 450,
        paymentMethodId: "gcash-id",
        paymentMethodName: "GCash",
        recordedBy: "user-1",
      }),
    );
    expect(hook.result.current.decisionSheet.visible).toBe(false);
  });

  it("already paid is refused when this person cannot record a payment", async () => {
    const { hook, calls } = setup({
      order: readyOrder,
      collectGate: { allowed: false, reason: "You do not have permission to take payments.", code: "permission" },
    });
    act(() => hook.result.current.requestStatusChange("delivered"));
    expect(hook.result.current.decisionSheet.unpaidDisabledReason).toMatch(/permission/);
    await act(async () => hook.result.current.decisionSheet.onUnpaid());
    expect(calls).toEqual([]);
  });

  it("keeps mark-paid on a backend with no ledger at all", async () => {
    const { hook, calls } = setup({
      order: readyOrder,
      collectGate: { allowed: false, reason: "update", code: "ledger_absent" },
    });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onUnpaid());
    expect(calls).toEqual(["status:delivered", "payment:paid"]);
  });
});

describe("collecting on its own", () => {
  it("records the payment and moves no status", async () => {
    const { hook, calls } = setup();
    act(() => hook.result.current.openCollect());
    await act(async () => hook.result.current.collectSheet.onSubmit({ amount: 450 }));
    expect(calls).toEqual(["ledger:450", "payment:paid"]);
    expect(hook.result.current.collectSheet.visible).toBe(false);
  });

  it("keeps the sheet open and says so when the payment is refused", async () => {
    const { hook, alert, updatePaymentStatus, recordPayment } = setup();
    recordPayment.mockRejectedValueOnce(new Error("offline"));
    act(() => hook.result.current.openCollect());
    await act(async () => hook.result.current.collectSheet.onSubmit({ amount: 450 }));
    expect(alert).toHaveBeenCalledWith("Could not record the payment", "offline");
    expect(updatePaymentStatus).not.toHaveBeenCalled();
    expect(hook.result.current.collectSheet.visible).toBe(true);
  });

  it("refuses in demo mode", () => {
    const { hook, alert } = setup({ isDemo: true });
    act(() => hook.result.current.openCollect());
    expect(alert).toHaveBeenCalledWith("Demo mode", expect.any(String));
    expect(hook.result.current.collectSheet.visible).toBe(false);
  });
});

describe("splitting the payment between methods", () => {
  const CASH_200 = { amount: 200, methodId: "cash", methodName: "Cash", cashTendered: 500, changeDue: 300 };
  const GCASH_250 = { amount: 250, methodId: "gcash", methodName: "GCash", reference: "GC-1" };

  it("records one ledger row per method, then marks the order paid once", async () => {
    const { hook, calls, recordPayment, printBill } = setup();
    act(() => hook.result.current.openCollect());
    await act(async () => hook.result.current.collectSheet.onSubmitSplit([CASH_200, GCASH_250]));

    expect(calls).toEqual(["ledger:200", "ledger:250", "payment:paid"]);
    expect(recordPayment.mock.calls.map(([args]) => [args.paymentMethodName, args.amount, args.note])).toEqual([
      ["Cash", 200, "Cash received ₱500.00 · change ₱300.00"],
      ["GCash", 250, undefined],
    ]);
    expect(printBill).toHaveBeenCalledWith({
      amount: 450,
      methodName: "Cash + GCash",
      reference: "GC-1",
      cashTendered: 500,
      changeDue: 300,
    });
    expect(hook.result.current.collectSheet.visible).toBe(false);
  });

  it("collects a split before handing over, then marks delivered", async () => {
    const { hook, calls } = setup({
      order: { _id: "order-1", status: "ready", total: 450, paymentStatus: "pending", customerData: {} },
    });
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    await act(async () => hook.result.current.collectSheet.onSubmitSplit([CASH_200, GCASH_250]));

    expect(calls).toEqual(["ledger:200", "ledger:250", "payment:paid", "status:delivered"]);
  });

  it("stops at the first refusal, keeps what was recorded, and never marks paid or moves the order", async () => {
    const { hook, calls, recordPayment, alert, printBill } = setup({
      order: { _id: "order-1", status: "ready", total: 450, paymentStatus: "pending", customerData: {} },
    });
    recordPayment
      .mockImplementationOnce(async (args) => {
        calls.push(`ledger:${args.amount}`);
      })
      .mockRejectedValueOnce(new Error("offline"));
    act(() => hook.result.current.requestStatusChange("delivered"));
    await act(async () => hook.result.current.decisionSheet.onPaid());
    await act(async () => hook.result.current.collectSheet.onSubmitSplit([CASH_200, GCASH_250]));

    expect(calls).toEqual(["ledger:200"]);
    expect(alert).toHaveBeenCalledWith("Only part of the payment was recorded", expect.stringContaining("₱200.00"));
    // No change on the slip: not all of the split reached the ledger.
    expect(printBill).toHaveBeenCalledWith(CASH_200);
  });

  it("says nothing was recorded when the first line is refused", async () => {
    const { hook, alert, recordPayment, updatePaymentStatus } = setup();
    recordPayment.mockRejectedValueOnce(new Error("offline"));
    act(() => hook.result.current.openCollect());
    await act(async () => hook.result.current.collectSheet.onSubmitSplit([CASH_200, GCASH_250]));

    expect(alert).toHaveBeenCalledWith("Could not record the payment", "offline");
    expect(updatePaymentStatus).not.toHaveBeenCalled();
    expect(hook.result.current.collectSheet.visible).toBe(true);
  });
});
