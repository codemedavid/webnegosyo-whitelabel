import React from "react";
import { Pressable, Text, StyleSheet } from "react-native";
import { router } from "expo-router";
import { colors, typography, spacing, radius } from "../../theme/colors";
import { SUBSCRIPTION_ROUTE, useStoreSubscription } from "../../lib/billing/subscription";
import { billMessage, type BillMessage } from "../../lib/billing/current-bill";

const TONE: Record<BillMessage["tone"], { bg: string; text: string }> = {
  calm: { bg: colors.infoLight, text: colors.textPrimary },
  info: { bg: colors.infoLight, text: colors.textPrimary },
  warn: { bg: colors.warningLight, text: "#92400E" },
  urgent: { bg: colors.dangerLight, text: "#8C2A1E" },
};

/**
 * Home: due within 7 days, due today, late, on hold, or a receipt being
 * checked. Owner / store-wide only; nothing while paid ahead or before the
 * team confirms the plan. Opens the Subscription screen.
 */
export function SubscriptionDueBanner() {
  const { visible, data } = useStoreSubscription();
  const message = visible && data ? billMessage(data.bill) : null;
  if (!message) return null;
  const tone = TONE[message.tone];

  return (
    <Pressable
      onPress={() => router.push(SUBSCRIPTION_ROUTE)}
      style={[styles.banner, { backgroundColor: tone.bg }]}
      accessibilityRole="button"
      accessibilityLabel={`${message.title}. ${message.body}`}
      testID="subscription-due-banner"
    >
      <Text style={[styles.title, { color: tone.text }]}>{message.title}</Text>
      <Text style={[styles.body, { color: tone.text }]}>{message.body}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radius.lg, padding: spacing.md, gap: 2, marginBottom: spacing.md },
  title: { ...typography.body, fontWeight: "700" },
  body: { ...typography.caption },
});
