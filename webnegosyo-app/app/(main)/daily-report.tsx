import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from "react-native";

import { useAuthStore } from "../../stores/auth-store";
import { loadDailyReport, countDishesWithRecipe } from "../../lib/daily-report-service";
import type { DailyReportForDay } from "../../lib/daily-report-service";
import {
  resolveReportDay,
  previousBusinessDayKey,
  nextBusinessDayKey,
} from "../../lib/daily-report/business-day";
import { cutoffMinutesFor, tradingDayWindow } from "../../lib/business-day/trading-day";
import { useTradingDay } from "../../lib/business-day/use-trading-day";
import {
  describeDayStart,
  formatPeso,
  formatBusinessDayLabel,
  formatFoodCostPercent,
  describeReportCaveats,
  describeRevenueCaveat,
} from "../../lib/daily-report/daily-report-view";
import { judgeVariance, type VarianceLevel } from "../../lib/daily-report/variance-verdict";
import { resolveFoodCostPercent } from "../../lib/daily-report/food-cost";
import {
  SALES_NEED_REPORTS_NOTE,
  resolveReportRevenue,
  resolveRevenueAccess,
} from "../../lib/daily-report-revenue";
import { hasPermission } from "../../lib/staff-permissions";
import { useBranchScope } from "../../lib/use-branch-scope";
import { BRANCH_STATS_SCHEMA_VERSION } from "../../lib/convex-order-scope";
import { useSafeQuery } from "../../lib/hooks";
import type { FunctionReference } from "convex/server";
import { colors, typography, spacing, radius, shadow } from "../../theme/colors";
import { LoadingState } from "../../components/LoadingState";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { ScreenHeader } from "../../components/ScreenHeader";
import { DailyReportRowCard } from "../../components/DailyReportRowCard";

/**
 * The merchant app's daily inventory report.
 *
 * Answers one question the merchant asks standing at the shelf before service:
 * did yesterday's stock go where the orders say it went, and what did the gap
 * cost? It is the same reconciliation the web admin shows, from the same
 * parity-guarded core in lib/daily-report/ — this screen only arranges it.
 *
 * The food cost percentage answers the question the whole report was asked for:
 * was the day's revenue enough for the stock it consumed? It needs no ported
 * backend router — screens address their order backend by string ref, so the
 * takings arrive from Convex or from the platform adapter without this screen
 * knowing which. When it may be STATED is a different question, and that lives
 * in `resolveReportRevenue`; a branch-scoped account is told nothing, because
 * the ledger read is store-wide and the ratio would be an artefact.
 *
 * The verdict above it still needs no revenue at all, so a tenant whose order
 * backend is unreachable loses one card and keeps the graded day.
 */

/** The banner tint per grade, plus the one for a day that cannot be graded. */
const VERDICT_TONE: Record<VarianceLevel | "unknown", { bg: string; fg: string }> = {
  good: { bg: colors.successLight, fg: colors.success },
  watch: { bg: colors.warningLight, fg: colors.warning },
  investigate: { bg: colors.dangerLight, fg: colors.danger },
  unknown: { bg: colors.surfaceSubtle, fg: colors.textSecondary },
};

interface VerdictProps {
  level: VarianceLevel | null;
  headline: string;
  detail: string;
}

/**
 * The grade, and its justification, together. They are one statement: a
 * verdict without its reasoning is just a colour.
 */
function DailyReportVerdict({ level, headline, detail }: VerdictProps) {
  const tone = VERDICT_TONE[level ?? "unknown"];

  return (
    <View
      style={[styles.verdict, { backgroundColor: tone.bg }]}
      accessible
      accessibilityLabel={`${headline}. ${detail}`}
    >
      <Text style={[styles.verdictHeadline, { color: tone.fg }]}>{headline}</Text>
      <Text style={styles.verdictDetail}>{detail}</Text>
    </View>
  );
}

/**
 * Stands in for a figure that could not be established, matching the web panel.
 * An em dash rather than a zero: the merchant must be able to see the
 * difference between "nothing" and "we could not tell".
 */
const UNKNOWN_FIGURE = "—";

/** The stats query, addressed by string ref like every other screen. */
const getDashboardStatsByPeriodRef =
  "orders:getDashboardStatsByPeriod" as unknown as FunctionReference<"query">;

