import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";

import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { SegmentedControl } from "../../components/SegmentedControl";
import { AddStaffSheet, type NewStaffDraft } from "../../components/staff/AddStaffSheet";
import { StaffCard } from "../../components/staff/StaffCard";
import { StaffSalesLeaderboard } from "../../components/staff/StaffSalesLeaderboard";
import { StaffStatStrip } from "../../components/staff/StaffStatStrip";
import { formatPeso } from "../../lib/format";
import { useManageStaff } from "../../lib/manage-staff-client";
import { listShifts, type ShiftRecord } from "../../lib/shift-service";
import { canOpenTeam, createStaff, listStaff, type StaffMember } from "../../lib/staff-service";
import { isTabAllowed } from "../../lib/staff-permissions";
import { listOrderActivity, loadLastSeenAt } from "../../lib/staff-activity/activity-service";
import { staffPeriodWindow } from "../../lib/staff-activity/period";
import type { OrderActivityEvent } from "../../lib/staff-activity/activity";
import {
  buildStaffDirectory,
  summarizeTeam,
} from "../../lib/staff-activity/staff-directory";
import { formatShiftLength } from "../../lib/staff-format";
import { useOutlets } from "../../lib/use-outlets";
import { useAuthStore } from "../../stores/auth-store";
import { colors, radius, spacing, typography } from "../../theme/colors";

/**
 * The team, as people you can walk up to.
 *
 * This screen used to be a roster of expandable rows: every account's
 * permissions, branch, pinned screen and password reset lived inside the list,
 * so scrolling past four colleagues meant scrolling past forty switches, and
 * nothing on it answered the question an owner actually opens it with — who
 * is on the counter right now, and what did they do today.
 *
 * Now the roster IS the report. Each card carries that person's own figures
 * and opens their screen, where their shifts, their day-by-day history and
 * everything that can be changed about their account live together.
 *
 * Every write still goes through the manage-staff edge function
 * (lib/staff-service.ts via lib/manage-staff-client.ts) — the phone never
 * holds the service-role key, and the server re-derives the caller's tenant
 * and authority from the JWT, so this screen is presentation only.
 */

const PERIODS = [
  { label: "Today", value: 1 },
  { label: "7 days", value: 7 },
  { label: "30 days", value: 30 },
] as const;

const VIEWS = [
  { label: "Team", value: "team" as const },
  { label: "Sales", value: "sales" as const },
];

