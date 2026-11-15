import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { View, StyleSheet, Alert, RefreshControl, type ListRenderItem, type TextInput } from "react-native";
import { FunctionReference } from "convex/server";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeQuery } from "../../lib/hooks";
import { filterOrdersToScope } from "../../lib/branch-scope";
import {
  ORDER_BRANCH_FILTER_ALL,
  ORDER_BRANCH_FILTER_UNASSIGNED,
  filterOrdersToBranchFilter,
  hasUnassignedOrders,
  listOrderBranchPills,
  resolveOrderViewOutlet,
} from "../../lib/order-branch-filter";
import { useAccountBranchScope, useBranchScope } from "../../lib/use-branch-scope";
import { useOutlets } from "../../lib/use-outlets";
import { colors, spacing } from "../../theme/colors";
import { LoadingState } from "../../components/LoadingState";
import { ErrorState } from "../../components/ErrorState";
import { EmptyState } from "../../components/EmptyState";
import { OrderListRow, type OrderListRowOrder } from "../../components/OrderListRow";
import {
  OrderSearchRow,
  OrderStatusPills,
  type SortOrder,
  type StatusFilterOption,
} from "../../components/OrderFilterBar";
import { CollapsingHeaderList, DOCKED_SEARCH_CLEARANCE } from "../../components/CollapsingHeaderList";
import { useScreenTopInset } from "../../lib/use-screen-top-inset";
import { ReportPeriodBar } from "../../components/ReportPeriodBar";
import {
  defaultSelection,
  describeSelection,
  resolveReportWindow,
  supportsBoundedWindow,
  type ReportSelection,
} from "../../lib/report-window";
import { useTradingDay } from "../../lib/business-day/use-trading-day";
import {
  datedOrdersArgs,
  orderHistoryCapNotice,
  orderExportStart,
  orderHistoryExportFileName,
  orderHistoryQuickPicks,
} from "../../lib/orders-history";
import { useRefRoute } from "../../lib/hooks";
import { resolveItemSummaryAccess } from "../../lib/reports/item-summary";
import { OrderHistoryViewSwitch, type OrderHistoryView } from "../../components/order-history/OrderHistoryViewSwitch";
import { OrderHistorySummary } from "../../components/order-history/OrderHistorySummary";
import { OrderHistoryNotice } from "../../components/order-history/OrderHistoryNotice";

/** What the picker opens on when the screen is still showing the live queue. */
const LIVE_QUEUE_SELECTION = defaultSelection(1);
import { TickerProvider } from "../../components/TickerProvider";
import { useAuthStore } from "../../stores/auth-store";
import { DEMO_READONLY_MESSAGE } from "../../lib/demo";
import { syncStockForStatusChange } from "../../lib/order-cancel-stock";
import {
  markPaidAfterHandover,
  planOrderStatusChange,
} from "../../lib/order-status-change";
import { hasPermission } from "../../lib/staff-permissions";
import { pushConfirmedOrderToLoyverse } from "../../lib/loyverse-confirm";
import { ScreenHeader } from "../../components/ScreenHeader";
import { CancelReasonSheet, type CancelReasonChoice } from "../../components/order/CancelReasonSheet";
import { withOrderEventReason, type OrderEventReason } from "../../lib/order-cancel-reason";
import { formatDailyOrderNumber } from "../../lib/order-number";
import { IconButton } from "../../components/IconButton";
import { SubScreenLinks } from "../../components/SubScreenLinks";
import { ExportSheet } from "../../components/ExportSheet";
import { SCREEN_EXPORT_SHEETS, exportHref } from "../../lib/export/export-routes";
import { useCanOpenExport } from "../../lib/export/use-can-open-export";
import { runOrdersExport } from "../../lib/export/run-export";
import { formatExportDay } from "../../lib/export/dates";
import type { ExportOrderItemInput } from "../../lib/export/orders-export";
import type { DateRangePreset } from "../../lib/product-analytics-filters";
import { refreshWithMinSpinner } from "../../lib/query/pull-to-refresh";
import { useOptimisticOrderCache } from "../../lib/query/optimistic-order-status";
import {
  claimOrderBusy,
  releaseOrderBusy,
  resolveExportSource,
  resolveListAdvance,
} from "../../lib/orders-list-actions";
import { useOrderCustomers } from "../../lib/query/use-order-customers";
import { describeOrderCustomerBadge, type OrderCustomerBadge } from "../../lib/loyalty/order-customers";
import { describeOrderChat, isSameOrderChatBadge, type OrderChatBadge } from "../../lib/messenger-chat/chat";
import { useCanReadChats, useChatOrderRecords, useOrderChats, useUnreadChats } from "../../lib/messenger-chat/use-chats";
import { useIsScreenFocused } from "../../lib/query/use-screen-focus";
import type { OfflineOrderFields } from "../../lib/offline/offline-order-view";
import { CHATS_HREF } from "../../lib/navigation";
import { useOfflineOrderList, useOfflineOrderMutation } from "../../lib/offline/use-offline-orders";
import { isQueuedOrderWrite } from "../../lib/offline/write-order-change";
import { OfflineOrdersNotice } from "../../components/OfflineOrdersNotice";

