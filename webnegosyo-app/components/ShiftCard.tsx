import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import { router, useFocusEffect } from "expo-router";

import { useAuthStore } from "../stores/auth-store";
import { supabase } from "../lib/supabase";
import { DEMO_READONLY_MESSAGE } from "../lib/demo";
import { withDeadline } from "../lib/offline/deadline";
import { judgeCount, parseCashInput, validateCashAmount, type ShiftReconciliation } from "../lib/shift";
import { closeShift, isShiftStillOpen, openShift, type ShiftRecord } from "../lib/shift-service";
import { listCashMoves, recordCashMove } from "../lib/cash-drawer-service";
import { canManageCash, drawerBoard, type CashMoveKind } from "../lib/cash-drawers";
import { expectDrawer, type DrawerExpectationRead, type ExpectationSources } from "../lib/drawer-expectation";
import { useCashFloor } from "../lib/use-cash-floor";
import { OrderSettlementReader, type OrderLedger, type StaffPayment } from "./OrderSettlementReader";
import type { CounterSale } from "../lib/pos-sales";
import { formatPeso } from "../lib/format";
import { listOrderActivity } from "../lib/staff-activity/activity-service";
import { describeActivity, summarizeActorActivity, type OrderActivityEvent } from "../lib/staff-activity/activity";
import { ClockInCard, type ClockInExtras } from "./drawer/ClockInCard";
import { MyShiftCard } from "./drawer/MyShiftCard";
import { DrawersOverview, type FloorRow } from "./drawer/DrawersOverview";
import { CashMoveSheet, type CashMoveTarget, type PickupReceiver } from "./drawer/CashMoveSheet";
import type { PickupTaker } from "../lib/cash/shift-pickup";
import { CountDrawerSheet, type CountTarget } from "./drawer/CountDrawerSheet";
import { AddExpenseSheet, type ExpenseSheetScope } from "./expenses/AddExpenseSheet";
import { CloseShiftSheet } from "./drawer/CloseShiftSheet";
import { useDrawerExpenses } from "../lib/expenses/use-drawer-expenses";
import { drawerModeFor, floorDrawerSource, type DrawerMode } from "../lib/expenses/drawer-sources";
import { REFUSED_BLOCKS_CLOSE, payoutLines, summarizeShiftPayouts } from "../lib/expenses/drawer-expenses";
import { formatPeso as formatCentsPeso } from "../lib/expenses/keypad";
import { liveExpenseDb } from "../lib/expenses/expense-client";
import { listMovementLinks, type MovementLink } from "../lib/expenses/expense-service";
import { closedConfirmation, closeReview, hasDrawerChanged, type CloseReview } from "../lib/expenses/money-glance-close";
import { drawerSplitText } from "../lib/expenses/money-glance-drawer";
import { usePayoutLinks } from "../lib/expenses/money-glance-hooks";
import { useCanManageExpenses, useCategoryIndex, useExpenseCategories } from "../lib/expenses/use-expenses";
import { endShiftHref } from "../lib/cash-routes";
import { openShiftRpc, previewShiftClose, recordCashPickup } from "../lib/cash/shift-close";
import { pesosToCents, pickupArgs } from "../lib/cash/shift-pickup";
import { toRemitReceivers } from "../lib/cash/receivers";
import { useCashReceivers, useCashSettings, useServicePeriods } from "../lib/cash/use-cash-rules";
import { periodsForBranch } from "../lib/cash/service-periods";
import { handoverNote, periodToPreselect } from "../lib/cash/shift-start";
import { rememberDeviceExpected } from "../lib/cash/shift-device-expected";
import { dayClosedMessage, isDayClosedRefusal } from "../lib/cash/shift-recount";
import { useCutoffSchedule } from "../lib/business-day/use-trading-day";
import { cutoffMinutesFor, describeCutoff, tradingDayOf, tradingDayWindow } from "../lib/business-day/trading-day";
import { overdueShifts } from "../lib/cash/remittances";
import { DEFAULT_CASH_SETTINGS } from "../lib/cash/settings";
import { formatDayLabel } from "../lib/staff-format";
import { useConnectivity } from "../lib/offline/use-connectivity";
import { ForceCloseShiftSheet } from "./remittances/ForceCloseShiftSheet";

/** The session read only names the shift; it must never hold up the clock-in. */
const SESSION_READ_MS = 5_000;
/** How often the "3h 12m" on open drawers is re-read from the clock. */
const TICK_MS = 60_000;
const CASH_SETUP_ROUTE = "/(main)/cash-drawers";
/** Expenses, filtered to what was paid from drawers (B1's `view=drawer`). */
const DRAWER_EXPENSES_ROUTE = "/(main)/expenses?view=drawer";
/** Shown on the close sheet when "End shift" found the drawer's figure moved since the count. */
const DRAWER_CHANGED_NOTICE = "The drawer changed while you were counting. Check the new total.";
/** The phone could not read or write its own list of pay-outs: never assume "nothing waiting". */
const SETTLE_FAILED_TEXT = "This phone could not check its drawer pay-outs. Try again in a moment.";
/** The register's "Pay out" with no shift open on this phone. */
const PAY_OUT_NEEDS_SHIFT = "Start a shift to pay from the drawer.";

