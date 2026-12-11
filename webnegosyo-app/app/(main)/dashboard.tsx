import React, { useState, useMemo, useEffect, useCallback } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { FunctionReference } from "convex/server";
import { router } from "expo-router";

import { useSafeQuery } from "../../lib/hooks";
import { filterQueueToScope, deriveStatsForScope, type StatOrderLike } from "../../lib/branch-dashboard";
import { hasLiveOrderBackend } from "../../lib/order-backend";
import { useBranchScope } from "../../lib/use-branch-scope";
import { useTabVisibilityContext } from "../../lib/use-tab-visibility-context";
import { isPortfolioAvailable } from "../../lib/portfolio-landing";
import { isTabReachable } from "../../lib/tab-visibility";
import { canReadOrders } from "../../lib/staff-permissions";
import { quickActionsFor } from "../../lib/home-quick-actions";
import { revenueDelta, todayRange, yesterdayRange } from "../../lib/home-period";
import { ordersInWindowArgs } from "../../lib/report-window";
import { useCanBoundReports } from "../../lib/use-report-window";
import { useTradingDay } from "../../lib/business-day/use-trading-day";
import { goTo, type TabAwareRouter } from "../../lib/tab-navigation";
import { refreshWithMinSpinner } from "../../lib/query/pull-to-refresh";
import { useAuthStore } from "../../stores/auth-store";
import { usePrinterStore } from "../../stores/printer-store";
import { colors, typography, spacing, radius, shadow } from "../../theme/colors";
import { LoadingState } from "../../components/LoadingState";
import { ErrorState } from "../../components/ErrorState";
import { OfflineOrdersNotice } from "../../components/OfflineOrdersNotice";
import { useOfflineRealtimeQueue } from "../../lib/offline/use-offline-orders";
import { EmptyState } from "../../components/EmptyState";
import { HeroRevenueCard } from "../../components/HeroRevenueCard";
import { QuickActions } from "../../components/QuickActions";
import { StatusPipeline } from "../../components/StatusPipeline";
import { OrderCard } from "../../components/OrderCard";
import { ScreenHeader } from "../../components/ScreenHeader";
import { NotificationBell } from "../../components/notifications/NotificationBell";
import { SectionHeader } from "../../components/SectionHeader";
import { HomeNeedsReview } from "../../components/approvals/NeedsReviewCard";
import { IconButton } from "../../components/IconButton";
import { ListRow } from "../../components/ListRow";
import { ShiftStatusStrip } from "../../components/ShiftStatusStrip";
import { RemitInboxStrip } from "../../components/remittances/RemitInboxStrip";
import { REMITTANCES_ROUTE, dayCloseHref } from "../../lib/cash-routes";
import { HomeMoneyCard } from "../../components/money/HomeMoneyCard";
import { moneyAccess } from "../../lib/expenses/money-glance";
import { canHomeReadNetSales, homeHeroTitle, homeSalesFigures, homeSalesQuery } from "../../lib/sales-report/home-sales";
import { useSalesReport } from "../../lib/sales-report/use-sales-report";
import { SubscriptionDueBanner } from "../../components/billing/SubscriptionDueBanner";

const getDashboardStatsRef = "orders:getDashboardStats" as unknown as FunctionReference<"query">;
const getDashboardStatsByPeriodRef = "orders:getDashboardStatsByPeriod" as unknown as FunctionReference<"query">;
const getRealtimeQueueRef = "orders:getRealtimeQueue" as unknown as FunctionReference<"query">;
const getOrdersRef = "orders:getOrders" as unknown as FunctionReference<"query">;

/**
 * How many recent orders a branch account pulls to re-derive its own stat
 * tiles on a backend too old to read a window. Matches the window the product-analytics screen already accepts: past
 * this many orders in the period the branch totals under-report, which is why
 * the indexed `outletId` server-side filter is the real fix.
 */
const BRANCH_STATS_ORDER_WINDOW = 2000;

/** The oldest pending orders shown on Home before "See all" takes over. */
const ATTENTION_LIMIT = 5;

interface DashboardStats {
  totalOrders: number;
  totalRevenue: number;
  avgOrderValue: number;
  statusCounts: Record<string, number>;
}

