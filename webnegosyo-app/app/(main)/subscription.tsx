import React, { useCallback, useEffect, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl } from "react-native";
import { supabase } from "../../lib/supabase";
import { useAuthStore } from "../../stores/auth-store";
import {
  buildSubscriptionExpiryNotice,
  formatPeso,
  formatSubscriptionDay,
  resolveSubscriptionAccess,
  SUBSCRIPTION_SELECT,
  type TenantSubscriptionRow,
} from "../../lib/subscription";
import { BackHeader } from "../../components/BackHeader";
import { Button } from "../../components/Button";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

const SUPPORT_EMAIL = "support@webnegosyo.com";

export default function SubscriptionScreen() {
  const tenantId = useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId);
  const tenantName = useAuthStore((s) => s.tenantName);
  const isDemo = useAuthStore((s) => s.isDemo);
  const storeSubscription = useAuthStore((s) => s.subscription);
  const setAuth = useAuthStore((s) => s.setAuth);

  const [subscription, setSubscription] = useState<TenantSubscriptionRow | null>(
    storeSubscription
  );
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (isDemo || !tenantId) return;
    const { data, error } = await supabase
      .from("tenant_subscriptions")
      .select(SUBSCRIPTION_SELECT)
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (!error) {
      const next = (data as TenantSubscriptionRow | null) ?? null;
      setSubscription(next);
      // Keep store in sync when viewing own tenant (not impersonating).
      if (useAuthStore.getState().tenantId === tenantId) {
        setAuth({ subscription: next });
      }
    }
  }, [isDemo, tenantId, setAuth]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const access = resolveSubscriptionAccess(subscription, new Date().toISOString());
  const notice = buildSubscriptionExpiryNotice(access);

  const statusMeta = (() => {
    if (access.isUnbilled) {
      return { label: "Not billed", bg: colors.surfaceSubtle, fg: colors.textSecondary };
    }
    if (access.state === "paused") {
      return {
        label: access.manualBlock === "cancelled" ? "Cancelled" : "Paused",
        bg: colors.dangerLight,
        fg: colors.danger,
      };
    }
    if (access.state === "grace") {
      return { label: "Overdue (In Grace)", bg: colors.dangerLight, fg: colors.danger };
    }
    if (access.isDueSoon) {
      return { label: "Ending Soon", bg: "#FEF3C7", fg: "#92400E" };
    }
    return { label: "Active", bg: "#DCFCE7", fg: "#166534" };
  })();

  return (
    <View style={styles.screen}>
      <BackHeader title="Subscription" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />
        }
      >
        {notice && (
          <View
            style={[
              styles.alertCard,
              notice.tone === "danger" ? styles.alertDanger : styles.alertWarning,
            ]}
          >
            <Text
              style={[
                styles.alertTitle,
                notice.tone === "danger" ? styles.alertDangerTitle : styles.alertWarningTitle,
              ]}
            >
              {notice.title}
            </Text>
            <Text
              style={[
                styles.alertBody,
                notice.tone === "danger" ? styles.alertDangerBody : styles.alertWarningBody,
              ]}
            >
              {notice.body}
            </Text>
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.storeName}>{tenantName ?? "Your store"}</Text>
              <Text style={styles.subCaption}>SmartMenu Monthly Subscription</Text>
            </View>
            <View style={[styles.badge, { backgroundColor: statusMeta.bg }]}>
              <Text style={[styles.badgeText, { color: statusMeta.fg }]}>
                {statusMeta.label}
              </Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Monthly rate</Text>
            <Text style={styles.detailValue}>{formatPeso(access.monthlyPricePhp)} / month</Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Paid through</Text>
            <Text style={styles.detailValue}>
              {formatSubscriptionDay(access.paidThroughDayKey)}
            </Text>
          </View>

          {access.daysUntilDue !== null && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Days remaining</Text>
              <Text
                style={[
                  styles.detailValue,
                  access.isDueSoon ? styles.dueSoonValue : null,
                ]}
              >
                {access.daysUntilDue === 0
                  ? "Ends today"
                  : `${access.daysUntilDue} ${access.daysUntilDue === 1 ? "day" : "days"}`}
              </Text>
            </View>
          )}

          {access.daysOverdue > 0 && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Overdue</Text>
              <Text style={[styles.detailValue, styles.overdueValue]}>
                {access.daysOverdue} {access.daysOverdue === 1 ? "day" : "days"}
              </Text>
            </View>
          )}

          {access.billingAnchorDate && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Billing cycle starts</Text>
              <Text style={styles.detailValue}>
                {formatSubscriptionDay(access.billingAnchorDate)}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>How to renew</Text>
          <Text style={styles.infoBody}>
            To renew your monthly subscription ({formatPeso(access.monthlyPricePhp)}), send your
            payment reference to {SUPPORT_EMAIL} or message your account manager. Once recorded,
            tap Refresh below to see your updated paid-through date.
          </Text>
        </View>

        <Button
          label="Refresh subscription status"
          tone="secondary"
          onPress={() => void handleRefresh()}
          isLoading={refreshing}
          fullWidth
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.xl, paddingTop: spacing.md, gap: spacing.lg, paddingBottom: spacing.xxl },
  alertCard: {
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    gap: 4,
  },
  alertWarning: { backgroundColor: "#FEF3C7", borderColor: "#FCD34D" },
  alertDanger: { backgroundColor: "#FEE2E2", borderColor: "#FCA5A5" },
  alertTitle: { fontSize: 14, fontWeight: "800" },
  alertBody: { ...typography.caption, lineHeight: 18 },
  alertWarningTitle: { color: "#92400E" },
  alertWarningBody: { color: "#78350F" },
  alertDangerTitle: { color: "#991B1B" },
  alertDangerBody: { color: "#7F1D1D" },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadow.sm,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  storeName: { ...typography.heading, color: colors.textPrimary },
  subCaption: { ...typography.small, color: colors.textTertiary, marginTop: 2 },
  badge: {
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  badgeText: { fontSize: 12, fontWeight: "700" },
  divider: { height: 1, backgroundColor: colors.separator },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  detailLabel: { ...typography.body, color: colors.textSecondary },
  detailValue: { ...typography.body, fontWeight: "700", color: colors.textPrimary },
  dueSoonValue: { color: "#B45309" },
  overdueValue: { color: colors.danger },
  infoCard: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.separator,
    gap: spacing.xs,
  },
  infoTitle: { fontSize: 14, fontWeight: "700", color: colors.textPrimary },
  infoBody: { ...typography.caption, color: colors.textSecondary, lineHeight: 19 },
});
