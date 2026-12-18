/**
 * Store screen extras for the super admin: due day, allowances, payments with
 * receipt photos, change history, and links to record a payment or manage the
 * store's logins.
 *
 * Every change goes through the server link (lib/superadmin/bridge-client.ts),
 * so the web runs its own super-admin check and writes the change history.
 * Deleting a store is not offered here; that stays on the web.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Linking, StyleSheet, Text, View } from "react-native";
import { router, type Href } from "expo-router";
import { supabase } from "../../lib/supabase";
import { bridgeErrorMessage, callBridge } from "../../lib/superadmin/bridge-client";
import { changeLabel } from "../../lib/superadmin/collections";
import {
  validateAllowances,
  validateDueDay,
} from "../../lib/superadmin/store-forms";
import { formatPeso, formatSubscriptionDay } from "../../lib/subscription";
import { FormButton, FormError, FormField } from "./FormField";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

interface PaymentEntry {
  id: string;
  amountPhp: number;
  periodStart: string | null;
  periodEnd: string | null;
  paidAt: string;
  method: string | null;
  reference: string | null;
  note: string | null;
  hasReceipt: boolean;
}

interface ChangeEntry {
  id: string;
  action: string;
  source: string | null;
  createdAt: string;
}

interface Props {
  tenantId: string;
  storeName: string;
  monthlyPricePhp: number;
  billingAnchorDate: string | null;
  /** Called after a change so the parent can reload the subscription. */
  onChanged: () => void;
}

const SHOWN_PAYMENTS = 10;
const SHOWN_CHANGES = 20;

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
}