interface QueueOrder {
  _id: string;
  _creationTime: number;
  customerName: string;
  total: number;
  itemCount: number;
  orderType?: string;
  status: string;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function HeaderActions({ isConnected, canScan }: { isConnected: boolean; canScan: boolean }) {
  return (
    <>
      <NotificationBell />
      <IconButton
        icon="printer"
        label="Printer"
        dot={isConnected ? colors.success : colors.textTertiary}
        onPress={() => router.push("/(main)/printer-settings")}
      />
      {/* Every scan files or collects an order, so it needs an order grant. */}
      {canScan && (
        <IconButton icon="qr" label="Scan QR" tone="primary" onPress={() => router.push("/(main)/scan")} />
      )}
    </>
  );
}

/**
 * Home: today's money first, then the things the merchant does most, then
 * the orders that need a hand.
 *
 * It answers one question — how is today going? — and points at everything
 * else. Other periods live in Reports; other screens are a tab or a quick
 * action away. Nothing here needs the merchant to know which section a
 * screen belongs to.
 */
export default function DashboardScreen() {
  const tenantName = useAuthStore((s) => s.tenantName);
  const outletName = useAuthStore((s) => s.outletName);
  const convexUrl = useAuthStore((s) => s.convexUrl);
  const orderBackend = useAuthStore((s) => s.orderBackend);
  const isDemo = useAuthStore((s) => s.isDemo);
  const hasBackend = hasLiveOrderBackend({ convexUrl, orderBackend });
  const isConnected = usePrinterStore((s) => s.isConnected);
  const loadSaved = usePrinterStore((s) => s.loadSaved);

  const ctx = useTabVisibilityContext();
  // Home is open to every staff account, but the database hands orders only to
  // one holding an order-facing grant. Without one, a read comes back EMPTY —
  // ₱0 takings and a quiet queue — so this account is not asked to read at all
  // and is shown neither.
  const canSeeOrders = canReadOrders(ctx.caller);
  const quickActions = useMemo(() => quickActionsFor(ctx), [ctx]);
  const showBranches = isPortfolioAvailable(ctx.audience);
  // The drawer's own screen is the only place the shift can be opened or
  // closed, so an account that cannot reach it has no shift to report.
  const showShift = isTabReachable("pos-sales", ctx);
  // Money out beside money in: each row only for an account that may open it.
  const money = useMemo(() => moneyAccess(ctx, orderBackend), [ctx, orderBackend]);

  const [refreshing, setRefreshing] = useState(false);
  // Spread into a fresh literal: the query hook wants an indexable record,
  // and the interface deliberately is not one.
  //
  // Keyed to the Manila day, not to mount: Home is a tab that never unmounts,
  // so ranges computed once kept comparing against the day before yesterday
  // after midnight while the server's "today" had already rolled over.
  // Today / yesterday are the store's business days (Manila midnight with no cutoff).
  const { anchorMs, schedule } = useTradingDay();
  const canBound = useCanBoundReports();
  const yesterday = useMemo(() => ({ ...yesterdayRange(anchorMs, schedule) }), [anchorMs, schedule]);
  const today = useMemo(() => todayRange(anchorMs, schedule), [anchorMs, schedule]);

  const { data: stats, isLoading, error: statsError, refetch: refetchStats } =
    useSafeQuery<DashboardStats>(getDashboardStatsRef, canSeeOrders ? undefined : "skip");
  // Yesterday is the comparison every takings figure needs to mean anything.
  const { data: yesterdayStats, refetch: refetchYesterday } =
    useSafeQuery<DashboardStats>(getDashboardStatsByPeriodRef, canSeeOrders ? yesterday : "skip");
  // The queue keeps working offline: saved orders plus this device's sales
  // and changes (lib/offline/). Takings stay the server's figure.
  const queueResult = useSafeQuery<Record<string, QueueOrder[]>>(
    getRealtimeQueueRef,
    canSeeOrders ? undefined : "skip"
  );
  const {
    data: mergedQueue,
    error: queueError,
    refetch: refetchQueue,
    isOffline,
    savedAt,
  } = useOfflineRealtimeQueue(queueResult, "orders:getRealtimeQueue");
  const rawQueue = mergedQueue as Record<string, QueueOrder[]> | undefined;

  const scope = useBranchScope();
  const isBranchScoped = scope.kind === "branch";

  // Today's figure from the reports' one sales definition (net sales), so Home
  // and Sales never show two different "today" numbers (Koko, 2026-11-24).
  // Anyone else keeps the order-total figure, labelled "Orders total".
  const reportTenantId = useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId);
  const callerRole = useAuthStore((s) => s.role);
  const callerIsOwner = useAuthStore((s) => s.isOwner);
  const callerPermissions = useAuthStore((s) => s.permissions);
  const canReadNetSales =
    !isDemo &&
    !!reportTenantId &&
    canSeeOrders &&
    canHomeReadNetSales(orderBackend, { role: callerRole, isOwner: callerIsOwner, permissions: callerPermissions });
  const reportBranch = scope.kind === "branch" ? scope.outletId : null;
  const salesQuery = useMemo(
    () => (canReadNetSales && reportTenantId ? homeSalesQuery(reportTenantId, reportBranch) : null),
    [canReadNetSales, reportTenantId, reportBranch]
  );
  const salesReport = useSalesReport(salesQuery);
  const netSales = useMemo(
    () => homeSalesFigures(salesReport.data?.ok ? salesReport.data.payload : null),
    [salesReport.data]
  );

