import React, { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, StyleSheet, Alert, RefreshControl } from "react-native";
import { router } from "expo-router";
import { callBridge } from "../../lib/superadmin/bridge-client";
import {
  DEFAULT_INVITE_EXPIRY_DAYS,
  DEFAULT_PAYMENT_TERM,
  EXPIRY_OPTIONS,
  INVITE_STATUS_LABELS,
  INVITE_STATUS_TONES,
  PAYMENT_TERM_OPTIONS,
  SETUP_LINK_TTL_DAYS,
  canRevokeInvite,
  fullLink,
  inviteStatus,
  inviteStatusLine,
  paymentTermLabel,
  shareMessage,
  validatePaidCustomerForm,
  validateSignupLinkForm,
  type ExpiryKey,
  type InviteRow,
  type PaymentTerm,
} from "../../lib/superadmin/links";
import { LoadingState } from "../../components/LoadingState";
import { ScreenHeader } from "../../components/superadmin/ScreenHeader";
import { FilterChips } from "../../components/superadmin/FilterChips";
import { Pill } from "../../components/superadmin/Pill";
import { FormButton, FormError, FormField } from "../../components/superadmin/FormField";
import { OneTimeLink } from "../../components/superadmin/OneTimeLink";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

interface PaidCustomer {
  id: string;
  name: string;
  businessName: string | null;
  email: string;
  paymentTerm: string | null;
  createdAt: string;
}

interface IssuedLink {
  link: string;
  message: string;
}

const EMPTY_SIGNUP = {
  label: "",
  paymentTerm: DEFAULT_PAYMENT_TERM as PaymentTerm,
  expiry: String(DEFAULT_INVITE_EXPIRY_DAYS) as ExpiryKey,
  notes: "",
};

const EMPTY_PAID = {
  name: "",
  businessName: "",
  email: "",
  phone: "",
  paymentTerm: DEFAULT_PAYMENT_TERM as PaymentTerm,
  notes: "",
};