export default function TeamScreen() {
  const role = useAuthStore((s) => s.role);
  const isOwner = useAuthStore((s) => s.isOwner);
  const permissions = useAuthStore((s) => s.permissions);
  const myOutletId = useAuthStore((s) => s.outletId);
  const isDemo = useAuthStore((s) => s.isDemo);
  const myUserId = useAuthStore((s) => s.userId);
  const tenantId = useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId);

  const invokeManageStaff = useManageStaff();
  const allowed = canOpenTeam({ role, isOwner, permissions, outletId: myOutletId, isDemo });
  const canSeeSales = isTabAllowed({ role, isOwner, permissions }, "analytics");

  const { outlets } = useOutlets();
  const [view, setView] = useState<"team" | "sales">("team");
  const [days, setDays] = useState<number>(7);
  const [query, setQuery] = useState("");
  const [showFormer, setShowFormer] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [shifts, setShifts] = useState<ShiftRecord[]>([]);
  const [events, setEvents] = useState<OrderActivityEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const outletName = useCallback(
    (outletId: string | null) =>
      outletId ? outlets.find((o) => o.id === outletId)?.name ?? "Unknown branch" : "Whole store",
    [outlets],
  );

  const nowMs = Date.now();
  // Bumped by a pull or a save so "now" — the window's end — moves too.
  const [refreshTick, setRefreshTick] = useState(0);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [isActivityLoading, setIsActivityLoading] = useState(true);
  const [lastSeen, setLastSeen] = useState<Record<string, string | null>>({});
  // Only the newest read may land, so a quick Today, 7 days, Today can
  // never leave one period's figures under another period's chip.
  const activityRequest = useRef(0);

  const window = useMemo(
    () => staffPeriodWindow(days, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshTick re-reads the clock
    [days, refreshTick],
  );

  /** The roster — read once, and again after a save or a pull. */
  const loadRoster = useCallback(async () => {
    let roster: StaffMember[] = [];
    try {
      setLoadError(null);
      roster = await listStaff(invokeManageStaff);
      setStaff(roster);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load your team");
    } finally {
      setIsLoading(false);
    }
    if (!tenantId || isDemo || roster.length === 0) return;
    // One indexed row per person (the roster is small), so a card can say
    // "Last active 2d ago" instead of "No activity yet" under Today.
    const pairs = await Promise.all(
      roster.map(async (member) => {
        const at = await loadLastSeenAt(tenantId, member.userId).catch(() => null);
        return [member.userId, at] as const;
      }),
    );
    setLastSeen(Object.fromEntries(pairs));
  }, [invokeManageStaff, tenantId, isDemo]);

  /** Shifts and activity for the chosen period — never re-asks the roster. */
  const loadActivity = useCallback(async () => {
    const request = activityRequest.current + 1;
    activityRequest.current = request;
    if (!tenantId || isDemo) {
      setIsActivityLoading(false);
      return;
    }
    setIsActivityLoading(true);
    const sinceIso = new Date(window.startMs).toISOString();
    const outletId = isOwner ? undefined : myOutletId ?? undefined;
    const [shiftResult, activityResult] = await Promise.allSettled([
      listShifts(tenantId, { outletId, sinceIso }),
      listOrderActivity(tenantId, { outletId, sinceIso }),
    ]);
    if (activityRequest.current !== request) return;

    setShifts(shiftResult.status === "fulfilled" ? shiftResult.value : []);
    setEvents(activityResult.status === "fulfilled" ? activityResult.value : []);
    // A roster still loads when the log can't be read, but the figures must
    // say so rather than pass for a quiet day.
    const failure = [shiftResult, activityResult].find((result) => result.status === "rejected");
    setActivityError(
      failure && failure.status === "rejected"
        ? failure.reason instanceof Error
          ? failure.reason.message
          : "Shifts and activity could not be read."
        : null,
    );
    setIsActivityLoading(false);
  }, [tenantId, isDemo, isOwner, myOutletId, window.startMs]);

  const reload = useCallback(async () => {
    setRefreshTick((tick) => tick + 1);
    await loadRoster();
  }, [loadRoster]);

  useEffect(() => {
    if (!allowed) {
      setIsLoading(false);
      return;
    }
    void loadRoster();
  }, [allowed, loadRoster]);

  useEffect(() => {
    if (!allowed) return;
    void loadActivity();
  }, [allowed, loadActivity]);

  const entries = useMemo(
    () =>
      buildStaffDirectory({ members: staff, events, shifts, window, nowMs: Date.now() }).map((entry) => {
        const seen = lastSeen[entry.userId] ?? null;
        if (seen === null) return entry;
        const current = entry.lastActiveAt;
        const isLater = current === null || Date.parse(seen) > Date.parse(current);
        return isLater ? { ...entry, lastActiveAt: seen } : entry;
      }),
    [staff, events, shifts, window, lastSeen],
  );
  const stats = useMemo(() => summarizeTeam(entries), [entries]);
  const formerCount = entries.filter((entry) => entry.isFormer).length;
  const visible = entries.filter((entry) => {
    if (entry.isFormer !== showFormer) return false;
    if (query.trim() === "") return true;
    const needle = query.trim().toLowerCase();
    return (
      entry.name.toLowerCase().includes(needle) ||
      (entry.email ?? "").toLowerCase().includes(needle)
    );
  });

  // Resolves true only when the account was created, so the sheet keeps the
  // owner's answers on a refusal (STAFF-01).
  const handleCreate = async (draft: NewStaffDraft): Promise<boolean> => {
    setBusy(true);
    try {
      await createStaff(invokeManageStaff, {
        ...draft,
        // A branch admin may only fill its own branch; the server enforces
        // this too, so the lock here is honesty, not the boundary.
        outletId: isOwner ? draft.outletId : myOutletId,
      });
    } catch (error) {
      Alert.alert(
        "Could not add them",
        error instanceof Error ? error.message : "The staff request failed",
      );
      setBusy(false);
      return false;
    }
    setIsAddOpen(false);
    setBusy(false);
    // The account exists now: the sheet clears at once, and the roster refresh
    // runs on its own (a slow or failed one is not a failed create).
    void reload().catch(() => undefined);
    return true;
  };

  if (!allowed) {
    return (
      <View style={styles.screen}>
        <BackHeader title="Team" />
        <EmptyState
          icon="account"
          title="Not your roster"
          message="Only the store owner or a branch admin can manage staff."
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <BackHeader
        title="Team"
        subtitle={isOwner ? "Who works here, and what each of them did" : `Staff for ${outletName(myOutletId)}`}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          // Its own flag, not `isLoading`: a pull must spin the control, never
          // replace the list the merchant is looking at with a loader.
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              setIsRefreshing(true);
              void reload().finally(() => setIsRefreshing(false));
            }}
            tintColor={colors.accent}
          />
        }
      >
        {canSeeSales ? (
          <View style={styles.pad}>
            <SegmentedControl
              options={VIEWS}
              value={view}
              onChange={setView}
              accessibilityPrefix="Show"
            />
          </View>
        ) : null}

        {view === "sales" && canSeeSales ? (
          <View style={styles.pad}>
            <StaffSalesLeaderboard staff={staff} />
          </View>
        ) : isLoading ? (
          <LoadingState message="Loading your team…" />
        ) : loadError ? (
          <ErrorState title="Couldn't load your team" message={loadError} onRetry={() => void reload()} />
        ) : (
          <>
            <View style={styles.pad}>
              <SegmentedControl
                options={PERIODS}
                value={days}
                onChange={setDays}
                accessibilityPrefix="Count"
              />
            </View>

            <StaffStatStrip
              stats={[
                { label: "Team", value: String(stats.headcount), hint: `${formerCount} past` },
                {
                  label: "On shift",
                  value: String(stats.onShift),
                  tone: stats.onShift > 0 ? "positive" : "default",
                  hint: stats.onShift === 0 ? "No drawer open" : "Drawer open now",
                },
                {
                  label: "Rang up",
                  value: formatPeso(stats.posSalesTotal, 0),
                  hint: `${stats.posSales} counter sales`,
                },
                {
                  label: "Handled",
                  value: String(stats.ordersHandled),
                  tone: stats.cancelled > 0 ? "warning" : "default",
                  hint: stats.cancelled === 0 ? "None cancelled" : `${stats.cancelled} cancelled`,
                },
                {
                  label: "Variance",
                  value: stats.netVariance === null ? "—" : formatPeso(stats.netVariance, 0),
                  tone: stats.netVariance !== null && stats.netVariance !== 0 ? "warning" : "default",
                  hint:
                    stats.netVariance === null
                      ? "No drawer counted"
                      : `${formatShiftLength(stats.workedMs)} on the floor`,
                },
              ]}
            />

            {activityError ? (
              <View style={styles.pad}>
                <ErrorState
                  title="Figures unavailable"
                  message={`${activityError} The team list below still works.`}
                  onRetry={() => void loadActivity()}
                />
              </View>
            ) : isActivityLoading ? (
              <Text style={styles.updating}>Updating figures…</Text>
            ) : null}

            <View style={styles.pad}>
              <TextInput
                style={styles.search}
                placeholder="Search by name or email"
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="Search staff"
                autoCapitalize="none"
                value={query}
                onChangeText={setQuery}
              />
            </View>

            <View style={[styles.pad, styles.actions]}>
              <Button
                label="Add staff"
                icon="plus"
                size="sm"
                onPress={() => setIsAddOpen(true)}
                disabled={busy}
              />
              {formerCount > 0 ? (
                <Button
                  label={showFormer ? "Current staff" : `Past staff (${formerCount})`}
                  tone="ghost"
                  size="sm"
                  onPress={() => setShowFormer((current) => !current)}
                />
              ) : null}
            </View>

            <View style={[styles.pad, styles.list]}>
              {visible.length === 0 ? (
                <EmptyState
                  icon="account"
                  title={query.trim() === "" ? "Nobody here yet" : "No one matches that search"}
                  message={
                    query.trim() === ""
                      ? showFormer
                        ? "Nobody has left this store yet."
                        : "Add an account so your staff can ring up sales and take orders."
                      : undefined
                  }
                  inset
                />
              ) : (
                visible.map((entry) => (
                  <StaffCard
                    key={entry.userId}
                    entry={entry}
                    branchName={outlets.length > 0 ? outletName(entry.outletId) : undefined}
                    isSelf={entry.userId === myUserId}
                    nowMs={nowMs}
                    onPress={() => router.push(`/(main)/staff/${entry.userId}`)}
                  />
                ))
              )}
            </View>

            <Text style={styles.footnote}>
              Counter sales are credited to whoever rang them up. Web orders count as work handled,
              never as drawer cash.
            </Text>
          </>
        )}
      </ScrollView>

      <AddStaffSheet
        visible={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        onCreate={handleCreate}
        busy={busy}
        outlets={outlets}
        canAssignBranch={isOwner}
        branchName={outletName(myOutletId)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl, gap: spacing.md },
  pad: { paddingHorizontal: spacing.xl },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  list: { gap: spacing.sm },
  search: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    color: colors.textPrimary,
    backgroundColor: colors.card,
  },
  updating: {
    ...typography.small,
    color: colors.textSecondary,
    paddingHorizontal: spacing.xl,
  },
  footnote: {
    ...typography.small,
    color: colors.textTertiary,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
  },
});