export function StoreManagePanel({
  tenantId,
  storeName,
  monthlyPricePhp,
  billingAnchorDate,
  onChanged,
}: Props) {
  const [dueDay, setDueDay] = useState(billingAnchorDate ?? "");
  const [outlets, setOutlets] = useState("");
  const [staffPerBranch, setStaffPerBranch] = useState("");
  const [currentLimits, setCurrentLimits] = useState<{ outlets: number | null; staff: number | null }>({
    outlets: null,
    staff: null,
  });
  const [payments, setPayments] = useState<PaymentEntry[] | null>(null);
  const [changes, setChanges] = useState<ChangeEntry[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"due" | "limits" | "receipt" | null>(null);

  useEffect(() => {
    setDueDay(billingAnchorDate ?? "");
  }, [billingAnchorDate]);

  const loadLists = useCallback(async () => {
    const [paid, history, limits] = await Promise.all([
      callBridge<PaymentEntry[]>("payments", { tenantId }),
      callBridge<ChangeEntry[]>("change-history", { tenantId }),
      supabase
        .from("tenants")
        .select("max_outlets, max_staff_per_branch")
        .eq("id", tenantId)
        .maybeSingle(),
    ]);
    setPayments(paid.ok && Array.isArray(paid.data) ? paid.data : []);
    setChanges(history.ok && Array.isArray(history.data) ? history.data : []);
    const failed = !paid.ok ? paid : !history.ok ? history : null;
    setListError(failed ? failed.error : null);
    const row = limits.data as { max_outlets?: number | null; max_staff_per_branch?: number | null } | null;
    setCurrentLimits({ outlets: row?.max_outlets ?? null, staff: row?.max_staff_per_branch ?? null });
  }, [tenantId]);

  useEffect(() => {
    void loadLists();
  }, [loadLists]);

  const saveDueDay = async () => {
    const checked = validateDueDay(dueDay);
    if (!checked.ok) {
      setFormError(checked.error);
      return;
    }
    setFormError(null);
    setBusy("due");
    const result = await callBridge<unknown>("set-billing-anchor", {
      tenantId,
      anchorDate: checked.payload.anchorDate,
    });
    setBusy(null);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    Alert.alert("Saved", checked.payload.anchorDate ? "Due day updated." : "Due day cleared.");
    onChanged();
    void loadLists();
  };

  const saveAllowances = async () => {
    const checked = validateAllowances({ maxOutlets: outlets, maxStaffPerBranch: staffPerBranch });
    if (!checked.ok) {
      setFormError(checked.error);
      return;
    }
    setFormError(null);
    setBusy("limits");
    const result = await callBridge<unknown>("set-limits", { tenantId, ...checked.payload });
    setBusy(null);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    setOutlets("");
    setStaffPerBranch("");
    Alert.alert("Saved", "Allowances updated.");
    void loadLists();
  };

  const openReceipt = async (paymentId: string) => {
    setBusy("receipt");
    const result = await callBridge<{ url: string }>("receipt-link", { paymentId });
    setBusy(null);
    if (!result.ok || typeof result.data?.url !== "string" || !result.data.url.startsWith("https://")) {
      Alert.alert("Could not open the receipt", result.ok ? bridgeErrorMessage(500, null) : result.error);
      return;
    }
    // The link is signed for a few minutes only, so it is opened, never kept.
    await Linking.openURL(result.data.url);
  };

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.title}>Payments and logins</Text>
        <View style={styles.row}>
          <FormButton
            label="Record payment"
            compact
            onPress={() =>
              router.push(
                `/(superadmin)/payment/${tenantId}?name=${encodeURIComponent(storeName)}&price=${monthlyPricePhp}` as Href
              )
            }
          />
          <FormButton
            label="Store logins"
            variant="secondary"
            compact
            onPress={() => router.push(`/(superadmin)/tenant-team/${tenantId}` as Href)}
          />
        </View>

        <FormField
          label="Due day"
          value={dueDay}
          onChange={setDueDay}
          placeholder="2027-01-15"
          autoCapitalize="none"
          hint={
            billingAnchorDate
              ? `Now ${formatSubscriptionDay(billingAnchorDate)}. Leave blank to clear.`
              : "No due day set. Leave blank to keep it that way."
          }
        />
        <FormButton
          label={busy === "due" ? "Saving…" : "Save due day"}
          variant="secondary"
          compact
          disabled={busy !== null}
          onPress={() => void saveDueDay()}
        />

        <Text style={styles.subTitle}>Allowances</Text>
        <Text style={styles.muted}>
          Now {currentLimits.outlets ?? "default"} branches, {currentLimits.staff ?? "default"} staff per branch.
          Blank keeps a value as it is.
        </Text>
        <View style={styles.row}>
          <View style={styles.half}>
            <FormField label="Branches" value={outlets} onChange={setOutlets} keyboardType="numeric" />
          </View>
          <View style={styles.half}>
            <FormField
              label="Staff per branch"
              value={staffPerBranch}
              onChange={setStaffPerBranch}
              keyboardType="numeric"
            />
          </View>
        </View>
        <FormButton
          label={busy === "limits" ? "Saving…" : "Save allowances"}
          variant="secondary"
          compact
          disabled={busy !== null}
          onPress={() => void saveAllowances()}
        />
        <FormError message={formError} />
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Payments</Text>
        {listError ? <FormError message={listError} /> : null}
        {payments === null ? (
          <Text style={styles.muted}>Loading…</Text>
        ) : payments.length === 0 ? (
          <Text style={styles.muted}>No payments recorded yet.</Text>
        ) : (
          payments.slice(0, SHOWN_PAYMENTS).map((p) => (
            <View key={p.id} style={styles.listRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>
                  {formatPeso(p.amountPhp)} · {shortDate(p.paidAt)}
                </Text>
                <Text style={styles.muted} numberOfLines={2}>
                  {[p.method, p.reference, p.periodEnd ? `covers to ${formatSubscriptionDay(p.periodEnd)}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              {p.hasReceipt ? (
                <FormButton
                  label="Receipt"
                  variant="secondary"
                  compact
                  disabled={busy !== null}
                  onPress={() => void openReceipt(p.id)}
                />
              ) : null}
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Change history</Text>
        {changes === null ? (
          <Text style={styles.muted}>Loading…</Text>
        ) : changes.length === 0 ? (
          <Text style={styles.muted}>No changes recorded yet.</Text>
        ) : (
          changes.slice(0, SHOWN_CHANGES).map((c) => (
            <View key={c.id} style={styles.listRow}>
              <Text style={[styles.rowTitle, { flex: 1 }]}>{changeLabel(c.action)}</Text>
              <Text style={styles.muted}>
                {shortDate(c.createdAt)}
                {c.source === "app" ? " · app" : c.source === "web" ? " · web" : ""}
              </Text>
            </View>
          ))
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.sm,
  },
  title: { ...typography.heading, color: colors.textPrimary },
  subTitle: { ...typography.body, fontWeight: "700", color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textTertiary },
  row: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  half: { flex: 1, minWidth: 120 },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  rowTitle: { ...typography.body, color: colors.textPrimary },
});