export default function SetupLinksScreen() {
  const [invites, setInvites] = useState<InviteRow[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [isSignupOpen, setIsSignupOpen] = useState(false);
  const [signup, setSignup] = useState(EMPTY_SIGNUP);
  const [signupError, setSignupError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [signupIssued, setSignupIssued] = useState<IssuedLink | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [paid, setPaid] = useState(EMPTY_PAID);
  const [paidError, setPaidError] = useState<string | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  const [paidIssued, setPaidIssued] = useState<IssuedLink | null>(null);

  const [customers, setCustomers] = useState<PaidCustomer[] | null>(null);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  const [reissued, setReissued] = useState<(IssuedLink & { id: string }) | null>(null);

  const loadCustomers = useCallback(async () => {
    const result = await callBridge<{ customers: PaidCustomer[] }>("paid-customers");
    if (!result.ok) {
      setCustomersError(result.error);
      return;
    }
    setCustomersError(null);
    setCustomers(result.data.customers ?? []);
  }, []);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const reissueSetupLink = async (customer: PaidCustomer) => {
    setReissuingId(customer.id);
    const result = await callBridge<{ path: string }>("lead-setup-link", { leadId: customer.id });
    setReissuingId(null);
    if (!result.ok || !result.data?.path) {
      Alert.alert("Could not make the link", result.ok ? "Try again." : result.error);
      return;
    }
    const link = fullLink(result.data.path);
    setReissued({ id: customer.id, link, message: shareMessage("setup", link, customer.name) });
  };

  const handleReissue = (customer: PaidCustomer) => {
    Alert.alert(
      "Make a new set-up link?",
      `This makes a new set-up link for ${customer.businessName || customer.name}. Any older link stops working.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Make link", onPress: () => void reissueSetupLink(customer) },
      ],
    );
  };

  const load = useCallback(async () => {
    const result = await callBridge<{ invites: InviteRow[] }>("invites-list");
    setNowMs(Date.now());
    if (!result.ok) {
      setListError(result.error);
      setInvites((current) => current ?? []);
      return;
    }
    setListError(null);
    setInvites(result.data?.invites ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await Promise.all([load(), loadCustomers()]);
    setIsRefreshing(false);
  };

  // ---- Sign-up links ----

  const handleCreate = async () => {
    const checked = validateSignupLinkForm(signup);
    if (!checked.ok) {
      setSignupError(checked.error);
      return;
    }
    setSignupError(null);
    setIsCreating(true);
    const result = await callBridge<{ path: string; invite: InviteRow }>(
      "invite-create",
      { ...checked.payload },
    );
    setIsCreating(false);
    if (!result.ok || !result.data?.path) {
      setSignupError(result.ok ? "The link could not be made. Try again." : result.error);
      return;
    }
    const link = fullLink(result.data.path);
    setSignupIssued({ link, message: shareMessage("signup", link) });
    setSignup(EMPTY_SIGNUP);
    setIsSignupOpen(false);
    void load();
  };

  const handleRevoke = (invite: InviteRow) => {
    Alert.alert(
      "Turn off this link?",
      `"${invite.label}" will stop working. Anyone who has it can no longer sign up with it. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Turn off",
          style: "destructive",
          onPress: async () => {
            setRevokingId(invite.id);
            const result = await callBridge<unknown>("invite-revoke", { id: invite.id });
            setRevokingId(null);
            if (!result.ok) {
              Alert.alert("Could not turn off the link", result.error);
            }
            await load();
          },
        },
      ],
    );
  };

  // ---- Paid customer ----

  const handleInvitePaid = async () => {
    const checked = validatePaidCustomerForm(paid);
    if (!checked.ok) {
      setPaidError(checked.error);
      return;
    }
    setPaidError(null);
    setIsInviting(true);
    const result = await callBridge<{ leadId: string; path: string }>(
      "invite-paid-customer",
      { ...checked.payload },
    );
    setIsInviting(false);
    if (!result.ok || !result.data?.path) {
      setPaidError(result.ok ? "The link could not be made. Try again." : result.error);
      return;
    }
    const link = fullLink(result.data.path);
    setPaidIssued({ link, message: shareMessage("setup", link, checked.payload.name) });
    setPaid(EMPTY_PAID);
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />}
    >
      <ScreenHeader
        title="Set-up links"
        subtitle="Sign-up links and paid customer invites"
        onBack={() => router.back()}
      />

      <View style={styles.body}>
        {/* ---- Sign-up links ---- */}
        <Text style={styles.sectionTitle}>Sign-up links</Text>
        <Text style={styles.hint}>
          A sign-up link lets one customer sign up on the plan you pick. It works once.
        </Text>

        {signupIssued ? (
          <OneTimeLink
            title="Sign-up link ready"
            link={signupIssued.link}
            message={signupIssued.message}
            note="It works once, until the expiry you picked."
            onDone={() => setSignupIssued(null)}
          />
        ) : isSignupOpen ? (
          <View style={styles.card}>
            <FormField
              label="Who is it for?"
              value={signup.label}
              onChange={(label) => setSignup((s) => ({ ...s, label }))}
              placeholder="Juan's Kitchen"
            />
            <FilterChips
              caption="Plan"
              options={PAYMENT_TERM_OPTIONS}
              selected={signup.paymentTerm}
              onSelect={(paymentTerm) => setSignup((s) => ({ ...s, paymentTerm }))}
            />
            <FilterChips
              caption="Link expires after"
              options={EXPIRY_OPTIONS}
              selected={signup.expiry}
              onSelect={(expiry) => setSignup((s) => ({ ...s, expiry }))}
            />
            <FormField
              label="Notes (optional, only staff see these)"
              value={signup.notes}
              onChange={(notes) => setSignup((s) => ({ ...s, notes }))}
              multiline
            />
            <FormError message={signupError} />
            <FormButton
              label={isCreating ? "Making the link…" : "Make the link"}
              onPress={() => void handleCreate()}
              disabled={isCreating}
            />
            <FormButton
              label="Cancel"
              variant="secondary"
              onPress={() => {
                setIsSignupOpen(false);
                setSignupError(null);
              }}
              disabled={isCreating}
            />
          </View>
        ) : (
          <FormButton label="New sign-up link" onPress={() => setIsSignupOpen(true)} />
        )}

        {invites === null ? (
          <LoadingState message="Loading links…" />
        ) : (
          <>
            {listError ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{listError}</Text>
                <FormButton label="Try again" variant="secondary" compact onPress={() => void load()} />
              </View>
            ) : null}
            {invites.length === 0 && !listError ? (
              <Text style={styles.muted}>No sign-up links yet.</Text>
            ) : null}
            {invites.length > 0 ? (
              <View style={styles.listCard}>
                {invites.map((invite, index) => {
                  const status = inviteStatus(invite, nowMs);
                  return (
                    <View key={invite.id} style={[styles.inviteRow, index > 0 && styles.rowDivided]}>
                      <View style={styles.inviteHead}>
                        <Text style={styles.inviteLabel} numberOfLines={2}>
                          {invite.label}
                        </Text>
                        <Pill label={INVITE_STATUS_LABELS[status]} tone={INVITE_STATUS_TONES[status]} />
                      </View>
                      <Text style={styles.inviteMeta}>{paymentTermLabel(invite.paymentTerm)}</Text>
                      <Text style={styles.inviteMeta}>{inviteStatusLine(invite, nowMs)}</Text>
                      {invite.notes ? <Text style={styles.inviteNotes}>{invite.notes}</Text> : null}
                      {canRevokeInvite(invite, nowMs) ? (
                        <View style={styles.rowAction}>
                          <FormButton
                            label={revokingId === invite.id ? "Turning off…" : "Turn off"}
                            variant="danger"
                            compact
                            onPress={() => handleRevoke(invite)}
                            disabled={revokingId !== null}
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        )}

        {/* ---- Paid customer ---- */}
        <Text style={styles.sectionTitle}>Invite a paid customer</Text>
        <Text style={styles.hint}>
          For a customer who already paid outside the website (cash, bank transfer, Messenger). This saves them as a
          paid customer and makes their store set-up link.
        </Text>

        {paidIssued ? (
          <OneTimeLink
            title="Set-up link ready"
            link={paidIssued.link}
            message={paidIssued.message}
            note={`This link expires in ${SETUP_LINK_TTL_DAYS} days.`}
            onDone={() => setPaidIssued(null)}
          />
        ) : (
          <View style={styles.card}>
            <FormField
              label="Business name"
              value={paid.businessName}
              onChange={(businessName) => setPaid((s) => ({ ...s, businessName }))}
              placeholder="Juan's Kitchen"
            />
            <FormField
              label="Owner name"
              value={paid.name}
              onChange={(name) => setPaid((s) => ({ ...s, name }))}
              placeholder="Juan dela Cruz"
              autoCapitalize="words"
            />
            <FormField
              label="Email"
              hint="This becomes their login."
              value={paid.email}
              onChange={(email) => setPaid((s) => ({ ...s, email }))}
              placeholder="juan@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <FormField
              label="Mobile number"
              value={paid.phone}
              onChange={(phone) => setPaid((s) => ({ ...s, phone }))}
              placeholder="0917 123 4567"
              keyboardType="phone-pad"
              autoCapitalize="none"
            />
            <FilterChips
              caption="Plan they paid for"
              options={PAYMENT_TERM_OPTIONS}
              selected={paid.paymentTerm}
              onSelect={(paymentTerm) => setPaid((s) => ({ ...s, paymentTerm }))}
            />
            <FormField
              label="Notes (optional, only staff see these)"
              value={paid.notes}
              onChange={(notes) => setPaid((s) => ({ ...s, notes }))}
              multiline
            />
            <FormError message={paidError} />
            <FormButton
              label={isInviting ? "Saving…" : "Save and make the set-up link"}
              onPress={() => void handleInvitePaid()}
              disabled={isInviting}
            />
            <Text style={styles.hint}>The set-up link expires in {SETUP_LINK_TTL_DAYS} days.</Text>
          </View>
        )}

        {/* ---- Paid customers waiting to set up ---- */}
        <Text style={styles.sectionTitle}>Paid, not set up yet</Text>
        <Text style={styles.hint}>
          Customers marked paid whose store is not live yet. Send a new link if theirs expired or got lost.
        </Text>
        {reissued ? (
          <OneTimeLink
            title="New set-up link ready"
            link={reissued.link}
            message={reissued.message}
            note={`This link expires in ${SETUP_LINK_TTL_DAYS} days. Their older link no longer works.`}
            onDone={() => setReissued(null)}
          />
        ) : null}
        {customersError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{customersError}</Text>
            <FormButton label="Try again" onPress={() => void loadCustomers()} compact variant="secondary" />
          </View>
        ) : customers === null ? (
          <Text style={styles.muted}>Loading…</Text>
        ) : customers.length === 0 ? (
          <Text style={styles.muted}>No paid customers are waiting.</Text>
        ) : (
          <View style={styles.listCard}>
            {customers.map((customer, index) => (
              <View key={customer.id} style={[styles.inviteRow, index > 0 && styles.rowDivided]}>
                <Text style={styles.inviteLabel}>{customer.businessName || customer.name}</Text>
                <Text style={styles.inviteMeta}>
                  {customer.name} · {customer.email}
                  {customer.paymentTerm ? ` · ${paymentTermLabel(customer.paymentTerm)}` : ""}
                </Text>
                <View style={styles.rowAction}>
                  <FormButton
                    label={reissuingId === customer.id ? "Making…" : "Send new set-up link"}
                    onPress={() => handleReissue(customer)}
                    disabled={reissuingId !== null}
                    compact
                    variant="secondary"
                  />
                </View>
              </View>
            ))}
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
  sectionTitle: { ...typography.eyebrow, color: colors.textTertiary, marginTop: spacing.md },
  hint: { ...typography.caption, color: colors.textMuted },
  muted: { ...typography.caption, color: colors.textTertiary, paddingVertical: spacing.sm },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.sm,
  },
  listCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    ...shadow.sm,
  },
  errorCard: {
    backgroundColor: colors.dangerLight,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  errorText: { ...typography.caption, color: colors.danger },
  inviteRow: { paddingVertical: spacing.md, gap: 2 },
  rowDivided: { borderTopWidth: 1, borderTopColor: colors.separator },
  inviteHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  inviteLabel: { ...typography.body, color: colors.textPrimary, fontWeight: "700", flex: 1 },
  inviteMeta: { ...typography.caption, color: colors.textMuted },
  inviteNotes: { ...typography.small, color: colors.textSecondary, marginTop: 2 },
  rowAction: { alignSelf: "flex-start", marginTop: spacing.sm },
});
