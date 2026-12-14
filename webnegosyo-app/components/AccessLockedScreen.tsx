import React, { useState } from "react";
import { View, Text, StyleSheet, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { supabase } from "../lib/supabase";
import { signOutThisDevice } from "../lib/sign-out";
import { useAuthStore } from "../stores/auth-store";
import {
  formatPeso,
  formatSubscriptionDay,
  resolveSubscriptionAccess,
  type MerchantBlockReason,
} from "../lib/subscription";
import { Button } from "./Button";
import { colors, radius, shadow, spacing, typography } from "../theme/colors";

const SUPPORT_EMAIL = "support@webnegosyo.com";

interface AccessLockedScreenProps {
  reason: Exclude<MerchantBlockReason, null>;
  onRefresh: () => Promise<void>;
}

/**
 * Full-screen gate shown whenever a merchant's store is inactive or their
 * subscription is paused/lapsed. Replaces the entire tab navigator (including
 * POS) so no sales or admin actions can be performed until reactivated.
 */
export function AccessLockedScreen({ reason, onRefresh }: AccessLockedScreenProps) {
  const insets = useSafeAreaInsets();
  const tenantName = useAuthStore((s) => s.tenantName);
  const subscription = useAuthStore((s) => s.subscription);
  const clear = useAuthStore((s) => s.clear);

  const [refreshing, setRefreshing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const access = resolveSubscriptionAccess(subscription, new Date().toISOString());
  const isInactive = reason === "inactive";
  const isManualPause = !isInactive && access.manualBlock !== null;

  const title = isInactive
    ? "Store account inactive"
    : isManualPause
      ? "Subscription paused"
      : "Subscription expired";

  const description = isInactive
    ? `${tenantName ?? "This store"} is currently set to inactive. POS and store management are disabled until your account is reactivated.`
    : isManualPause
      ? `${tenantName ?? "This store"}'s subscription has been paused. POS and store management are temporarily locked until your account is resumed.`
      : `${tenantName ?? "This store"}'s monthly subscription is past due. Settle your balance to restore POS and store management access.`;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOutThisDevice(supabase);
    } catch {
      // Ignore if session already expired.
    }
    clear();
    router.replace("/(auth)/welcome");
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.xxl },
      ]}
    >
      <View style={styles.card}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {isInactive ? "ACCOUNT INACTIVE" : "SUBSCRIPTION ON HOLD"}
          </Text>
        </View>

        <Text style={styles.title}>{title}</Text>
        <Text style={styles.body}>{description}</Text>

        <View style={styles.details}>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Monthly plan</Text>
            <Text style={styles.detailValue}>{formatPeso(access.monthlyPricePhp)} / mo</Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>Paid through</Text>
            <Text style={styles.detailValue}>
              {formatSubscriptionDay(access.paidThroughDayKey)}
            </Text>
          </View>
          {access.daysOverdue > 0 && (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Overdue</Text>
              <Text style={[styles.detailValue, styles.overdueValue]}>
                {access.daysOverdue} {access.daysOverdue === 1 ? "day" : "days"}
              </Text>
            </View>
          )}
        </View>

        <Text style={styles.supportText}>
          Already settled your payment or need help? Contact {SUPPORT_EMAIL} and tap{" "}
          &ldquo;Check status again&rdquo; once your account is updated.
        </Text>

        <View style={styles.actions}>
          <Button
            label="Check status again"
            onPress={() => void handleRefresh()}
            isLoading={refreshing}
            fullWidth
          />
          <Button
            label="Sign Out"
            tone="secondary"
            onPress={() => void handleSignOut()}
            isLoading={signingOut}
            fullWidth
          />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.lg,
    ...shadow.sm,
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: colors.dangerLight,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
    color: colors.danger,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
    color: colors.textPrimary,
  },
  body: {
    ...typography.body,
    color: colors.textSecondary,
    lineHeight: 21,
  },
  details: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  detailLabel: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  detailValue: {
    ...typography.body,
    fontWeight: "700",
    color: colors.textPrimary,
  },
  overdueValue: {
    color: colors.danger,
  },
  supportText: {
    ...typography.caption,
    color: colors.textTertiary,
    lineHeight: 18,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});
