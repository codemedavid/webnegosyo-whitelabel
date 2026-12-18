import React, { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, StyleSheet, Alert, Switch, RefreshControl } from "react-native";
import { useLocalSearchParams, router } from "expo-router";
import { supabase } from "../../../lib/supabase";
import { callBridge } from "../../../lib/superadmin/bridge-client";
import {
  PASSWORD_MIN,
  hasOwner,
  passwordError,
  sortLogins,
  validateNewLoginForm,
  type StoreLoginRow,
} from "../../../lib/superadmin/store-forms";
import { LoadingState } from "../../../components/LoadingState";
import { ErrorState } from "../../../components/ErrorState";
import { ScreenHeader } from "../../../components/superadmin/ScreenHeader";
import { Pill } from "../../../components/superadmin/Pill";
import { FormButton, FormError, FormField } from "../../../components/superadmin/FormField";
import { colors, radius, shadow, spacing, typography } from "../../../theme/colors";

const OWNER_TONE = { bg: colors.accentLight, text: colors.accent };

const EMPTY_NEW_LOGIN = { email: "", password: "", isOwner: false };

export default function StoreLoginsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const tenantId = typeof id === "string" ? id : "";

  const [storeName, setStoreName] = useState<string | null>(null);
  const [logins, setLogins] = useState<StoreLoginRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  /** The row whose action is running, so only that row shows it. */
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newLogin, setNewLogin] = useState(EMPTY_NEW_LOGIN);
  const [addError, setAddError] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);

  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetError, setResetError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) {
      setLoadError("No store was picked.");
      return;
    }
    // The name is only a heading; a failed read keeps the screen usable.
    void supabase
      .from("tenants")
      .select("name")
      .eq("id", tenantId)
      .maybeSingle()
      .then(
        ({ data }) => setStoreName((data as { name: string } | null)?.name ?? null),
        () => undefined,
      );

    const result = await callBridge<{ users: StoreLoginRow[] }>("staff-list", { tenantId });
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setLoadError(null);
    setLogins(sortLogins(result.data?.users ?? []));
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  };

  const storeHasOwner = logins ? hasOwner(logins) : false;

  // ---- Add ----

  const closeAdd = () => {
    setIsAddOpen(false);
    setNewLogin(EMPTY_NEW_LOGIN);
    setAddError(null);
  };

  const handleAdd = async () => {
    const checked = validateNewLoginForm(tenantId, newLogin);
    if (!checked.ok) {
      setAddError(checked.error);
      return;
    }
    if (checked.payload.isOwner && storeHasOwner) {
      setAddError("This store already has an owner. Add a regular login, then use Make owner to move it.");
      return;
    }
    setAddError(null);
    setIsAdding(true);
    const result = await callBridge<unknown>("staff-create", { ...checked.payload });
    setIsAdding(false);
    if (!result.ok) {
      setAddError(result.error);
      return;
    }
    // The password is not kept or shown again.
    closeAdd();
    Alert.alert("Login added", `${checked.payload.email} can now sign in to this store.`);
    await load();
  };

  // ---- Reset password ----

  const openReset = (userId: string) => {
    setResetUserId(userId);
    setResetPassword("");
    setResetError(null);
  };

  const closeReset = () => {
    setResetUserId(null);
    setResetPassword("");
    setResetError(null);
  };

  const handleReset = async (login: StoreLoginRow) => {
    const problem = passwordError(resetPassword);
    if (problem) {
      setResetError(problem);
      return;
    }
    setResetError(null);
    setBusyUserId(login.user_id);
    const result = await callBridge<unknown>("staff-reset-password", {
      tenantId,
      userId: login.user_id,
      password: resetPassword,
    });
    setBusyUserId(null);
    if (!result.ok) {
      setResetError(result.error);
      return;
    }
    closeReset();
    Alert.alert("Password changed", `${login.email} signs in with the new password from now on.`);
  };

  // ---- Owner and remove ----

  const handleMakeOwner = (login: StoreLoginRow) => {
    Alert.alert(
      "Make this login the owner?",
      `${login.email} becomes the store's owner. A store has one owner, so the current owner becomes a regular login.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Make owner",
          onPress: async () => {
            setBusyUserId(login.user_id);
            const result = await callBridge<unknown>("staff-set-owner", { tenantId, userId: login.user_id });
            setBusyUserId(null);
            if (!result.ok) Alert.alert("Could not change the owner", result.error);
            await load();
          },
        },
      ],
    );
  };

  const handleRemove = (login: StoreLoginRow) => {
    Alert.alert(
      "Remove this login?",
      `${login.email} will no longer be able to sign in, and the login is deleted. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            setBusyUserId(login.user_id);
            const result = await callBridge<unknown>("staff-remove", { tenantId, userId: login.user_id });
            setBusyUserId(null);
            if (!result.ok) Alert.alert("Could not remove the login", result.error);
            if (resetUserId === login.user_id) closeReset();
            await load();
          },
        },
      ],
    );
  };

  if (loadError && logins === null) {
    return <ErrorState message={loadError} onRetry={() => void load()} />;
  }
  if (logins === null) return <LoadingState fullScreen message="Loading logins…" />;

  const isAnyBusy = busyUserId !== null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
    >
      <ScreenHeader
        title="Store logins"
        subtitle={storeName ?? undefined}
        onBack={() => router.back()}
      />

      <View style={styles.body}>
        <Text style={styles.hint}>
          These are the emails that can sign in to this store&apos;s admin. Passwords are never shown after saving.
        </Text>

        {loadError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{loadError}</Text>
          </View>
        ) : null}

        {isAddOpen ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Add a login</Text>
            <FormField
              label="Email"
              value={newLogin.email}
              onChange={(email) => setNewLogin((s) => ({ ...s, email }))}
              placeholder="owner@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <FormField
              label="Password"
              hint={`At least ${PASSWORD_MIN} characters. Give it to them yourself; it is not shown again.`}
              value={newLogin.password}
              onChange={(password) => setNewLogin((s) => ({ ...s, password }))}
              autoCapitalize="none"
              secureTextEntry
            />
            <View style={[styles.toggleRow, storeHasOwner && styles.toggleDisabled]}>
              <View style={styles.toggleText}>
                <Text style={styles.toggleLabel}>Owner</Text>
                <Text style={styles.toggleDescription}>
                  {storeHasOwner
                    ? "This store already has an owner. Use Make owner on a login to move it."
                    : "The owner can manage the store's staff."}
                </Text>
              </View>
              <Switch
                value={newLogin.isOwner && !storeHasOwner}
                onValueChange={(isOwner) => setNewLogin((s) => ({ ...s, isOwner }))}
                disabled={storeHasOwner || isAdding}
              />
            </View>
            <FormError message={addError} />
            <FormButton
              label={isAdding ? "Adding…" : "Add login"}
              onPress={() => void handleAdd()}
              disabled={isAdding}
            />
            <FormButton label="Cancel" variant="secondary" onPress={closeAdd} disabled={isAdding} />
          </View>
        ) : (
          <FormButton label="Add a login" onPress={() => setIsAddOpen(true)} />
        )}

        {logins.length === 0 ? (
          <Text style={styles.muted}>This store has no logins yet.</Text>
        ) : (
          <View style={styles.listCard}>
            {logins.map((login, index) => {
              const isBusy = busyUserId === login.user_id;
              const isResetting = resetUserId === login.user_id;
              return (
                <View key={login.user_id} style={[styles.row, index > 0 && styles.rowDivided]}>
                  <View style={styles.rowHead}>
                    <Text style={styles.email} numberOfLines={1} selectable>
                      {login.email}
                    </Text>
                    {login.is_owner ? <Pill label="Owner" tone={OWNER_TONE} /> : null}
                  </View>
                  {login.created_at ? (
                    <Text style={styles.meta}>Added {login.created_at.slice(0, 10)}</Text>
                  ) : null}

                  {isResetting ? (
                    <View style={styles.resetForm}>
                      <FormField
                        label="New password"
                        hint={`At least ${PASSWORD_MIN} characters. It is not shown again after saving.`}
                        value={resetPassword}
                        onChange={setResetPassword}
                        autoCapitalize="none"
                        secureTextEntry
                        editable={!isBusy}
                      />
                      <FormError message={resetError} />
                      <View style={styles.actions}>
                        <FormButton
                          label={isBusy ? "Saving…" : "Save password"}
                          compact
                          onPress={() => void handleReset(login)}
                          disabled={isBusy}
                        />
                        <FormButton label="Cancel" variant="secondary" compact onPress={closeReset} disabled={isBusy} />
                      </View>
                    </View>
                  ) : (
                    <View style={styles.actions}>
                      <FormButton
                        label="Reset password"
                        variant="secondary"
                        compact
                        onPress={() => openReset(login.user_id)}
                        disabled={isAnyBusy}
                      />
                      {!login.is_owner ? (
                        <FormButton
                          label={isBusy ? "Working…" : "Make owner"}
                          variant="secondary"
                          compact
                          onPress={() => handleMakeOwner(login)}
                          disabled={isAnyBusy}
                        />
                      ) : null}
                      <FormButton
                        label="Remove"
                        variant="danger"
                        compact
                        onPress={() => handleRemove(login)}
                        disabled={isAnyBusy}
                      />
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },
  hint: { ...typography.caption, color: colors.textMuted },
  muted: { ...typography.caption, color: colors.textTertiary, paddingVertical: spacing.sm },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.sm,
  },
  cardTitle: { ...typography.heading, color: colors.textPrimary },
  listCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    ...shadow.sm,
  },
  errorCard: { backgroundColor: colors.dangerLight, borderRadius: radius.lg, padding: spacing.lg },
  errorText: { ...typography.caption, color: colors.danger },
  row: { paddingVertical: spacing.md, gap: spacing.xs },
  rowDivided: { borderTopWidth: 1, borderTopColor: colors.separator },
  rowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  email: { ...typography.body, color: colors.textPrimary, fontWeight: "700", flex: 1 },
  meta: { ...typography.small, color: colors.textMuted },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  resetForm: { gap: spacing.sm, marginTop: spacing.xs },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  toggleDisabled: { opacity: 0.5 },
  toggleText: { flex: 1 },
  toggleLabel: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  toggleDescription: { ...typography.small, color: colors.textTertiary },
});
