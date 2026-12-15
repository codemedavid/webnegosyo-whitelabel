import React, { useState } from "react";
import { View, Text, ScrollView, StyleSheet, Alert, Image } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { callBridge } from "../../../lib/superadmin/bridge-client";
import {
  PAYMENT_METHODS,
  checkPaymentForm,
  receiptMimeOf,
  type PaymentForm,
} from "../../../lib/superadmin/collections";
import { pickReceiptImage, type PickedImage } from "../../../lib/image-picker";
import { readLocalFile } from "../../../lib/local-file";
import { formatPeso } from "../../../lib/format";
import { ScreenHeader } from "../../../components/superadmin/ScreenHeader";
import { FilterChips } from "../../../components/superadmin/FilterChips";
import { FormButton, FormError, FormField } from "../../../components/superadmin/FormField";
import { colors, radius, shadow, spacing, typography } from "../../../theme/colors";

const METHOD_OPTIONS = PAYMENT_METHODS.map((method) => ({ key: method, label: method }));

/** Receipts over 5 MB are refused by the bucket; say so before uploading. */
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/**
 * Upload the receipt photo through a one-time link the web makes for this
 * client, and return its path for the payment. The photo goes to a private
 * bucket; only a super admin can open it later, through a short-lived link.
 */
async function uploadReceipt(tenantId: string, image: PickedImage): Promise<{ path: string } | { error: string }> {
  const mime = receiptMimeOf(image.mimeType);
  if (!mime) return { error: "Attach a JPG, PNG or WebP photo." };
  const file = await readLocalFile(image.uri);
  if (file.size > MAX_RECEIPT_BYTES) return { error: "The photo is over 5 MB. Pick a smaller one." };

  const signed = await callBridge<{ path: string; signedUrl: string }>("receipt-upload-url", {
    tenantId,
    contentType: mime,
  });
  if (!signed.ok) return { error: signed.error };

  try {
    const response = await fetch(signed.data.signedUrl, {
      method: "PUT",
      headers: { "Content-Type": mime, "x-upsert": "false" },
      body: file,
    });
    if (!response.ok) return { error: "The photo did not upload. Try again." };
  } catch {
    return { error: "The photo did not upload. Check your connection and try again." };
  }
  return { path: signed.data.path };
}

export default function RecordPaymentScreen() {
  const { id, name, price } = useLocalSearchParams<{ id: string; name?: string; price?: string }>();
  const monthly = Number(price);
  const [form, setForm] = useState<PaymentForm>({
    amount: Number.isFinite(monthly) && monthly > 0 ? String(monthly) : "",
    months: "1",
    method: "GCash",
    reference: "",
    note: "",
  });
  const [receipt, setReceipt] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const set = (key: keyof PaymentForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const handlePickReceipt = async () => {
    const outcome = await pickReceiptImage();
    if (outcome.status === "permission-denied") {
      Alert.alert("Photo access needed", "Allow photo access to attach a receipt.");
      return;
    }
    if (outcome.status === "unavailable") {
      Alert.alert("Not available", "Attaching photos isn't supported in this build.");
      return;
    }
    if (outcome.status === "picked") setReceipt(outcome.image);
  };

  const save = async () => {
    const checked = checkPaymentForm(form);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError(null);
    setIsSaving(true);
    let receiptPath: string | null = null;
    if (receipt) {
      const uploaded = await uploadReceipt(id, receipt);
      if ("error" in uploaded) {
        setIsSaving(false);
        setError(uploaded.error);
        return;
      }
      receiptPath = uploaded.path;
    }
    const result = await callBridge<unknown>("mark-paid", { tenantId: id, ...checked.payload, receiptPath });
    setIsSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    Alert.alert("Payment recorded", `${formatPeso(checked.payload.amountPhp)} for ${name ?? "this client"}.`, [
      { text: "OK", onPress: () => router.back() },
    ]);
  };

  const confirm = () => {
    const checked = checkPaymentForm(form);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    const months = checked.payload.periodMonths;
    Alert.alert(
      "Record this payment?",
      `${formatPeso(checked.payload.amountPhp)} by ${checked.payload.method}, covering ${months} ${months === 1 ? "month" : "months"}. Their access is extended right away.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Record", onPress: () => void save() },
      ],
    );
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Record payment" subtitle={name ?? undefined} onBack={() => router.back()} />
      <View style={styles.body}>
        <View style={styles.card}>
          <FormField label="Amount received (₱)" value={form.amount} onChange={set("amount")} keyboardType="decimal-pad" />
          <FormField
            label="Months it covers"
            value={form.months}
            onChange={set("months")}
            keyboardType="number-pad"
            hint="Their paid-through date moves forward by this many months."
          />
          <FilterChips caption="Paid by" options={METHOD_OPTIONS} selected={form.method as (typeof PAYMENT_METHODS)[number]} onSelect={set("method")} />
          <FormField label="Reference number (optional)" value={form.reference} onChange={set("reference")} autoCapitalize="none" />
          <FormField label="Note (optional)" value={form.note} onChange={set("note")} multiline />

          <Text style={styles.label}>Receipt photo (optional)</Text>
          {receipt ? (
            <View style={styles.receiptRow}>
              <Image source={{ uri: receipt.uri }} style={styles.thumb} accessibilityLabel="Receipt photo" alt="Receipt photo" />
              <FormButton label="Remove" variant="secondary" compact onPress={() => setReceipt(null)} />
            </View>
          ) : (
            <FormButton label="Attach a photo" variant="secondary" compact onPress={() => void handlePickReceipt()} />
          )}

          <FormError message={error} />
          <FormButton label={isSaving ? "Saving…" : "Record payment"} onPress={confirm} disabled={isSaving} />
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, ...shadow.sm },
  label: { ...typography.caption, color: colors.textSecondary, fontWeight: "600" },
  receiptRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  thumb: { width: 72, height: 96, borderRadius: radius.sm, backgroundColor: colors.surfaceSubtle },
});
