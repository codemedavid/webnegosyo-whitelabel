import React, { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, StyleSheet, RefreshControl, TouchableOpacity } from "react-native";
import { router, type Href } from "expo-router";
import { callBridge } from "../../lib/superadmin/bridge-client";
import {
  COLLECT_PRESET_OPTIONS,
  OVERDUE_OPTIONS,
  collectionsPayload,
  dueLabel,
  type CollectPreset,
  type CollectQuery,
  type CollectionsAnswer,
  type OverdueStep,
} from "../../lib/superadmin/collections";
import { formatPeso } from "../../lib/format";
import { pluralize } from "../../lib/superadmin-ui";
import { ScreenHeader } from "../../components/superadmin/ScreenHeader";
import { FilterChips } from "../../components/superadmin/FilterChips";
import { Pill } from "../../components/superadmin/Pill";
import { FormButton, FormError, FormField } from "../../components/superadmin/FormField";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

const LATE = { bg: colors.dangerLight, text: colors.danger };
const DUE = { bg: colors.warningLight, text: "#92400E" };
const UPCOMING = { bg: colors.infoLight, text: colors.info };

/**
 * Collect: which clients owe a payment in a time frame, and recording it.
 * The web decides who is due (same filter as its Subscriptions screen); this
 * tab only asks and shows.
 */
export default function CollectScreen() {
  const [query, setQuery] = useState<CollectQuery>({ preset: "this_week", overdue: "0", from: "", to: "" });
  const [answer, setAnswer] = useState<CollectionsAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const load = useCallback(async (next: CollectQuery) => {
    const built = collectionsPayload(next);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setIsLoading(true);
    const result = await callBridge<CollectionsAnswer>("collections", built.payload);
    setIsLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setAnswer(result.data);
  }, []);

  useEffect(() => {
    // A custom range waits for "Show" so half-typed dates are not sent.
    if (query.preset !== "custom") void load(query);
  }, [query.preset, query.overdue]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPreset = (preset: CollectPreset) => setQuery((q) => ({ ...q, preset }));
  const setOverdue = (overdue: OverdueStep) => setQuery((q) => ({ ...q, overdue }));

  const rows = answer?.rows ?? [];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void load(query)} />}
    >
      <ScreenHeader
        eyebrow="Platform"
        title="Collect"
        subtitle={
          answer
            ? `${pluralize(rows.length, "client")} · ${formatPeso(answer.totalPhp, 0)} for a month each`
            : "Payments due"
        }
      />

      <View style={styles.body}>
        <FilterChips caption="Due" options={COLLECT_PRESET_OPTIONS} selected={query.preset} onSelect={setPreset} />
        <FilterChips caption="How late" options={OVERDUE_OPTIONS} selected={query.overdue} onSelect={setOverdue} />

        {query.preset === "custom" ? (
          <View style={styles.card}>
            <FormField
              label="From (YYYY-MM-DD)"
              value={query.from}
              onChange={(from) => setQuery((q) => ({ ...q, from }))}
              placeholder="2026-12-01"
              autoCapitalize="none"
            />
            <FormField
              label="To (YYYY-MM-DD)"
              value={query.to}
              onChange={(to) => setQuery((q) => ({ ...q, to }))}
              placeholder="2026-12-31"
              autoCapitalize="none"
            />
            <FormButton label="Show" onPress={() => void load(query)} disabled={isLoading} />
          </View>
        ) : null}

        <FormError message={error} />

        {answer && rows.length === 0 && !error ? (
          <Text style={styles.muted}>Nobody to collect from in this time frame.</Text>
        ) : null}

        {rows.length > 0 ? (
          <View style={styles.listCard}>
            {rows.map((row, index) => {
              const label = dueLabel(row, answer?.todayKey ?? "");
              const tone = row.daysOverdue > 0 ? LATE : row.dueDayKey === answer?.todayKey ? DUE : UPCOMING;
              return (
                <View key={row.tenantId} style={[styles.row, index > 0 && styles.rowDivided]}>
                  <TouchableOpacity
                    style={styles.rowMain}
                    onPress={() => router.push(`/(superadmin)/tenant/${row.tenantId}` as Href)}
                  >
                    <Text style={styles.name}>{row.name}</Text>
                    <Text style={styles.meta}>
                      {formatPeso(row.monthlyPricePhp, 0)} a month · /{row.slug}
                    </Text>
                    <View style={styles.pillRow}>
                      <Pill label={label} tone={tone} />
                    </View>
                  </TouchableOpacity>
                  <FormButton
                    label="Record payment"
                    compact
                    onPress={() =>
                      router.push(`/(superadmin)/payment/${row.tenantId}?name=${encodeURIComponent(row.name)}&price=${row.monthlyPricePhp}` as Href)
                    }
                  />
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typography.caption, color: colors.textTertiary, paddingVertical: spacing.sm },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, ...shadow.sm },
  listCard: { backgroundColor: colors.card, borderRadius: radius.lg, paddingHorizontal: spacing.lg, ...shadow.sm },
  row: { paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowDivided: { borderTopWidth: 1, borderTopColor: colors.separator },
  rowMain: { flex: 1, gap: 2 },
  name: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  meta: { ...typography.caption, color: colors.textMuted },
  pillRow: { marginTop: spacing.xs },
});
