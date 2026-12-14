import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { useAuthStore } from "../stores/auth-store";
import {
  buildSubscriptionExpiryNotice,
  resolveSubscriptionAccess,
} from "../lib/subscription";
import { colors, radius, spacing, typography } from "../theme/colors";

/**
 * Non-blocking top banner shown when a merchant's subscription is ending
 * within 7 days or in its grace period. Tapping it opens the Subscription
 * screen so they can see their monthly amount and renewal details.
 */
export function SubscriptionBanner() {
  const insets = useSafeAreaInsets();
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const isDemo = useAuthStore((s) => s.isDemo);
  const subscription = useAuthStore((s) => s.subscription);

  if (isSuperadmin || isDemo || !subscription) return null;

  const access = resolveSubscriptionAccess(subscription, new Date().toISOString());
  const notice = buildSubscriptionExpiryNotice(access);
  if (!notice) return null;

  const isDanger = notice.tone === "danger";

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push("/(main)/subscription" as never)}
      accessibilityRole="button"
      accessibilityLabel={`${notice.title}. Tap to view subscription details.`}
      style={[
        styles.banner,
        isDanger ? styles.dangerBanner : styles.warningBanner,
        { paddingTop: Math.max(insets.top, spacing.sm) },
      ]}
    >
      <View style={styles.textWrap}>
        <Text style={[styles.title, isDanger ? styles.dangerText : styles.warningText]}>
          {notice.title}
        </Text>
        <Text
          style={[styles.body, isDanger ? styles.dangerBody : styles.warningBody]}
          numberOfLines={2}
        >
          {notice.body}
        </Text>
      </View>
      <View style={[styles.pill, isDanger ? styles.dangerPill : styles.warningPill]}>
        <Text style={styles.pillText}>View</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
  },
  warningBanner: {
    backgroundColor: "#FEF3C7",
    borderBottomColor: "#FCD34D",
  },
  dangerBanner: {
    backgroundColor: "#FEE2E2",
    borderBottomColor: "#FCA5A5",
  },
  textWrap: { flex: 1, gap: 2 },
  title: {
    fontSize: 13,
    fontWeight: "800",
  },
  body: {
    ...typography.small,
    lineHeight: 16,
  },
  warningText: { color: "#92400E" },
  warningBody: { color: "#78350F" },
  dangerText: { color: "#991B1B" },
  dangerBody: { color: "#7F1D1D" },
  pill: {
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  warningPill: { backgroundColor: "#92400E" },
  dangerPill: { backgroundColor: "#B91C1C" },
  pillText: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.textOnDark,
  },
});
