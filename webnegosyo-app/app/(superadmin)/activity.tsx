import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, ScrollView, StyleSheet, RefreshControl, TouchableOpacity } from "react-native";
import { router, type Href } from "expo-router";
import { callBridge } from "../../lib/superadmin/bridge-client";
import {
  ACTIVITY_RANGE_OPTIONS,
  ACTIVITY_SORT_OPTIONS,
  lastOrderLabel,
  sortActivity,
  type ActivityAnswer,
  type ActivityRange,
  type ActivitySort,
} from "../../lib/superadmin/activity-report";
import { formatPeso } from "../../lib/format";
import { pluralize } from "../../lib/superadmin-ui";
import { ScreenHeader } from "../../components/superadmin/ScreenHeader";
import { FilterChips } from "../../components/superadmin/FilterChips";
import { FormError } from "../../components/superadmin/FormField";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

/** Every store's orders over a time frame, read by the web (platform + Convex). */
export default function ActivityScreen() {
  const [range, setRange] = useState<ActivityRange>("7d");
  const [sort, setSort] = useState<ActivitySort>("busiest");
  const [answer, setAnswer] = useState<ActivityAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const load = useCallback(async (next: ActivityRange) => {
    setIsLoading(true);
    const result = await callBridge<ActivityAnswer>("activity-report", { range: next });
    setIsLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setAnswer(result.data);
  }, []);

  useEffect(() => {
    void load(range);
  }, [range, load]);

  const rows = useMemo(() => (answer ? sortActivity(answer.rows, sort) : []), [answer, sort]);
  const nowMs = answer ? Date.parse(answer.generatedAt) || Date.now() : Date.now();
  const summary = answer?.summary;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void load(range)} />}
    >
      <ScreenHeader
        eyebrow="Platform"
        title="Activity"
        subtitle={answer ? `${answer.window.fromDayKey} to ${answer.window.toDayKey}` : "Orders across all stores"}
      />
      <View style={styles.body}>
        <FilterChips caption="Time frame" options={ACTIVITY_RANGE_OPTIONS} selected={range} onSelect={setRange} />
        <FilterChips caption="Show" options={ACTIVITY_SORT_OPTIONS} selected={sort} onSelect={setSort} />
        <FormError message={error} />
        {answer?.platformError ? (
          <Text style={styles.warning}>Some numbers could not be read. Pull down to try again.</Text>
        ) : null}

        {summary ? (
          <View style={styles.summary}>
            <Stat label="Stores with orders" value={`${summary.activeStores} of ${summary.totalStores}`} />
            <Stat label="Orders" value={summary.totalOrders.toLocaleString("en-PH")} />
            <Stat label="Sales" value={formatPeso(summary.totalRevenue, 0)} />
          </View>
        ) : null}
        {summary && summary.unreachableStores > 0 ? (
          <Text style={styles.warning}>
            {pluralize(summary.unreachableStores, "store")} could not be read and {summary.unreachableStores === 1 ? "is" : "are"} left out of the totals.
          </Text>
        ) : null}

        {answer && rows.length === 0 ? (
          <Text style={styles.muted}>{sort === "quiet" ? "Every switched-on store took orders." : "No stores yet."}</Text>
        ) : null}

        {rows.length > 0 ? (
          <View style={styles.listCard}>
            {rows.map((row, index) => (
              <TouchableOpacity
                key={row.tenantId}
                style={[styles.row, index > 0 && styles.rowDivided]}
                onPress={() => router.push(`/(superadmin)/tenant/${row.tenantId}` as Href)}
              >
                <View style={styles.rowMain}>
                  <Text style={styles.name}>
                    {row.name}
                    {row.isActive ? "" : " (off)"}
                  </Text>
                  <Text style={styles.meta}>
                    {row.source === "ok" ? lastOrderLabel(row.lastOrderAt, nowMs) : "Could not be read"}
                  </Text>
                </View>
                <View style={styles.rowNumbers}>
                  <Text style={styles.number}>{row.orders.toLocaleString("en-PH")}</Text>
                  <Text style={styles.meta}>{formatPeso(row.revenue, 0)}</Text>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.meta}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typography.caption, color: colors.textTertiary, paddingVertical: spacing.sm },
  warning: { ...typography.caption, color: colors.danger },
  summary: { flexDirection: "row", gap: spacing.sm },
  stat: { flex: 1, backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.md, gap: 2, ...shadow.sm },
  statValue: { ...typography.heading, color: colors.textPrimary },
  listCard: { backgroundColor: colors.card, borderRadius: radius.lg, paddingHorizontal: spacing.lg, ...shadow.sm },
  row: { paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowDivided: { borderTopWidth: 1, borderTopColor: colors.separator },
  rowMain: { flex: 1, gap: 2 },
  rowNumbers: { alignItems: "flex-end", gap: 2 },
  name: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  number: { ...typography.heading, color: colors.textPrimary },
  meta: { ...typography.caption, color: colors.textMuted },
});