/**
 * Clock in / clock out, cash in / out, and — for an owner or manager — every
 * drawer on the floor, on the Drawer screen: the shift starts and ends where
 * the money does.
 *
 * The screen lends this the same newest-first page of orders the day totals
 * fetched, so the two can never disagree about a sale. `pageLimit` is the
 * size of that page: whether it covers a shift is judged against the shift's
 * own start (isShiftHistoryComplete).
 */
interface ShiftCardProps {
  orders: readonly CounterSale[];
  pageLimit: number;
  /**
   * The settlement ledger, when the screen has already read it for its own
   * totals. Absent, the card reads it itself.
   */
  ledger?: OrderLedger;
  /** The register's "Pay out" asked for the drawer sheet (`?pay=1`). */
  isPayOutRequested?: boolean;
  /** Called once the request was acted on (or cannot be), to clear the param. */
  onPayOutHandled?: () => void;
  /** Tells the screen whether this person is on shift (the Drawer then folds its day hero into a row). */
  onShiftState?: (isOnShift: boolean) => void;
}

export function ShiftCard({ orders, pageLimit, ledger, isPayOutRequested = false, onPayOutHandled, onShiftState }: ShiftCardProps) {
  const tenantId = useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId);
  const userId = useAuthStore((s) => s.userId);
  if (ledger) {
    return (
      <ShiftCardContent
        key={`${tenantId}:${userId}`}
        orders={orders}
        payments={ledger.payments}
        pageLimit={pageLimit}
        ledgerReady={ledger.ready}
        ledgerError={ledger.error}
        isPayOutRequested={isPayOutRequested}
        onPayOutHandled={onPayOutHandled}
        onShiftState={onShiftState}
      />
    );
  }
  return (
    <OrderSettlementReader key={`${tenantId}:${userId}`} ids={orders.map((order) => order._id)}>
      {(payments, ready, error) => (
        <ShiftCardContent
          orders={orders}
          payments={payments}
          pageLimit={pageLimit}
          ledgerReady={ready}
          ledgerError={error}
          isPayOutRequested={isPayOutRequested}
          onPayOutHandled={onPayOutHandled}
          onShiftState={onShiftState}
        />
      )}
    </OrderSettlementReader>
  );
}

/** The name snapshotted onto the shift; falls back rather than blocking. */
async function readStaffName(): Promise<string> {
  try {
    const { data } = await withDeadline(supabase.auth.getSession(), SESSION_READ_MS);
    const user = data.session?.user;
    return (user?.user_metadata?.display_name as string | undefined) || user?.email || "Staff";
  } catch (error) {
    console.warn("[shift] session unavailable for the staff name", error);
    return "Staff";
  }
}

function refuseInDemo(): boolean {
  if (!useAuthStore.getState().isDemo) return false;
  Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
  return true;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}

interface ContentProps {
  orders: readonly CounterSale[];
  payments: StaffPayment[];
  pageLimit: number;
  ledgerReady: boolean;
  ledgerError: string | null;
  isPayOutRequested: boolean;
  onPayOutHandled?: () => void;
  onShiftState?: (isOnShift: boolean) => void;
}

/** The close sheet's review plus what "End shift" writes, frozen together. */
interface PendingClose {
  shift: ShiftRecord;
  expectedInDrawer: number;
  counted: number;
  review: CloseReview;
  /** Set when "End shift" found the drawer changed; the next tap closes. */
  notice: string | null;
}

/**
 * A fresh read of the drawer for a close: the sheet to show (with how many of
 * its pay-outs the store did not take), or why it cannot close yet.
 */
type PreparedClose = { kind: "ready"; pending: PendingClose; refused: number } | { kind: "blocked"; reason: string };

/** "Not ready to close", with a way to try the same step again. */
function alertNotReady(reason: string, retry: () => void): void {
  Alert.alert("Not ready to close", reason, [
    { text: "Not now", style: "cancel" },
    { text: "Try again", onPress: retry },
  ]);
}

function waitingToSyncText(waiting: number): string {
  return `${waiting} drawer ${waiting === 1 ? "expense is" : "expenses are"} still waiting to sync. Connect to the internet, then end the shift.`;
}

/** Which of these pay-outs were expenses; null when that read failed (the sheet then shows one "Paid out" line). */
async function readLinks(tenantId: string, moves: readonly { id: string; kind: string }[]): Promise<ReadonlyMap<string, MovementLink> | null> {
  const ids = moves.filter((move) => move.kind === "pay_out").map((move) => move.id);
  if (ids.length === 0) return new Map();
  return listMovementLinks(liveExpenseDb, tenantId, ids).catch(() => null);
}