const getOrdersRef = "orders:getOrders" as unknown as FunctionReference<"query">;
const getAllOrderItemsRef = "orders:getAllOrderItems" as unknown as FunctionReference<"query">;
const updateOrderStatusRef = "orders:updateOrderStatus" as unknown as FunctionReference<"mutation">;
const updatePaymentStatusRef =
  "orders:updatePaymentStatus" as unknown as FunctionReference<"mutation">;

/** Same bounded page the analytics reads use — getOrders defaults to 50. */
const EXPORT_FETCH_LIMIT = 2000;

type OrderStatus = "pending" | "confirmed" | "preparing" | "ready" | "delivered" | "cancelled";
type FilterKey = OrderStatus | "all";

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  pending: "confirmed",
  confirmed: "preparing",
  preparing: "ready",
  ready: "delivered",
};

const STATUS_FILTERS: FilterKey[] = [
  "all",
  "pending",
  "confirmed",
  "preparing",
  "ready",
  "delivered",
  "cancelled",
];

interface ConvexOrder extends OrderListRowOrder {
  customerContact: string;
  status: OrderStatus;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

const keyExtractor = (order: ConvexOrder) => order._id;

/** The branch a printed summary names: the pill being viewed, else the account's own branch. */
function resolveViewedBranchName(
  viewOutletId: string | null,
  outlets: readonly { id: string; name: string }[],
  accountOutletName: string | undefined,
): string | undefined {
  if (viewOutletId === ORDER_BRANCH_FILTER_UNASSIGNED) return "Unassigned orders";
  if (viewOutletId) return outlets.find((outlet) => outlet.id === viewOutletId)?.name ?? accountOutletName;
  return accountOutletName;
}

export default function OrdersScreen() {
  const params = useLocalSearchParams<{ status?: string }>();
  const [filter, setFilter] = useState<FilterKey>(
    STATUS_FILTERS.includes(params.status as FilterKey) ? (params.status as FilterKey) : "all"
  );
  const [sort, setSort] = useState<SortOrder>("newest");
  // Cancelling is the `orders` grant's authority; the database refuses it for
  // anyone else (orders_client_status_guard), so the rows must not offer it.
  const mayCancelOrders = useAuthStore((s) =>
    hasPermission({ role: s.role, isOwner: s.isOwner, permissions: s.permissions }, "orders"),
  );
  const [branchFilter, setBranchFilter] = useState<string>(ORDER_BRANCH_FILTER_ALL);
  const [search, setSearch] = useState("");
  // Focused by the docked search button once the header has scrolled away.
  const searchInputRef = useRef<TextInput>(null);
  const topInset = useScreenTopInset();
  // Absent means the live queue — the tab's normal job. A selection turns the
  // screen into "the orders of these days", which needs a windowed fetch: the
  // queue is a most-recent-N page and would have nothing from a past day in it.
  const [dateSelection, setDateSelection] = useState<ReportSelection | null>(null);
  // Picked days are the store's business days (a 4 AM store's Friday runs to Sat 3:59 AM).
  // The anchor moves at the cutoff, so "Today" is still today on a tab mounted last night.
  const { schedule, anchorMs: nowMs } = useTradingDay();
  const quickPicks = useMemo(() => orderHistoryQuickPicks(nowMs, schedule), [nowMs, schedule]);
  // Orders | Item summary — only offered once days are picked (OrderHistoryViewSwitch).
  const [historyView, setHistoryView] = useState<OrderHistoryView>("orders");
  const ordersRoute = useRefRoute(String(getOrdersRef));
  const convexSchemaVersion = useAuthStore((s) => s.convexSchemaVersion);
  const canBoundOrders = supportsBoundedWindow(ordersRoute, convexSchemaVersion);
  const role = useAuthStore((s) => s.role);
  const isOwner = useAuthStore((s) => s.isOwner);
  const permissions = useAuthStore((s) => s.permissions);
  const permissionHolder = useMemo(() => ({ role, isOwner, permissions }), [role, isOwner, permissions]);
  const accountOutletName = useAuthStore((s) => s.outletName) ?? undefined;
  const [refreshing, setRefreshing] = useState(false);

  // Deep link from the dashboard pipeline (`/orders?status=preparing`). The tab
  // stays mounted, so sync the filter whenever the param changes.
  useEffect(() => {
    if (params.status && STATUS_FILTERS.includes(params.status as FilterKey)) {
      setFilter(params.status as FilterKey);
    }
  }, [params.status]);

  const scope = useBranchScope();
  const accountScope = useAccountBranchScope();
  const { outlets } = useOutlets();

  // The queue is a most-recent-N page, so the branch being looked at is asked
  // of the backend rather than cut out of a store-wide page: otherwise every
  // branch shares the same 50 orders and a quiet one shows two.
  const viewOutletId = resolveOrderViewOutlet(accountScope, scope, branchFilter);

  // Fetch the recent queue once, then filter/search/sort on the client so
  // every status pill can show a live count without extra round-trips.
  // A picked period is a report: the whole window, up to the windowed cap.
  const dateWindow = useMemo(
    () => (dateSelection ? resolveReportWindow(dateSelection, nowMs, schedule) : null),
    [dateSelection, nowMs, schedule],
  );
  const dateArgs = dateWindow ? datedOrdersArgs(dateWindow, canBoundOrders) : null;
  const viewArgs = viewOutletId ? { viewOutletId } : {};
  const ordersResult = useSafeQuery<ConvexOrder[]>(
    getOrdersRef,
    dateArgs ? { ...dateArgs, ...viewArgs } : viewArgs
  );
  const capNotice = dateArgs ? orderHistoryCapNotice(ordersResult.data?.length, dateArgs.limit) : null;
  // Sales rung up and changes made while offline are part of the queue too;
  // the live queue is also kept on the device for a launch with no signal.
  const offlineWindow = dateWindow;
  const {
    data: mergedOrders,
    isLoading,
    error,
    refetch: refetchOrders,
    isOffline,
    savedAt,
  } = useOfflineOrderList(ordersResult, {
    // Saved per branch, so a launch with no signal never shows one branch's
    // queue under "All branches".
    snapshotName: dateSelection
      ? null
      : viewOutletId
        ? `orders:getOrders@${viewOutletId}`
        : "orders:getOrders",
    window: offlineWindow,
  });
  const orders = mergedOrders as ConvexOrder[] | undefined;

  // Export state. The deeper reads (a 2000-order page plus every line item)
  // are mounted only while the sheet is open, so the queue screen itself
  // never pays for them. With days picked, the export IS that period: the
  // dated list already holds its orders, so only their line items are read.
  // Stores on the main database export from the Export screen (the server's file: every order of the
  // dates, with cashier, shift and payments); every other store keeps the file built on this phone.
  const hasServerExport = useCanOpenExport();
  const [isExportOpen, setExportOpen] = useState(false);
  const [isExporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const { data: deepExportOrders, refetch: refetchExportOrders } = useSafeQuery<ConvexOrder[]>(
    getOrdersRef,
    isExportOpen && !dateSelection ? { limit: EXPORT_FETCH_LIMIT } : "skip"
  );
  const exportOrders = dateSelection ? ordersResult.data : deepExportOrders;
  const { data: exportItems, refetch: refetchExportItems } = useSafeQuery<ExportOrderItemInput[]>(
    getAllOrderItemsRef,
    isExportOpen && exportOrders !== undefined
      ? { orderIds: exportOrders.map((order) => order._id) }
      : "skip"
  );
  const updateStatus = useOfflineOrderMutation(updateOrderStatusRef);
  const updatePaymentStatus = useOfflineOrderMutation(updatePaymentStatusRef);
  const { patchOrderStatus } = useOptimisticOrderCache();


  // A branch account sees only its own branch's orders. Filtering here — before
  // the counts, search and sort are computed — keeps the status pill counts
  // describing the same list the merchant is looking at.
  const scopedOrders = useMemo(
    () => filterOrdersToScope(scope, orders) as ConvexOrder[],
    [scope, orders],
  );

  /**
   * Branch pills, offered only to an account that can see the whole store — a
   * branch account is already looking at one branch and has nothing to narrow.
   * "Unassigned" appears only when such orders exist, so a merchant whose
   * attribution is healthy is not shown an empty question.
   */
  //
  // Only the pill being shown carries a count: the list holds that pill's own
  // page, so any other pill's count would be a share of the wrong page.
  const branchFilters: StatusFilterOption[] = useMemo(() => {
    if (scope.kind !== "all") return [];
    const options = listOrderBranchPills(outlets, scopedOrders);
    if (options.length === 0) return [];

    const countIfActive = (key: string) =>
      key === branchFilter ? scopedOrders.length : undefined;

    const rows: StatusFilterOption[] = [
      {
        key: ORDER_BRANCH_FILTER_ALL,
        label: "All branches",
        count: countIfActive(ORDER_BRANCH_FILTER_ALL),
      },
      ...options.map((option) => ({
        key: option.id,
        label: option.name,
        count: countIfActive(option.id),
      })),
    ];

    if (hasUnassignedOrders(scopedOrders) || branchFilter === ORDER_BRANCH_FILTER_UNASSIGNED) {
      rows.push({
        key: ORDER_BRANCH_FILTER_UNASSIGNED,
        label: "Unassigned",
        count: countIfActive(ORDER_BRANCH_FILTER_UNASSIGNED),
      });
    }

    return rows;
  }, [scope.kind, outlets, scopedOrders, branchFilter]);

  // A branch pill the merchant can no longer see must not keep hiding orders.
  const isBranchFilterOffered = branchFilters.some((row) => row.key === branchFilter);
  const activeBranchFilter = isBranchFilterOffered ? branchFilter : ORDER_BRANCH_FILTER_ALL;

  // The pick also decides what is fetched, so a withdrawn pill must be dropped,
  // not just drawn as "All branches" over that branch's page.
  useEffect(() => {
    if (branchFilter !== ORDER_BRANCH_FILTER_ALL && !isBranchFilterOffered) {
      setBranchFilter(ORDER_BRANCH_FILTER_ALL);
    }
  }, [branchFilter, isBranchFilterOffered]);

  // Narrowed BEFORE the status counts are computed, so the pill counts always
  // describe the same list the merchant is looking at.
  const allOrders = useMemo(
    () => filterOrdersToBranchFilter(activeBranchFilter, scopedOrders),
    [activeBranchFilter, scopedOrders],
  );

  // Known customers on this queue — a member's card, the stamp an order
  // earned, a regular. Asked for the whole queue, not the filtered view, so
  // typing in the search box never re-reads.
  const { byOrderId: orderCustomers, refetch: refetchOrderCustomers } = useOrderCustomers(allOrders);
  const customerBadges = useMemo(() => {
    const badges = new Map<string, OrderCustomerBadge>();
    for (const [orderId, customer] of orderCustomers) {
      badges.set(orderId, describeOrderCustomerBadge(customer));
    }
    return badges;
  }, [orderCustomers]);

  // The Messenger side of an order: the customer's photo, a chip, and whether
  // they wrote after ordering. Asked for the whole queue, like the badges above.
  const { canRead: canReadChats } = useCanReadChats();
  // Chats are read on a timer only while Orders is the screen in view (the tab stays mounted).
  const isOrdersOnScreen = useIsScreenFocused();
  const { byOrderId: orderChats, refetch: refetchOrderChats } = useOrderChats(allOrders, { isLive: isOrdersOnScreen });
  // Orders staff rang up for a chat: whether the customer confirmed yet.
  const {
    byOrderId: chatOrderRecords,
    knownOrderIds: knownChatOrderIds,
    refetch: refetchChatOrders,
  } = useChatOrderRecords(allOrders, { isLive: isOrdersOnScreen });
  // A poll hands back a new order list; a row whose chip did not change keeps
  // the badge object it had, so the memoised card does not redraw.
  const previousChatBadges = useRef<ReadonlyMap<string, OrderChatBadge>>(new Map());
  const chatBadges = useMemo(() => {
    const badges = new Map<string, OrderChatBadge>();
    for (const order of allOrders) {
      const badge = describeOrderChat(
        { customerName: order.customerName, customerData: order.customerData, createdAt: order._creationTime, status: order.status },
        orderChats.get(order._id),
      );
      if (!badge) continue;
      // Known = the read asked about it; a sale still on this phone is known too
      // (the server cannot have a row for it), so it says "Saved on this phone".
      if (knownChatOrderIds.has(order._id) || (order as OfflineOrderFields).offlineSync) {
        badge.chatOrder = chatOrderRecords.get(order._id) ?? null;
      }
      const previous = previousChatBadges.current.get(order._id);
      badges.set(order._id, previous && isSameOrderChatBadge(previous, badge) ? previous : badge);
    }
    previousChatBadges.current = badges;
    return badges;
  }, [allOrders, orderChats, chatOrderRecords, knownChatOrderIds]);
  // The Chats badge: chats with a customer message nobody on the team has read
  // (the whole store, not only today's orders; taps like "Confirm order" don't count).
  const { count: unreadChatCount, refetch: refetchUnreadChats } = useUnreadChats({ isLive: isOrdersOnScreen && canReadChats });

  // Pull-to-refresh re-reads every query this screen holds (the export reads
  // are no-ops while the sheet is closed).
  const onRefresh = useCallback(
    () =>
      refreshWithMinSpinner(
        [refetchOrders, refetchExportOrders, refetchExportItems, refetchOrderCustomers, refetchOrderChats, refetchChatOrders, refetchUnreadChats],
        setRefreshing,
      ),
    [refetchOrders, refetchExportOrders, refetchExportItems, refetchOrderCustomers, refetchOrderChats, refetchChatOrders, refetchUnreadChats]
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: allOrders.length };
    for (const order of allOrders) {
      map[order.status] = (map[order.status] ?? 0) + 1;
    }
    return map;
  }, [allOrders]);