interface DashboardStats {
  totalRevenue?: number;
}

/** Shown instead of the report to an account that reached it without Costs. */
const COSTS_NEEDED_MESSAGE = "The daily report needs Costs access. Ask the owner.";

export default function DailyReportScreen() {
  const tenantId = useAuthStore((s) => s.tenantId);
  const role = useAuthStore((s) => s.role);
  const isOwner = useAuthStore((s) => s.isOwner);
  const permissions = useAuthStore((s) => s.permissions);
  // Every figure here is priced, so the tab rides "costs" — but this route is
  // reachable by link, so it refuses on its own as well. The sales row (and so
  // food cost %) additionally needs Sales reports.
  const canSeeCosts = hasPermission({ role, isOwner, permissions }, "costs");
  const canSeeSales = hasPermission({ role, isOwner, permissions }, "reports");

  // Days are the store's BUSINESS days (`useTradingDay`): with a 3 AM cutoff a
  // 1 AM sale is the night before's, and "today" turns over at 3 AM.
  const {
    todayKey,
    anchorMs,
    schedule,
    isFallback: isScheduleFallback,
    isLoading: isScheduleLoading,
  } = useTradingDay();
  // `latestDayKey` follows today's business day, so the next-day button opens
  // up once the day turns over.
  const selection = useMemo(
    () => resolveReportDay(undefined, new Date(anchorMs).toISOString(), todayKey),
    [anchorMs, todayKey],
  );
  // The day on screen is pinned once the schedule is known, rather than
  // following the clock: a day that changed underneath the merchant
  // mid-session would silently swap the report they were reading. Until then
  // it is the default, and nothing is read (see `load`).
  const [pickedDayKey, setDayKey] = useState<string | null>(null);
  const dayKey = pickedDayKey ?? selection.dayKey;
  useEffect(() => {
    if (!isScheduleLoading && pickedDayKey === null) setDayKey(selection.dayKey);
  }, [isScheduleLoading, pickedDayKey, selection.dayKey]);
  const scheduleKey = JSON.stringify(schedule);

  const scope = useBranchScope();
  const orderBackend = useAuthStore((s) => s.orderBackend);
  const convexSchemaVersion = useAuthStore((s) => s.convexSchemaVersion);
  const isBranchScoped = scope.kind === "branch";

  /**
   * Whether the TAKINGS half was narrowed to the same branch as the stock half.
   *
   * The platform adapter runs `orders:getDashboardStatsByPeriod` through
   * `scopeToBranch`. The Convex query of that name learned an optional
   * `outletId` in schema v18, and deployments below that reject an argument
   * their validator does not know — so on an older one a branch manager would
   * get a branch numerator over store-wide takings, a food cost far too LOW,
   * which is the direction that gets believed rather than investigated.
   *
   * The version is read from the same store `useSafeQuery` reads it from, so
   * what this screen is willing to STATE and what the query actually ASKED
   * cannot disagree.
   */
  const isRevenueBranchScoped =
    orderBackend === "platform" ||
    (convexSchemaVersion ?? 0) >= BRANCH_STATS_SCHEMA_VERSION;

  /** The branch this account's report covers, or null for the whole store. */
  const reportOutletId = scope.kind === "branch" ? scope.outletId : null;

  const reportKey = JSON.stringify([tenantId, dayKey, reportOutletId, scheduleKey]);
  const requestVersion = useRef(0);
  const [loadedReport, setLoadedReport] = useState<{ key: string; data: DailyReportForDay | null } | null>(null);
  const report = loadedReport?.key === reportKey ? loadedReport.data : null;
  const [dishesWithRecipe, setDishesWithRecipe] = useState<number | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!tenantId) return;
    if (!canSeeCosts) return;
    // Reading before the cutoff is known would draw a midnight day and then
    // swap it; the screen keeps its loading state until then.
    if (isScheduleLoading) return;

    const version = ++requestVersion.current;
    setFailed(false);
    const [loaded, covered] = await Promise.all([
      loadDailyReport(tenantId, dayKey, undefined, reportOutletId, schedule),
      countDishesWithRecipe(tenantId),
    ]);

    if (version !== requestVersion.current) return;
    // The read returns null rather than an empty report precisely so this can
    // tell a bad connection from a quiet day.
    if (loaded === null) setFailed(true);

    setLoadedReport({ key: reportKey, data: loaded });
    setDishesWithRecipe(covered);
    setIsLoading(false);
    setRefreshing(false);
  }, [tenantId, dayKey, reportOutletId, reportKey, canSeeCosts, isScheduleLoading, schedule]);

  useEffect(() => {
    setIsLoading(true);
    void load();
    return () => { requestVersion.current += 1; };
  }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    load();
  };

  const verdict = useMemo(() => {
    if (!report || dishesWithRecipe === undefined) return null;
    return judgeVariance({
      cogs: report.totals.cogs,
      shrinkageCost: report.totals.shrinkageCost,
      countedCount: report.countedCount,
      dishesWithRecipe,
    });
  }, [report, dishesWithRecipe]);

  // The SAME business-day window the ledger was read over. Derived from the
  // one resolver so the takings and the stock can never describe slightly
  // different days — an hour of drift would put late-night sales against the
  // wrong day's stock.
  const revenueWindow = useMemo(() => {
    const { startIso, endIso } = tradingDayWindow(dayKey, schedule);
    // `endDate` is INCLUSIVE on both backends (`<=`), so the next day's first
    // instant is excluded here — an order stamped exactly at the cutoff belongs
    // to the day it opens, not to both.
    return { startDate: Date.parse(startIso), endDate: Date.parse(endIso) - 1 };
  }, [dayKey, schedule]);

  /** Under the day heading: when this day starts, or that we could not tell. */
  const dayStartNote = isScheduleFallback
    ? "Showing midnight to midnight; couldn't load your business day setting."
    : describeDayStart(cutoffMinutesFor(schedule, dayKey));


  // Whether to ask for the takings at all. Without Sales reports the database
  // refuses the orders, and a refused read comes back empty — which would draw
  // as a day that took nothing. (An account without Costs never sees the
  // report, so it never asks either.)
  const revenueAccess = resolveRevenueAccess({
    canSeeSales: canSeeSales && canSeeCosts,
    isBranchScoped,
    isRevenueBranchScoped,
  });

  const { data: stats, isLoading: statsLoading } = useSafeQuery<DashboardStats>(
    getDashboardStatsByPeriodRef,
    // Asked for only when it can be USED, so no round trip is spent on an
    // answer this screen must refuse to show.
    revenueAccess === "shown" ? revenueWindow : "skip",
  );

  const revenue =
    revenueAccess === "shown"
      ? resolveReportRevenue({
          isBranchScoped,
          isRevenueBranchScoped,
          isLoading: statsLoading,
          stats,
        })
      : undefined;

  const foodCostPercent =
    report && revenue !== undefined ? resolveFoodCostPercent(report.totals.cogs, revenue) : null;

  const caveats = useMemo(() => {
    if (!report) return [];
    // The revenue caveat leads: it explains an absent figure the merchant can
    // see is absent, which the stock caveats below it do not speak to.
    // An account without Sales reports is told so rather than shown a gap.
    const revenueCaveat =
      revenueAccess === "no-reports"
        ? SALES_NEED_REPORTS_NOTE
        : revenue === undefined
          ? null
          : describeRevenueCaveat(revenue);
    return [
      ...(revenueCaveat ? [revenueCaveat] : []),
      ...describeReportCaveats(report, report.countSession),
    ];
  }, [report, revenue, revenueAccess]);

  const isLatestDay = dayKey >= selection.latestDayKey;

  const body = () => {
    if (!canSeeCosts) return <EmptyState message={COSTS_NEEDED_MESSAGE} />;
    if (isLoading || isScheduleLoading || loadedReport?.key !== reportKey) {
      return <LoadingState message="Reconciling the day..." />;
    }
    if (failed || !report) {
      return (
        <ErrorState
          message="Could not load this day's report. Pull down to try again."
          onRetry={load}
        />
      );
    }
    if (report.rows.length === 0) {
      return <EmptyState message="No stock moved on this day." />;
    }

    return (
      <>
        {verdict && (
          <DailyReportVerdict
            level={verdict.level}
            headline={verdict.headline}
            detail={verdict.detail}
          />
        )}

        {caveats.map((caveat) => (
          // Above the figures, never below. An uncounted day and a tidy day
          // produce the identical zero; in a footnote this becomes reassuring.
          <Text key={caveat} style={styles.caveat}>
            {caveat}
          </Text>
        ))}

        {/*
          The takings and the share they gave up to stock, on their own row
          above the stock figures — this is the question the merchant opened the
          screen with. Absent entirely when this account cannot be told (a
          branch), and shown as a dash when it could not be read. A dash is not
          a nil: the caveat above says which.
        */}
        {revenue !== undefined && (
          <View style={styles.totals}>
            <Total
              label="Sales"
              value={revenue === null ? UNKNOWN_FIGURE : formatPeso(revenue)}
            />
            <Total
              label="Food cost"
              value={
                foodCostPercent === null ? UNKNOWN_FIGURE : formatFoodCostPercent(foodCostPercent)
              }
            />
          </View>
        )}

        <View style={styles.totals}>
          <Total label="Stock used" value={formatPeso(report.totals.cogs)} />
          <Total label="Wasted" value={formatPeso(report.totals.wasteCost)} />
          <Total
            label="Missing"
            value={formatPeso(report.totals.shrinkageCost)}
            tint={report.totals.shrinkageCost > 0 ? colors.danger : undefined}
          />
        </View>

        <Text style={styles.listHeading}>Worst first</Text>
        <View style={styles.list}>
          {report.rows.map((row) => (
            <DailyReportRowCard key={row.inventoryItemId} row={row} />
          ))}
        </View>
      </>
    );
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Daily report" subtitle="Did the shelf match the orders?" />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        <View style={styles.dayNav}>
          <TouchableOpacity
            style={styles.dayButton}
            onPress={() => setDayKey(previousBusinessDayKey(dayKey))}
            accessibilityRole="button"
            accessibilityLabel="Previous day"
          >
            <Text style={styles.dayButtonText}>‹</Text>
          </TouchableOpacity>

          <Text style={styles.dayLabel}>{formatBusinessDayLabel(dayKey)}</Text>

          <TouchableOpacity
            style={[styles.dayButton, isLatestDay && styles.dayButtonDisabled]}
            onPress={() => setDayKey(nextBusinessDayKey(dayKey))}
            disabled={isLatestDay}
            accessibilityRole="button"
            accessibilityLabel="Next day"
            accessibilityState={{ disabled: isLatestDay }}
          >
            <Text style={styles.dayButtonText}>›</Text>
          </TouchableOpacity>
        </View>

        {dayStartNote ? <Text style={styles.dayStartNote}>{dayStartNote}</Text> : null}

        {body()}
      </ScrollView>
    </View>
  );
}