/** "This shift counts toward Fri, 24 Oct 2026 · business day ends 4:00 AM". */
function businessDayLine(openedAt: string, schedule: Parameters<typeof tradingDayOf>[1]): string {
  const dayKey = tradingDayOf(openedAt, schedule);
  const ends = describeCutoff(cutoffMinutesFor(schedule, dayKey)).label;
  return `This shift counts toward ${formatDayLabel(dayKey, new Date().toISOString())} · business day ends ${ends}`;
}

function ShiftCardContent({ orders, payments, pageLimit, ledgerReady, ledgerError, isPayOutRequested, onPayOutHandled, onShiftState }: ContentProps) {
  const tenantId = useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId);
  const userId = useAuthStore((s) => s.userId);
  const role = useAuthStore((s) => s.role);
  const isOwner = useAuthStore((s) => s.isOwner);
  const permissions = useAuthStore((s) => s.permissions);
  const canManage = canManageCash({ role, isOwner, permissions });

  const floor = useCashFloor();
  const cashSettings = useCashSettings(tenantId);
  const receiversRead = useCashReceivers(tenantId, floor.outletId);
  const periodsRead = useServicePeriods(tenantId);
  const branchPeriods = useMemo(() => periodsForBranch(periodsRead.data ?? [], floor.outletId), [periodsRead.data, floor.outletId]);
  const { schedule } = useCutoffSchedule(tenantId);
  const isOffline = useConnectivity().status === "offline";
  // "End Ben's shift": a manager closes a shift the cashier forgot (no count invented).
  const [forceTarget, setForceTarget] = useState<ShiftRecord | null>(null);
  // The business day was closed (day close): no shift starts on it until it is reopened or the cutoff passes.
  const [dayClosedHint, setDayClosedHint] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  // State lands a render late: two taps inside one frame both saw `busy`
  // false and both wrote. The ref is read synchronously.
  const inFlight = useRef(false);
  const [moveTarget, setMoveTarget] = useState<CashMoveTarget | null>(null);
  const [countTarget, setCountTarget] = useState<(CountTarget & { shift: ShiftRecord }) | null>(null);
  // Counted, not yet ended: the close sheet (design screen 07) shows this.
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);
  // "Pay an expense" / "Take out cash" from my own drawer (plan §4.1).
  const [expenseScope, setExpenseScope] = useState<ExpenseSheetScope | null>(null);
  // "Pay expense" on a cashier's drawer from the owner's floor ("Take from a cashier's drawer").
  const [floorExpense, setFloorExpense] = useState<DrawerMode | null>(null);
  // The register asked to pay out with no shift open: say so on the clock-in card.
  const [payOutHint, setPayOutHint] = useState<string | null>(null);
  // What this person did to web orders during the shift. Read separately
  // from the drawer and never added to it: a confirmed web order is the
  // store's money, not this drawer's (shift-drawer.ts).
  const [activity, setActivity] = useState<OrderActivityEvent[] | null>(null);

  const myShift = floor.myShift;
  const isOnShift = floor.isLoaded && myShift !== null;
  useEffect(() => {
    onShiftState?.(isOnShift);
  }, [isOnShift, onShiftState]);
  const drawerExpenses = useDrawerExpenses(myShift?.id ?? null, floor.moves ?? []);
  const categoriesRead = useExpenseCategories();
  const { categories } = categoriesRead;
  // Settled = read or failed; a store without categories never becomes "ready".
  const haveCategoriesSettled = categoriesRead.data !== undefined || categoriesRead.error !== null;
  const categoryIndex = useCategoryIndex(categories);
  const canOpenExpenses = useCanManageExpenses();
  // Managers: every open drawer's pay-outs told apart, in one bounded read.
  const floorLinks = usePayoutLinks(floor.moves, canManage);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  useFocusEffect(
    useCallback(() => {
      setNowMs(Date.now());
      if (!tenantId || !userId || !myShift) {
        setActivity(null);
        return;
      }
      let active = true;
      listOrderActivity(tenantId, { sinceIso: myShift.openedAt, actorUserId: userId })
        .then((events) => active && setActivity(events))
        .catch((error) => {
          console.warn("[shift] activity unavailable", error);
          if (active) setActivity(null);
        });
      return () => {
        active = false;
      };
    }, [tenantId, userId, myShift]),
  );

  const sources: ExpectationSources = useMemo(
    () => ({
      orders,
      payments,
      pageLimit,
      ledgerReady,
      // A move read that failed must block reconciling, not read as "no moves".
      ledgerError: ledgerError ?? (floor.moves === null && floor.error ? floor.error : null),
      moves: floor.moves,
      nowMs,
    }),
    [orders, payments, pageLimit, ledgerReady, ledgerError, floor.moves, floor.error, nowMs],
  );

  const myExpectation: DrawerExpectationRead | null = useMemo(
    () => (myShift ? expectDrawer(myShift, sources) : null),
    [myShift, sources],
  );

  // End shift sends this tablet's figure with the count (the server's shadow / non-platform expectation).
  useEffect(() => {
    if (!myShift) return;
    rememberDeviceExpected(
      myShift.id,
      myExpectation?.state === "ready" ? Math.round(myExpectation.value.reconciliation.expectedInDrawer * 100) : null,
    );
  }, [myShift, myExpectation]);

  const floorRows: FloorRow[] = useMemo(
    () =>
      floor.openShifts.map((shift) => {
        const expectation = expectDrawer(shift, sources);
        const shiftMoves = (floor.moves ?? []).filter((move) => move.shiftId === shift.id);
        const collected = expectation.state === "ready" ? expectation.value.moves.collected : 0;
        return {
          shift,
          expectation,
          isMine: shift.id === myShift?.id,
          payoutSplit: drawerSplitText(floorLinks ? summarizeShiftPayouts(shiftMoves, floorLinks) : null, collected),
        };
      }),
    [floor.openShifts, floor.moves, floorLinks, sources, myShift],
  );

  // "Count & close" on another person's drawer sends THIS tablet's figure with
  // the count too (end-shift reads deviceExpectedFor): on a store whose orders
  // are not on platform the server has no figure of its own, and a count with
  // none can never close (expected_unavailable). The floor re-reads every
  // minute, so the figure stays fresh while the manager counts (CASH-01).
  useEffect(() => {
    for (const row of floorRows) {
      if (row.isMine) continue;
      rememberDeviceExpected(
        row.shift.id,
        row.expectation.state === "ready" ? Math.round(row.expectation.value.reconciliation.expectedInDrawer * 100) : null,
      );
    }
  }, [floorRows]);

  const board = useMemo(
    () => drawerBoard(floor.drawers, floor.openShifts.map((s) => ({ shiftId: s.id, drawerId: s.drawerId, staffUserId: s.staffUserId, staffName: s.staffName })), userId),
    [floor.drawers, floor.openShifts, userId],
  );

  const activityLine = useMemo(() => {
    if (!myShift || !userId || !activity) return null;
    const summary = summarizeActorActivity(activity, userId, {
      startMs: Date.parse(myShift.openedAt),
      endMs: nowMs,
    });
    const line = describeActivity(summary);
    return summary.confirmedTotal > 0 ? `${line} (${formatPeso(summary.confirmedTotal)} confirmed, not in drawer)` : line;
  }, [myShift, userId, activity, nowMs]);

  const runExclusive = async (work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const handleClockIn = (drawerId: string | null, floatText: string, extras: ClockInExtras) =>
    runExclusive(async () => {
      if (refuseInDemo() || !tenantId || !userId) return;
      if (floor.needsBranch) {
        Alert.alert("Choose a branch", "Select the branch whose drawer you are opening.");
        return;
      }
      // A blank float is a deliberate "the drawer starts empty".
      const float = validateCashAmount(floatText.trim() ? parseCashInput(floatText) : 0);
      if (!float.ok) {
        Alert.alert("Starting cash", float.reason);
        return;
      }
      const staffName = await readStaffName();
      // The server opens it (stamps the business day, refuses a stale open
      // shift, tells us what the last cashier left). Until that function is on
      // the database, the direct write it always was.
      const opened = await openShiftRpc({
        tenantId,
        outletId: floor.outletId,
        drawerId,
        openingFloatCents: Math.round(float.amount * 100),
        openingDenominations: extras.denominations,
        servicePeriodId: extras.servicePeriodId,
        staffName,
      });
      const closedDay = () =>
        dayClosedMessage(describeCutoff(cutoffMinutesFor(schedule, tradingDayOf(new Date().toISOString(), schedule))).label);
      if (!opened.ok && ((opened.kind === "refused" && opened.refusal === "day_closed") || isDayClosedRefusal(opened.message))) {
        setDayClosedHint(closedDay());
      } else if (!opened.ok && opened.kind !== "not_deployed") {
        Alert.alert("Could not start the shift", opened.message);
      } else if (opened.ok && opened.data.state === "stale") {
        Alert.alert("End your last shift first", "Your last shift is still open from an earlier day. End it before you start a new one.");
      } else if (opened.ok && handoverNote(opened.data.handover, Math.round(float.amount * 100))) {
        // "It was short when I got it": said at once, and noted on both shifts by the server.
        Alert.alert("Started — note the difference", handoverNote(opened.data.handover, Math.round(float.amount * 100)) as string);
      } else if (!opened.ok) {
        try {
          // The name is snapshotted onto the shift so deleting the account later
          // keeps the history named.
          await openShift(tenantId, { outletId: floor.outletId, staffUserId: userId, staffName, openingFloat: float.amount, drawerId });
        } catch (error) {
          if (isDayClosedRefusal(errorText(error))) setDayClosedHint(closedDay());
          else Alert.alert("Could not start the shift", errorText(error));
        }
      }
      await floor.reload();
    });

  const openMoveSheet = (shift: ShiftRecord, expectation: DrawerExpectationRead, kinds: readonly CashMoveKind[]) => {
    const ready = expectation.state === "ready" ? expectation.value.reconciliation : null;
    const isMine = shift.id === myShift?.id;
    setMoveTarget({
      shiftId: shift.id,
      title: isMine ? "Cash in / out" : `Collect from ${shift.staffName}`,
      subtitle: `${shift.drawerName ?? (isMine ? "My drawer" : "Personal drawer")}${shift.isZeroBalance ? " · Zero balance" : ""}`,
      kinds,
      expectedInDrawer: ready?.expectedInDrawer ?? null,
      floatToKeep: ready?.floatToKeep ?? (shift.isZeroBalance ? 0 : shift.openingFloat),
    });
  };

  /** A pickup with "Taken by" becomes a remittance (one server write); false = the plain move it was. */
  const recordPickup = async (shiftId: string, move: { amount: number; reason: string; takenBy: PickupTaker | null }): Promise<boolean> => {
    if (!move.takenBy) return false;
    const recorded = await recordCashPickup({
      shiftId,
      amountCents: pesosToCents(move.amount),
      ...pickupArgs(move.takenBy),
      note: move.reason.trim() || null,
    });
    if (recorded.ok) return true;
    if (recorded.kind === "not_deployed") return false;
    throw new Error(recorded.message);
  };

  const handleMove = (move: { kind: CashMoveKind; amount: number; reason: string; takenBy: PickupTaker | null }) =>
    runExclusive(async () => {
      if (refuseInDemo() || !tenantId || !moveTarget) return;
      try {
        if (move.kind === "collect" && (await recordPickup(moveTarget.shiftId, move))) {
          setMoveTarget(null);
          await floor.reload();
          return;
        }
        // Re-read this drawer's moves first, like the close does: a pickup
        // recorded on another tablet since the sheet opened would otherwise
        // let the same cash be collected twice.
        const shift = floor.openShifts.find((s) => s.id === moveTarget.shiftId) ??
          (myShift?.id === moveTarget.shiftId ? myShift : null);
        const fresh = shift
          ? expectDrawer(shift, { ...sources, moves: await listCashMoves(tenantId, [shift.id]), nowMs: Date.now() })
          : null;
        const expectedInDrawer =
          fresh?.state === "ready" ? fresh.value.reconciliation.expectedInDrawer : moveTarget.expectedInDrawer;
        await recordCashMove(tenantId, {
          kind: move.kind,
          amount: move.amount,
          reason: move.reason,
          shiftId: moveTarget.shiftId,
          recordedByName: await readStaffName(),
          expectedInDrawer,
        });
        setMoveTarget(null);
        await floor.reload();
      } catch (error) {
        Alert.alert("Could not record it", errorText(error));
      }
    });

  const openCountSheet = (shift: ShiftRecord, expectation: DrawerExpectationRead) => {
    const ready = expectation.state === "ready" ? expectation.value.reconciliation : null;
    const isMine = shift.id === myShift?.id;
    setCountTarget({
      shift,
      title: isMine ? "End shift" : `Close ${shift.staffName}'s drawer`,
      subtitle: `${shift.drawerName ?? "Personal drawer"}${shift.isZeroBalance ? " · Zero balance" : ""} · count every peso in it`,
      expectedInDrawer: ready?.expectedInDrawer ?? null,
      floatToKeep: ready?.floatToKeep ?? 0,
      isZeroBalance: shift.isZeroBalance,
      blockedReason:
        expectation.state === "unavailable"
          ? expectation.reason
          : expectation.state === "loading"
            ? "Still adding up this drawer's sales. Try again in a moment."
            : null,
    });
  };

  /**
   * End shift & remit: the counted flow on its own screen once the store's
   * database has it; the older count sheet until then (or on a store whose
   * close functions are not deployed yet).
   */
  const startEndShift = (shift: ShiftRecord, expectation: DrawerExpectationRead) =>
    runExclusive(async () => {
      if (refuseInDemo()) return;
      const probe = await previewShiftClose(shift.id);
      if (!probe.ok && probe.kind === "not_deployed") {
        openCountSheet(shift, expectation);
        return;
      }
      router.push(endShiftHref(shift.id) as never);
    });

  const finishClose = async (review: CloseReview) => {
    setPendingClose(null);
    setActivity(null);
    await floor.reload();
    void drawerExpenses.reloadPayouts();
    const done = closedConfirmation(review);
    Alert.alert(done.title, done.message);
  };

  /**
   * Settle this phone's drawer expenses, re-read the drawer's moves and build
   * the close sheet from them — at the count AND again at "End shift", so a
   * pickup or pay-in recorded on another tablet meanwhile is never missed.
   */
  const prepareClose = async (shift: ShiftRecord, counted: number): Promise<PreparedClose> => {
    if (!tenantId) return { kind: "blocked", reason: "Try again." };
    // Cash this phone paid out must be on the server before the count is
    // judged, or the drawer reads over by exactly that much. Fails CLOSED: a
    // phone that cannot tell what it still holds does not close.
    let refused = 0;
    if (shift.id === myShift?.id) {
      try {
        const settled = await drawerExpenses.settleBeforeClose(shift.id);
        if (settled.waiting > 0) return { kind: "blocked", reason: waitingToSyncText(settled.waiting) };
        refused = settled.refused;
      } catch (error) {
        console.warn("[shift] could not settle this phone's drawer pay-outs", error);
        return { kind: "blocked", reason: SETTLE_FAILED_TEXT };
      }
    }
    // Re-read this drawer's moves first: a pickup recorded on another
    // tablet since this screen loaded would otherwise read as a shortage.
    let fresh: DrawerExpectationRead;
    let freshMoves: Awaited<ReturnType<typeof listCashMoves>>;
    try {
      freshMoves = await listCashMoves(tenantId, [shift.id]);
      fresh = expectDrawer(shift, { ...sources, moves: freshMoves, nowMs: Date.now() });
    } catch (error) {
      return { kind: "blocked", reason: errorText(error) };
    }
    if (fresh.state !== "ready") {
      return { kind: "blocked", reason: fresh.state === "unavailable" ? fresh.reason : "Settlement history is still loading. Try again in a moment." };
    }
    const rec = fresh.value.reconciliation;
    const final: ShiftReconciliation = { ...rec, ...judgeCount(rec.expectedInDrawer, rec.floatToKeep, counted) };
    const review = closeReview({
      shift,
      isMine: shift.id === myShift?.id,
      cashSales: fresh.value.summary.cashTotal,
      moves: freshMoves,
      links: await readLinks(tenantId, freshMoves),
      reconciliation: final,
      counted,
    });
    return { kind: "ready", pending: { shift, expectedInDrawer: rec.expectedInDrawer, counted, review, notice: null }, refused };
  };

  const handleCount = (counted: number) =>
    runExclusive(async () => {
      if (refuseInDemo() || !tenantId || !countTarget) return;
      const prepared = await prepareClose(countTarget.shift, counted);
      if (prepared.kind === "blocked") {
        alertNotReady(prepared.reason, () => void handleCount(counted));
        return;
      }
      setCountTarget(null);
      setPendingClose(prepared.pending);
    });

  const handleEndShift = () =>
    runExclusive(async () => {
      if (refuseInDemo() || !tenantId || !pendingClose) return;
      // The sheet may have sat open while another tablet moved cash: read the
      // drawer again rather than write the figure frozen at the count.
      const prepared = await prepareClose(pendingClose.shift, pendingClose.counted);
      if (prepared.kind === "blocked") {
        alertNotReady(prepared.reason, () => void handleEndShift());
        return;
      }
      // A pay-out the store did not take is cash that left without a record:
      // the cashier sends it again or removes it on this sheet first.
      if (prepared.refused > 0) {
        setPendingClose({ ...prepared.pending, notice: REFUSED_BLOCKS_CLOSE });
        return;
      }
      if (hasDrawerChanged(pendingClose.expectedInDrawer, prepared.pending.expectedInDrawer)) {
        setPendingClose({ ...prepared.pending, notice: DRAWER_CHANGED_NOTICE });
        return;
      }
      const { shift, expectedInDrawer, counted, review } = prepared.pending;
      try {
        await closeShift(tenantId, shift.id, {
          closingCount: counted,
          // Read just now and unchanged since the sheet showed it; see shift-service.ts.
          expectedCash: expectedInDrawer,
          note: null,
          closedByName: await readStaffName(),
        });
        await finishClose(review);
      } catch (error) {
        // A timed-out close may still have landed. Only a successful read that
        // no longer finds THIS shift open counts as closed — a failed read is
        // not evidence either way.
        const hasLanded = await isShiftStillOpen(tenantId, shift.id)
          .then((open) => !open)
          .catch(() => false);
        if (hasLanded) {
          await finishClose(review);
          return;
        }
        Alert.alert("Could not end the shift", errorText(error));
      }
    });

  const openExpenseSheet = (scope: ExpenseSheetScope) => {
    if (refuseInDemo()) return;
    setMoveTarget(null);
    setExpenseScope(scope);
  };

  // What that drawer should hold, less what this phone already paid out of it and has not synced.
  const openFloorExpense = (row: FloorRow) => {
    if (refuseInDemo()) return;
    const ready = row.expectation.state === "ready" ? row.expectation.value.reconciliation : null;
    const source = floorDrawerSource(row.shift, {
      isMine: row.isMine,
      expectedInDrawer: ready ? ready.expectedInDrawer : null,
      pendingCents: drawerExpenses.pendingFor(row.shift.id).cents,
    });
    setMoveTarget(null);
    setFloorExpense(drawerModeFor(source));
  };

  // The register's "Pay out": open "Pay from the drawer" once the drawer is known.
  // The parent may hand a new callback every render: read it from a ref so the
  // request is acted on once, not again on each render before it is cleared.
  const onPayOutHandledRef = useRef(onPayOutHandled);
  useEffect(() => {
    onPayOutHandledRef.current = onPayOutHandled;
  }, [onPayOutHandled]);
  const hasHandledPayOut = useRef(false);
  useEffect(() => {
    if (!isPayOutRequested) {
      hasHandledPayOut.current = false;
      return;
    }
    if (hasHandledPayOut.current || !floor.isLoaded) return;
    // Wait only while the categories are still loading; once they failed (or
    // the store has none) the request is cleared, never left to pop later.
    if (myShift && !drawerExpenses.isReady && !haveCategoriesSettled) return;
    hasHandledPayOut.current = true;
    if (!myShift) {
      setPayOutHint(PAY_OUT_NEEDS_SHIFT);
    } else if (drawerExpenses.isReady && !useAuthStore.getState().isDemo) {
      setMoveTarget(null);
      setExpenseScope("spend");
    }
    onPayOutHandledRef.current?.();
  }, [isPayOutRequested, floor.isLoaded, myShift, drawerExpenses.isReady, haveCategoriesSettled]);

  const myPending = myShift ? drawerExpenses.pendingFor(myShift.id) : { cents: 0, count: 0, waiting: 0 };
  // Refused pay-outs are not "waiting": they are shown on their own, with Try again / Remove.
  const myRefused = myShift ? drawerExpenses.refusedFor(myShift.id) : [];
  const pendingLine =
    myPending.count > 0
      ? `${myPending.count} ${myPending.count === 1 ? "expense" : "expenses"} waiting to sync · −${formatCentsPeso(myPending.cents)} already out of the drawer`
      : null;
  const myReady = myExpectation?.state === "ready" ? myExpectation.value.reconciliation : null;
  // What the drawer should hold now, less what this phone paid out and has not synced yet.
  const availableCents = myReady ? Math.round(myReady.expectedInDrawer * 100) - myPending.cents : null;

  if (!floor.isLoaded) return null;

  const notice = floor.needsBranch
    ? "Choose a branch above to see its drawers."
    : floor.error && floor.drawers.length === 0
      ? `Drawers could not be loaded: ${floor.error}`
      : null;

  const isOwnMoveTarget = moveTarget !== null && moveTarget.shiftId === myShift?.id;
  // Forgotten shifts (past their business day + the store's grace) can be ended for the cashier.
  const overdue = new Map(
    overdueShifts(
      floor.openShifts,
      (iso) => Date.parse(tradingDayWindow(tradingDayOf(iso, schedule), schedule).endIso),
      cashSettings.data?.overdueGraceMinutes ?? DEFAULT_CASH_SETTINGS.overdueGraceMinutes,
      nowMs,
      userId,
    ).map((o) => [o.shift.id, o.line] as const),
  );
  // "Taken by" is asked once the store can receive cash (the receivers read
  // works only where remittances are deployed); otherwise the plain pickup.
  // The one person who can't take the cash is the cashier on THAT drawer (the
  // server refuses them, record_cash_pickup), not whoever holds this phone: a
  // manager collecting from Ana's drawer may take it themselves.
  const moveCashierId =
    (moveTarget ? (floor.openShifts.find((shift) => shift.id === moveTarget.shiftId) ?? (myShift?.id === moveTarget.shiftId ? myShift : null)) : null)
      ?.staffUserId ?? userId;
  const pickupReceivers: PickupReceiver[] | undefined = receiversRead.data
    ? toRemitReceivers(receiversRead.data, moveCashierId, nowMs).map((r) => ({ userId: r.userId, name: r.name, presence: r.presence ?? null }))
    : undefined;
  const freeDrawers = board.filter((slot) => slot.state === "free").map((slot) => slot.drawer);
  const showFloor = canManage && !floor.needsBranch && (floor.drawers.length > 0 || floorRows.some((row) => !row.isMine));

  return (
    <>
      {myShift && myExpectation ? (
        <MyShiftCard
          shift={myShift}
          expectation={myExpectation}
          moves={(floor.moves ?? []).filter((m) => m.shiftId === myShift.id)}
          activityLine={activityLine}
          nowMs={nowMs}
          onCashMove={() =>
            openMoveSheet(
              myShift,
              myExpectation,
              // With expenses, a pay out is always an expense or cash taken out,
              // each in its own sheet; the free-text one stays for a store
              // whose database has no expenses yet.
              drawerExpenses.isReady ? ["pay_in", "collect"] : ["pay_out", "pay_in", "collect"],
            )
          }
          onEndShift={() => void startEndShift(myShift, myExpectation)}
          isBlind={Boolean(cashSettings.data?.blindClose) && !canManage}
          businessDayNote={businessDayLine(myShift.openedAt, schedule)}
          onPayExpense={drawerExpenses.isReady ? () => openExpenseSheet("spend") : undefined}
          payoutLines={drawerExpenses.payouts ? payoutLines(drawerExpenses.payouts) : null}
          pendingLine={pendingLine}
          refusedPayouts={myRefused}
          onRetryRefused={drawerExpenses.retryRefused}
          onRemoveRefused={drawerExpenses.removeRefused}
        />
      ) : (
        <ClockInCard
          board={board}
          isBusy={busy}
          canManage={canManage}
          notice={notice}
          hint={dayClosedHint ?? payOutHint}
          onClockIn={(drawerId, floatText, extras) => void handleClockIn(drawerId, floatText, extras)}
          periods={branchPeriods}
          defaultPeriodId={periodToPreselect(branchPeriods, new Date(nowMs).toISOString(), schedule)?.id ?? null}
          onSetUpDrawers={() => router.push(CASH_SETUP_ROUTE)}
        />
      )}

      {showFloor ? (
        <DrawersOverview
          rows={floorRows}
          freeDrawers={freeDrawers}
          nowMs={nowMs}
          onCollect={(row) => openMoveSheet(row.shift, row.expectation, ["collect"])}
          // "Count & close" on someone else's drawer goes through close_shift,
          // the same counted flow as the cashier's own End shift: the old direct
          // close saved no count, filed no remittance, and is refused outright
          // on blind-count stores (CASH-01). The sheet stays only for stores
          // whose close functions are not deployed yet (startEndShift).
          onCount={(row) => void startEndShift(row.shift, row.expectation)}
          onPayExpense={drawerExpenses.isReady ? openFloorExpense : undefined}
          onManage={() => router.push(CASH_SETUP_ROUTE)}
          onEndForThem={(row) => setForceTarget(row.shift)}
          overdue={overdue}
        />
      ) : null}
      {forceTarget ? (
        <ForceCloseShiftSheet
          shift={{ id: forceTarget.id, staffName: forceTarget.staffName, drawerName: forceTarget.drawerName, openedAt: forceTarget.openedAt }}
          isOffline={isOffline}
          nowMs={nowMs}
          onDone={() => {
            setForceTarget(null);
            void floor.reload();
          }}
          onClose={() => setForceTarget(null)}
        />
      ) : null}

      {moveTarget ? (
        <CashMoveSheet
          key={moveTarget.shiftId}
          target={moveTarget}
          isBusy={busy}
          onSubmit={(move) => void handleMove(move)}
          onClose={() => setMoveTarget(null)}
          onTakeOut={isOwnMoveTarget && drawerExpenses.isReady ? () => openExpenseSheet("take_out") : undefined}
          pickupReceivers={pickupReceivers}
        />
      ) : null}
      {expenseScope && myShift ? (
        <AddExpenseSheet
          visible
          scope={expenseScope}
          mode={{
            kind: "drawer",
            shiftId: myShift.id,
            drawerName: myShift.drawerName ?? "My",
            availableCents,
          }}
          onClose={() => setExpenseScope(null)}
          onCommitted={() => {
            void floor.reload();
            void drawerExpenses.reloadPayouts();
          }}
        />
      ) : null}
      {floorExpense ? (
        <AddExpenseSheet
          visible
          mode={floorExpense}
          onClose={() => setFloorExpense(null)}
          onCommitted={() => {
            void floor.reload();
            void drawerExpenses.reloadPayouts();
          }}
        />
      ) : null}
      {countTarget ? (
        <CountDrawerSheet
          key={countTarget.shift.id}
          target={countTarget}
          isBusy={busy}
          onConfirm={(counted) => void handleCount(counted)}
          onClose={() => setCountTarget(null)}
        />
      ) : null}
      {pendingClose ? (
        <CloseShiftSheet
          key={pendingClose.shift.id}
          review={pendingClose.review}
          notice={pendingClose.notice}
          categories={categoryIndex}
          isBusy={busy}
          onEnd={() => void handleEndShift()}
          onClose={() => setPendingClose(null)}
          refusedPayouts={pendingClose.shift.id === myShift?.id ? myRefused : undefined}
          onRetryRefused={drawerExpenses.retryRefused}
          onRemoveRefused={drawerExpenses.removeRefused}
          onOpenExpenses={
            canOpenExpenses
              ? () => {
                  setPendingClose(null);
                  router.push(DRAWER_EXPENSES_ROUTE as never);
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}