  // The stat tiles are aggregated inside Convex over the whole tenant, so a
  // branch account cannot use them — it would read store-wide revenue above its
  // own order list. Pull the raw orders instead and re-derive the tiles here so
  // the two always describe the same set. Store-wide accounts skip this query
  // entirely and keep using the cheaper server-side aggregate.
  const { data: scopedOrders, isLoading: scopedOrdersLoading, refetch: refetchScopedOrders } =
    useSafeQuery<StatOrderLike[]>(
      getOrdersRef,
      isBranchScoped && canSeeOrders
        ? // Yesterday and today exactly, where the backend can bound a read —
          // not the last 2000 orders filtered on the phone.
          ordersInWindowArgs(
            { startMs: yesterday.startDate, endMs: today.endDate + 1 },
            canBound,
            BRANCH_STATS_ORDER_WINDOW
          )
        : "skip"
    );

  // Pull-to-refresh re-reads every query this screen holds. On a Convex tenant
  // the reads are live subscriptions and the refetches resolve at once; the
  // spinner still shows for a beat so the gesture is acknowledged.
  const onRefresh = useCallback(
    () =>
      refreshWithMinSpinner(
        [refetchStats, refetchYesterday, refetchQueue, refetchScopedOrders, salesReport.refetch],
        setRefreshing
      ),
    [refetchStats, refetchYesterday, refetchQueue, refetchScopedOrders, salesReport.refetch]
  );

  const queue = useMemo(() => filterQueueToScope(scope, rawQueue), [scope, rawQueue]);

  const branchToday = useMemo(
    () => (isBranchScoped ? deriveStatsForScope(scope, scopedOrders, today) : null),
    [isBranchScoped, scope, scopedOrders, today]
  );
  const branchYesterday = useMemo(
    () => (isBranchScoped ? deriveStatsForScope(scope, scopedOrders, yesterday) : null),
    [isBranchScoped, scope, scopedOrders, yesterday]
  );

  const displayStats = branchToday ?? stats;
  const comparison = branchYesterday ?? yesterdayStats;
  // Offline, a missing figure stays a placeholder rather than reading ₱0.
  const isStatsLoading =
    (isOffline && !displayStats) || (isBranchScoped ? scopedOrdersLoading : isLoading);
  const delta = revenueDelta(displayStats?.totalRevenue, comparison?.totalRevenue);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  // Offline the screen still has its queue to show; the notice says why the
  // takings are missing.
  const error = isOffline || !canSeeOrders ? null : statsError || queueError;

  // Names the branch whose queue this is. A staffer moving between outlets
  // must never mistake one branch's numbers for another's.
  const subtitle = outletName ? `${getGreeting()} · ${outletName}` : getGreeting();

  const tabRouter = router as TabAwareRouter<`/(main)/${string}`>;

  const headerActions = <HeaderActions isConnected={isConnected} canScan={canSeeOrders} />;