function Total({ label, value, tint }: { label: string; value: string; tint?: string }) {
  return (
    <View style={styles.total}>
      <Text style={styles.totalLabel}>{label}</Text>
      <Text style={[styles.totalValue, tint ? { color: tint } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingTop: 0, gap: spacing.lg, paddingBottom: 40 },

  dayNav: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  dayButton: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    alignItems: "center",
    justifyContent: "center",
    ...shadow.sm,
  },
  dayButtonDisabled: { opacity: 0.35 },
  dayStartNote: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
  dayButtonText: { fontSize: 22, fontWeight: "700", color: colors.textPrimary },
  dayLabel: {
    flex: 1,
    textAlign: "center",
    ...typography.body,
    fontWeight: "700",
    color: colors.textPrimary,
  },

  verdict: { borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  verdictHeadline: { fontSize: 18, fontWeight: "800" },
  verdictDetail: { ...typography.caption, color: colors.textSecondary, lineHeight: 19 },

  caveat: {
    ...typography.caption,
    color: colors.textSecondary,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: spacing.md,
  },

  totals: { flexDirection: "row", gap: spacing.sm },
  total: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 2,
    ...shadow.sm,
  },
  totalLabel: { ...typography.small, color: colors.textTertiary },
  totalValue: { fontSize: 17, fontWeight: "800", color: colors.textPrimary },

  listHeading: { ...typography.eyebrow, color: colors.textTertiary },
  list: { gap: spacing.md },
});
