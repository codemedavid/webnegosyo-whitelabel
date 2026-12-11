import React from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, ActivityIndicator } from "react-native";
import { colors, typography, spacing, radius, shadow } from "../../theme/colors";
import { BackHeader } from "../../components/BackHeader";
import { useStoreSubscription } from "../../lib/billing/subscription";
import { billMessage, formatDayKey, formatPeso, type BillMessage } from "../../lib/billing/current-bill";

const TONE: Record<BillMessage["tone"], { bg: string; text: string }> = {
  calm: { bg: colors.infoLight, text: colors.textPrimary },
  info: { bg: colors.infoLight, text: colors.textPrimary },
  warn: { bg: colors.warningLight, text: "#92400E" },
  urgent: { bg: colors.dangerLight, text: "#8C2A1E" },
};

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, strong && styles.rowValueStrong]}>{value}</Text>
    </View>
  );
}

/**
 * The store's subscription: plan, amount, next billing date, what's due and
 * every payment on record. Read-only. No pay button, link or payment details
 * in the app (store rules); the owner pays with the team (web or Messenger).
 */
export default function SubscriptionScreen() {
  const { visible, data, isLoading, isRefetching, error, refetch } = useStoreSubscription();
  const bill = data?.bill;
  const message = bill ? billMessage(bill) : null;

  return (
    <View style={styles.screen}>
      <BackHeader title="Subscription" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
      >
        {!visible ? (
          <Text style={styles.muted}>Only the store owner can see the subscription.</Text>
        ) : isLoading && !data ? (
          <ActivityIndicator style={{ marginTop: spacing.xxl }} />
        ) : error && !data ? (
          <Text style={styles.muted}>Could not load your subscription. Pull down to try again.</Text>
        ) : bill ? (
          <>
            {message ? (
              <View style={[styles.notice, { backgroundColor: TONE[message.tone].bg }]} accessibilityRole="summary">
                <Text style={[styles.noticeTitle, { color: TONE[message.tone].text }]}>{message.title}</Text>
                <Text style={[styles.noticeBody, { color: TONE[message.tone].text }]}>{message.body}</Text>
              </View>
            ) : null}

            <View style={styles.card}>
              {bill.state === "not_set_up" ? (
                <Text style={styles.body}>
                  We are setting up your billing details. Your plan, amount and next billing date will show here.
                </Text>
              ) : (
                <>
                  <Row label="Plan" value={bill.planLabel ?? "Being confirmed"} />
                  {bill.planCode ? (
                    <Row
                      label={bill.billingMonths > 1 ? `Every ${bill.billingMonths} months` : "Each month"}
                      value={bill.state === "free" ? "Free" : formatPeso(bill.cyclePricePhp)}
                    />
                  ) : null}
                  {bill.dueDayKey && bill.state !== "free" && bill.state !== "cancelled" ? (
                    <Row label="Next billing date" value={formatDayKey(bill.dueDayKey)} strong />
                  ) : null}
                  {bill.paidThroughDayKey ? <Row label="Paid through" value={formatDayKey(bill.paidThroughDayKey)} /> : null}
                  {bill.amountDuePhp > 0 ? (
                    <Row
                      label={bill.billsOwed > 1 ? `Due now (${bill.billsOwed} bills)` : "Due now"}
                      value={formatPeso(bill.amountDuePhp)}
                      strong
                    />
                  ) : null}
                </>
              )}
              {data.pendingReceipts > 0 ? (
                <Text style={styles.note}>We are checking the receipt you sent. This takes up to 3 days.</Text>
              ) : null}
              {bill.state === "on_hold" || bill.state === "paused" ? (
                <Text style={styles.note}>Your store is still open and taking orders.</Text>
              ) : null}
            </View>

            <Text style={styles.sectionTitle}>Payments</Text>
            <View style={styles.card}>
              {data.payments.length === 0 ? (
                <Text style={styles.muted}>No payments recorded yet.</Text>
              ) : (
                data.payments.map((payment) => (
                  <View key={`${payment.paidAt}-${payment.periodStart}`} style={styles.payment}>
                    <Text style={styles.paymentAmount}>{formatPeso(payment.amountPhp)}</Text>
                    <Text style={styles.paymentPeriod}>
                      {formatDayKey(payment.periodStart)} – {formatDayKey(payment.periodEnd)}
                    </Text>
                  </View>
                ))
              )}
            </View>

            <Text style={styles.footer}>Questions about your bill? Contact WebNegosyo support.</Text>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl * 2, gap: spacing.md },
  notice: { borderRadius: radius.lg, padding: spacing.lg, gap: spacing.xs },
  noticeTitle: { ...typography.heading },
  noticeBody: { ...typography.body },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, ...shadow.sm },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md },
  rowLabel: { ...typography.body, color: colors.textMuted },
  rowValue: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  rowValueStrong: { fontSize: 17, fontWeight: "800" },
  body: { ...typography.body, color: colors.textPrimary },
  note: { ...typography.caption, color: colors.textMuted },
  muted: { ...typography.body, color: colors.textMuted },
  sectionTitle: { ...typography.eyebrow, color: colors.textMuted, marginTop: spacing.md },
  payment: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  paymentAmount: { ...typography.body, fontWeight: "700", color: colors.textPrimary },
  paymentPeriod: { ...typography.caption, color: colors.textMuted },
  footer: { ...typography.caption, color: colors.textMuted, textAlign: "center", marginTop: spacing.md },
});