  const filterOptions = useMemo<StatusFilterOption[]>(
    () =>
      STATUS_FILTERS.map((key) => ({
        key,
        label: key === "all" ? "All" : capitalize(key),
        count: counts[key] ?? 0,
      })),
    [counts],
  );

  const visibleOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = allOrders.filter((order) => {
      if (filter !== "all" && order.status !== filter) return false;
      if (!query) return true;
      return (
        order.customerName.toLowerCase().includes(query) ||
        (order.customerContact ?? "").toLowerCase().includes(query)
      );
    });
    return filtered.sort((a, b) =>
      sort === "newest" ? b._creationTime - a._creationTime : a._creationTime - b._creationTime
    );
  }, [allOrders, filter, search, sort]);

  // Orders with a status change in flight. The ref is the gate — two taps in
  // one frame both read the same rendered state — and the state is what the
  // rows render from.
  const busyRef = useRef<ReadonlySet<string>>(new Set());
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(busyRef.current);
  const setBusy = useCallback((next: ReadonlySet<string>) => {
    busyRef.current = next;
    setBusyIds(next);
  }, []);

  const handleUpdateStatus = useCallback(
    async (order: ConvexOrder, newStatus: OrderStatus, why?: OrderEventReason): Promise<boolean> => {
      const orderId = order._id;
      if (useAuthStore.getState().isDemo) {
        Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
        return false;
      }
      const plan = planOrderStatusChange(order, newStatus);
      if (!plan.allowed) {
        Alert.alert("Cannot update order", plan.reason ?? "This change is not allowed.");
        return false;
      }

      const claim = claimOrderBusy(busyRef.current, orderId);
      if (!claim.isClaimed) return false;
      setBusy(claim.busy);

      // The row moves at once; a failed write puts it back.
      const rollback = patchOrderStatus(orderId, newStatus);
      try {
        const previousStatus = order.status;
        const written = await updateStatus(
          withOrderEventReason({ orderId, status: newStatus }, why ?? { reason: null, note: null }),
          { previousStatus },
        );
        // Handing the order over is taking the money for it.
        if (plan.shouldMarkPaid) {
          await markPaidAfterHandover(updatePaymentStatus, orderId);
        }
        // Kept on the device: the replay restores stock and pushes to
        // Loyverse once the change reaches the server (sync-order-edits.ts).
        if (isQueuedOrderWrite(written)) return true;
        // Put the ingredients back on a cancel (or spend them again when an
        // order leaves `cancelled`) — the shared side-effect every status
        // screen runs. Retries in the background and never throws, so a stock
        // write cannot make an order un-cancellable from the queue.
        void syncStockForStatusChange({ orderId: String(orderId), newStatus, previousStatus });

        // Push the confirmed order into Loyverse — the same shared side-effect
        // the detail screen runs. Only the id travels: this list holds no line
        // items, so the server reads them back out of the order backend.
        if (newStatus === "confirmed") {
          await pushConfirmedOrderToLoyverse(String(orderId));
        }

        // The confirmation receipt prints from GlobalReceiptAutoPrint, which
        // watches the status transition and holds the line items this list
        // does not — no more "open the order to print it" detour.
        return true;
      } catch (err) {
        rollback();
        Alert.alert("Error", err instanceof Error ? err.message : "Failed to update order status");
        return false;
      } finally {
        setBusy(releaseOrderBusy(busyRef.current, orderId));
      }
    },
    [patchOrderStatus, setBusy, updateStatus, updatePaymentStatus],
  );

  const handleExport = async (preset: DateRangePreset) => {
    // Prefer the deep export page; fall back to the queue's own page so the
    // button still works while the bigger read is in flight — reporting the
    // fallback's coverage against the rows it really holds.
    const source = resolveExportSource(exportOrders, orders, dateArgs ? dateArgs.limit : EXPORT_FETCH_LIMIT);
    const fetched = filterOrdersToScope(scope, source.orders) as ConvexOrder[];
    setExporting(true);
    setExportError(null);
    try {
      const coverage = await runOrdersExport({
        orders: fetched,
        items: exportItems ?? [],
        preset,
        status: filter === "all" ? undefined : filter,
        nowMs: Date.now(),
        fetchLimit: source.fetchLimit,
        // A picked period exports exactly those business days.
        ...(dateWindow && dateSelection
          ? { window: dateWindow, fileName: orderHistoryExportFileName(dateSelection) ?? undefined }
          : {}),
      });
      setExportOpen(false);
      if (!coverage.isComplete) {
        Alert.alert(
          "Export shared",
          `The file includes orders since ${formatExportDay(coverage.effectiveStartMs)} only — older orders exceed the fetch limit.`
        );
      }
    } catch (e: unknown) {
      setExportError(e instanceof Error ? e.message : "Export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const handleOpen = useCallback((orderId: string) => {
    router.push(`/(main)/order/${orderId}`);
  }, []);

  // The next status is read from the order's current one, so the row never
  // has to hold the transition table.
  // Confirming or handing over an UNPAID order asks about the money first,
  // which needs the order screen (its payment details and the collect sheet),
  // so those open the order with the question already on screen.
  const handleAdvance = useCallback(
    (orderId: string) => {
      const order = allOrders.find((candidate) => candidate._id === orderId);
      const nextStatus = order ? NEXT_STATUS[order.status] : undefined;
      if (!order || !nextStatus) return;
      const route = resolveListAdvance(order, nextStatus);
      if (route.kind === "open") {
        router.push(`/(main)/order/${orderId}?intent=${route.intent}`);
        return;
      }
      void handleUpdateStatus(order, nextStatus);
    },
    [allOrders, handleUpdateStatus],
  );

  // Cancelling asks why first; the reason is what Store Activity shows.
  const [cancelTarget, setCancelTarget] = useState<ConvexOrder | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const confirmCancel = useCallback((order: ConvexOrder) => setCancelTarget(order), []);
  const handleCancelWithReason = useCallback(
    async (choice: CancelReasonChoice) => {
      if (!cancelTarget) return;
      setIsCancelling(true);
      const isDone = await handleUpdateStatus(cancelTarget, "cancelled", choice);
      setIsCancelling(false);
      if (isDone) setCancelTarget(null);
    },
    [cancelTarget, handleUpdateStatus],
  );

  const renderItem = useCallback<ListRenderItem<ConvexOrder>>(
    ({ item: order }) => {
      const nextStatus = NEXT_STATUS[order.status];
      return (
        <OrderListRow
          order={order}
          nextStatusLabel={nextStatus ? capitalize(nextStatus) : undefined}
          isBusy={busyIds.has(order._id)}
          customerBadge={customerBadges.get(order._id)}
          chat={chatBadges.get(order._id)}
          mayCancelOrders={mayCancelOrders}
          onOpen={handleOpen}
          onAdvance={handleAdvance}
          onCancel={confirmCancel}
        />
      );
    },
    [busyIds, customerBadges, chatBadges, mayCancelOrders, handleOpen, handleAdvance, confirmCancel],
  );

  const listEmpty = error ? (
    <ErrorState message={error} onRetry={() => void refetchOrders()} />
  ) : isLoading ? (
    <LoadingState message="Loading orders..." />
  ) : (
    <EmptyState message={search ? "No orders match your search" : "No orders found"} />
  );

  // The summary needs `reports` and picked days; anything else falls back to the list.
  const summaryAccess = resolveItemSummaryAccess({
    holder: permissionHolder,
    route: ordersRoute,
    isDated: dateSelection !== null,
  });
  const isSummaryShown = historyView === "summary" && summaryAccess !== "hidden";
  const viewedBranchName = resolveViewedBranchName(viewOutletId, outlets, accountOutletName);

  const header = (
    <>
      <ScreenHeader
        title="Orders"
        subtitle={
          isSummaryShown && dateSelection
            ? describeSelection(dateSelection, nowMs, schedule)
            : isLoading
              ? undefined
              : `${visibleOrders.length} shown`
        }
        ignoreTopInset
        style={styles.header}
        actions={
          <>
            {/* Kitchen and Schedule hang under Orders (lib/subscreen-links.ts). */}
            <SubScreenLinks parent="orders" variant="actions" />
            {/* Messenger conversations; the count is chats with a customer message nobody has read. */}
            {canReadChats ? (
              <IconButton
                icon="message"
                label="Chats"
                badge={unreadChatCount}
                onPress={() => router.push(CHATS_HREF)}
              />
            ) : null}
            <IconButton
              icon="export"
              label="Export"
              onPress={() => {
                if (hasServerExport) {
                  router.push(exportHref(SCREEN_EXPORT_SHEETS.orders, orderExportStart(dateSelection)) as never);
                  return;
                }
                setExportError(null);
                setExportOpen(true);
              }}
            />
          </>
        }
      />

      {isSummaryShown ? null : (
        <OrderSearchRow
          inputRef={searchInputRef}
          sort={sort}
          onSortToggle={() => setSort((s) => (s === "newest" ? "oldest" : "newest"))}
          search={search}
          onSearchChange={setSearch}
        />
      )}

      <View style={styles.period}>
        <ReportPeriodBar
          selection={dateSelection ?? LIVE_QUEUE_SELECTION}
          presets={[]}
          quickPicks={quickPicks}
          customLabel="Custom"
          nowMs={nowMs}
          schedule={schedule}
          onChange={setDateSelection}
          onClear={() => setDateSelection(null)}
          clearLabel="Live queue"
          style={styles.periodRow}
        />
        <OrderHistoryViewSwitch
          holder={permissionHolder}
          route={ordersRoute}
          isDated={dateSelection !== null}
          view={isSummaryShown ? "summary" : "orders"}
          onChange={setHistoryView}
        />
      </View>

      {isSummaryShown ? null : <OrderHistoryNotice message={capNotice} />}
      <OfflineOrdersNotice isOffline={isOffline} savedAt={savedAt} />
    </>
  );

  // Docks under the status bar once the header above has scrolled away.
  const toolbar = (
    <View style={styles.toolbar}>
      <OrderStatusPills
        filters={filterOptions}
        activeFilter={filter}
        onFilterChange={(key) => setFilter(key as FilterKey)}
        branchFilters={branchFilters}
        activeBranchFilter={activeBranchFilter}
        onBranchFilterChange={setBranchFilter}
        trailingInset={DOCKED_SEARCH_CLEARANCE}
      />
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: topInset }]}>
      {isSummaryShown && dateSelection ? (
        <OrderHistorySummary
          header={header}
          selection={dateSelection}
          nowMs={nowMs}
          schedule={schedule}
          // A branch account always reads its own branch.
          outletFilter={accountScope.kind === "branch" ? accountScope.outletId : viewOutletId}
          branchName={viewedBranchName}
          route={ordersRoute}
        />
      ) : (
      // One clock for every card's age and urgency accent, so a tick redraws
      // the cards and not the list.
      <TickerProvider>
        <CollapsingHeaderList
          style={styles.list}
          contentContainerStyle={styles.listContent}
          itemStyle={styles.item}
          header={header}
          toolbar={toolbar}
          searchInputRef={searchInputRef}
          isSearchActive={search.trim().length > 0}
          filterKey={`${filter}|${activeBranchFilter}|${sort}`}
          data={error || isLoading ? [] : visibleOrders}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          emptyComponent={listEmpty}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        />
      </TickerProvider>
      )}

      <ExportSheet
        visible={isExportOpen}
        title={filter === "all" ? "Export orders" : `Export ${filter} orders`}
        isBusy={isExporting}
        showPresets={!dateSelection}
        coverageNote={dateSelection ? `Exports ${describeSelection(dateSelection, nowMs, schedule)}.` : null}
        errorMessage={exportError}
        onExport={handleExport}
        onClose={() => setExportOpen(false)}
      />

      <CancelReasonSheet
        visible={cancelTarget !== null}
        orderLabel={cancelTarget ? formatDailyOrderNumber(cancelTarget.dailyNumber, cancelTarget._id) : null}
        isBusy={isCancelling}
        onConfirm={handleCancelWithReason}
        onClose={() => setCancelTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { paddingBottom: spacing.sm },
  period: { paddingHorizontal: spacing.xl, paddingTop: spacing.md },
  periodRow: { marginBottom: 0 },
  toolbar: { paddingVertical: spacing.sm },
  list: { flex: 1 },
  listContent: { paddingBottom: spacing.xl },
  item: { paddingHorizontal: spacing.xl },
});