  // An account that reads no orders has no backend question to fail on.
  if ((canSeeOrders && !hasBackend) || error) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title={tenantName ?? "Home"} subtitle={subtitle} actions={headerActions} />
        <ErrorState
          message={error ?? "This store's order backend is not configured yet. Please contact support."}
          onRetry={() => goTo(router, "/(main)/dashboard")}
        />
      </View>
    );
  }

  const pendingCount = queue?.pending?.length ?? 0;
  const confirmCount = queue?.confirmed?.length ?? 0;
  const preparingCount = queue?.preparing?.length ?? 0;
  const readyCount = queue?.ready?.length ?? 0;
  const activeCount = pendingCount + confirmCount + preparingCount + readyCount;

  // Oldest pending first — those are the orders most at risk of a wait complaint.
  const needsAttention = [...(queue?.pending ?? [])]
    .sort((a, b) => a._creationTime - b._creationTime)
    .slice(0, ATTENTION_LIMIT);

  return (
    <View style={styles.screen}>
      <ScreenHeader title={tenantName ?? "Home"} subtitle={subtitle} actions={headerActions} />
      {canSeeOrders && <OfflineOrdersNotice isOffline={isOffline} savedAt={savedAt} />}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {/* New-order alerts (ringtone + notification) are mounted once at the
            (main) tab layout via <GlobalOrderAlerts>, so they fire on every tab. */}

        {/* Owner / store-wide only; renders nothing while paid ahead. */}
        <SubscriptionDueBanner />

        {isDemo && (
          <View style={styles.demoBanner}>
            <Text style={styles.demoBannerTitle}>You&apos;re viewing a demo store</Text>
            <Text style={styles.demoBannerBody}>
              Browse real-time orders and analytics with sample data. Sign out and
              sign in with your merchant account to manage your own store.
            </Text>
          </View>
        )}

        {/* Above the takings and outside their loading gate: whether a drawer
            is open is the cashier's first question of the day, and it must not
            wait on an order query to be answered. */}
        {showShift && <ShiftStatusStrip onPress={() => goTo(tabRouter, "/(main)/pos-sales")} />}
        {/* The receiver's side: remittances to accept and shifts left open. Draws nothing otherwise. */}
        <RemitInboxStrip
          onOpenRemittances={() => router.push(REMITTANCES_ROUTE)}
          onOpenDayClose={(dayKey, outletId) => router.push(dayCloseHref(dayKey, outletId))}
        />

        {!canSeeOrders ? (
          // Only what this account can open: no takings, no queue, no ₱0.
          <>
            <HomeMoneyCard access={money} />
            <QuickActions
              actions={quickActions}
              onPress={(action) => goTo(tabRouter, action.href as `/(main)/${string}`)}
            />
          </>
        ) : isStatsLoading ? (
          <LoadingState message="Loading today..." />
        ) : (
          <>
            {netSales ? (
              <HeroRevenueCard
                title={homeHeroTitle(true, orderBackend)}
                revenue={netSales.netSales}
                orderCount={netSales.orders}
                avgOrder={netSales.avgOrder}
                periodLabel="Today"
                isLive
                delta={revenueDelta(netSales.netSales, netSales.previousNetSales ?? undefined)}
                comparisonLabel={netSales.compareLabel ?? "last week"}
              />
            ) : (
              <HeroRevenueCard
                title={homeHeroTitle(false, orderBackend)}
                revenue={displayStats?.totalRevenue ?? 0}
                orderCount={displayStats?.totalOrders ?? 0}
                avgOrder={displayStats?.avgOrderValue ?? 0}
                periodLabel="Today"
                isLive
                delta={delta}
                comparisonLabel="yesterday"
              />
            )}

            <HomeMoneyCard access={money} />

            <QuickActions
              actions={quickActions}
              onPress={(action) => goTo(tabRouter, action.href as `/(main)/${string}`)}
            />

            <SectionHeader
              title="Orders now"
              hint={activeCount === 0 ? "Nothing in the queue" : `${activeCount} in the queue`}
              actionLabel="See all"
              onAction={() => goTo(tabRouter, "/(main)/orders")}
              style={styles.firstSection}
            />
            <StatusPipeline
              stages={[
                { key: "pending", label: "Pending", count: pendingCount },
                { key: "confirmed", label: "Confirmed", count: confirmCount },
                { key: "preparing", label: "Preparing", count: preparingCount },
                { key: "ready", label: "Ready", count: readyCount },
              ]}
              onStagePress={(key) => router.push(`/(main)/orders?status=${key}`)}
            />

            {/* Approvers: requests waiting for them, above the order queue's own attention list. */}
            <HomeNeedsReview />

            <SectionHeader
              title="Needs attention"
              hint="Oldest pending orders first"
              trailing={
                pendingCount > 0 ? (
                  <View style={styles.attentionBadge}>
                    <Text style={styles.attentionBadgeText}>{pendingCount}</Text>
                  </View>
                ) : undefined
              }
            />
            {needsAttention.length === 0 ? (
              <EmptyState message="You're all caught up — no pending orders" />
            ) : (
              needsAttention.map((order) => (
                <OrderCard
                  key={order._id}
                  order={order}
                  compact
                  onPress={() => router.push(`/(main)/order/${order._id}`)}
                />
              ))
            )}

            {showBranches ? (
              <>
                <SectionHeader title="Your branches" hint="Every branch at a glance" />
                <View style={styles.group}>
                  <ListRow
                    icon="storefront"
                    title="Branches"
                    subtitle="Today's takings per branch — tap one to run it"
                    onPress={() => goTo(tabRouter, "/(main)/portfolio")}
                    grouped
                  />
                  <ListRow
                    icon="compare"
                    title="Compare branches"
                    subtitle="Branch against branch, over longer periods"
                    onPress={() => goTo(tabRouter, "/(main)/branches")}
                  />
                </View>
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, paddingTop: 0, paddingBottom: spacing.xxl, gap: spacing.md },
  demoBanner: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.separator,
    padding: spacing.lg,
    ...shadow.sm,
  },
  demoBannerTitle: { ...typography.body, color: colors.accent, fontWeight: "700" },
  demoBannerBody: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  firstSection: { marginTop: spacing.sm },
  attentionBadge: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: colors.statusPending.bg,
    alignItems: "center",
  },
  attentionBadgeText: { fontSize: 12, fontWeight: "800", color: colors.statusPending.text },
  group: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    overflow: "hidden",
    ...shadow.sm,
  },
});
