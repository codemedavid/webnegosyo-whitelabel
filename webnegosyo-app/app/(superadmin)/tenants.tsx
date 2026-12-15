import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  Alert,
} from "react-native";
import { router, type Href } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuthStore } from "../../stores/auth-store";
import { enterTenant } from "../../lib/impersonation";
import {
  FEATURE_FILTERS,
  filterTenants,
  tenantFeatureLabels,
  type TenantFeatureKey,
  type TenantListRow,
  type TenantStatusFilter,
} from "../../lib/tenant-list";
import { pluralize, tenantStatusTone, type Tone } from "../../lib/superadmin-ui";
import {
  formatPeso,
  formatSubscriptionDay,
  resolveSubscriptionAccess,
  SUBSCRIPTION_SELECT,
  type SubscriptionAccess,
  type TenantSubscriptionRow,
} from "../../lib/subscription";
import { LoadingState } from "../../components/LoadingState";
import { ErrorState } from "../../components/ErrorState";
import { EmptyState } from "../../components/EmptyState";
import { ScreenHeader } from "../../components/superadmin/ScreenHeader";
import { FormButton } from "../../components/superadmin/FormField";
import { SearchField } from "../../components/superadmin/SearchField";
import { FilterChips } from "../../components/superadmin/FilterChips";
import { TenantLogo } from "../../components/superadmin/TenantLogo";
import { Pill } from "../../components/superadmin/Pill";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

const TENANT_COLUMNS =
  "id, slug, name, is_active, logo_url, convex_deployment_url, convex_schema_version, order_backend, receipt_layout, customer_hub_enabled, loyalty_enabled, assistant_enabled, menu_engineering_enabled, bundles_enabled, app_enabled, lalamove_enabled";

const STATUS_FILTERS: readonly { key: TenantStatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
];

type SubFilter = "all" | "paused" | "dueSoon" | "overdue";

const SUB_FILTERS: readonly { key: SubFilter; label: string }[] = [
  { key: "all", label: "All subs" },
  { key: "paused", label: "Paused" },
  { key: "dueSoon", label: "Due soon" },
  { key: "overdue", label: "Overdue" },
];

function subscriptionPillMeta(access: SubscriptionAccess): { label: string; tone: Tone } {
  if (access.isUnbilled) {
    return { label: "Not billed", tone: { bg: colors.surfaceSubtle, text: colors.textSecondary } };
  }
  if (access.state === "paused") {
    const label =
      access.manualBlock === "cancelled"
        ? "Cancelled"
        : access.manualBlock === "paused"
          ? "Paused"
          : "Lapsed";
    return { label, tone: { bg: colors.dangerLight, text: colors.danger } };
  }
  if (access.state === "grace") {
    return { label: "In grace", tone: { bg: "#FEF3C7", text: "#92400E" } };
  }
  if (access.isDueSoon) {
    return { label: "Due soon", tone: { bg: "#FEF3C7", text: "#92400E" } };
  }
  return { label: "Paid", tone: { bg: "#DCFCE7", text: "#166534" } };
}

export default function TenantsScreen() {
  const [tenants, setTenants] = useState<TenantListRow[] | null>(null);
  const [subsByTenant, setSubsByTenant] = useState<Record<string, TenantSubscriptionRow>>({});
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busySubTenantId, setBusySubTenantId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<TenantStatusFilter>("all");
  const [subFilter, setSubFilter] = useState<SubFilter>("all");
  const [feature, setFeature] = useState<TenantFeatureKey | undefined>();

  const load = useCallback(async () => {
    // RLS grants a superadmin platform-wide reads, so this needs no server hop.
    const [tenantsRes, subsRes] = await Promise.all([
      supabase.from("tenants").select(TENANT_COLUMNS).order("name"),
      supabase.from("tenant_subscriptions").select(SUBSCRIPTION_SELECT),
    ]);

    if (tenantsRes.error) {
      setError(tenantsRes.error.message);
      setTenants([]);
      return;
    }
    setError(null);
    setTenants((tenantsRes.data ?? []) as TenantListRow[]);

    if (!subsRes.error && subsRes.data) {
      const map: Record<string, TenantSubscriptionRow> = {};
      for (const row of subsRes.data as TenantSubscriptionRow[]) {
        if (row.tenant_id) map[row.tenant_id] = row;
      }
      setSubsByTenant(map);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  }, [load]);

  const nowIso = new Date().toISOString();

  const accessByTenant = useMemo(() => {
    const map: Record<string, SubscriptionAccess> = {};
    for (const t of tenants ?? []) {
      map[t.id] = resolveSubscriptionAccess(subsByTenant[t.id] ?? null, nowIso);
    }
    return map;
  }, [tenants, subsByTenant, nowIso]);

  const visible = useMemo(() => {
    const base = filterTenants(tenants ?? [], { query, status, feature });
    if (subFilter === "all") return base;
    return base.filter((t) => {
      const access = accessByTenant[t.id];
      if (!access) return false;
      if (subFilter === "paused") return access.state === "paused";
      if (subFilter === "dueSoon") return access.isDueSoon;
      if (subFilter === "overdue") return access.daysOverdue > 0 || access.state === "grace";
      return true;
    });
  }, [tenants, query, status, feature, subFilter, accessByTenant]);

  const statusOptions = useMemo(() => {
    const rows = tenants ?? [];
    const counts: Record<TenantStatusFilter, number> = {
      all: rows.length,
      active: rows.filter((t) => t.is_active).length,
      inactive: rows.filter((t) => !t.is_active).length,
    };
    return STATUS_FILTERS.map((f) => ({ ...f, count: counts[f.key] }));
  }, [tenants]);

  const subFilterOptions = useMemo(() => {
    const rows = tenants ?? [];
    const counts: Record<SubFilter, number> = {
      all: rows.length,
      paused: rows.filter((t) => accessByTenant[t.id]?.state === "paused").length,
      dueSoon: rows.filter((t) => accessByTenant[t.id]?.isDueSoon).length,
      overdue: rows.filter(
        (t) => (accessByTenant[t.id]?.daysOverdue ?? 0) > 0 || accessByTenant[t.id]?.state === "grace"
      ).length,
    };
    return SUB_FILTERS.map((f) => ({ ...f, count: counts[f.key] }));
  }, [tenants, accessByTenant]);

  const handleToggleSubscriptionPause = (tenant: TenantListRow, currentlyPaused: boolean) => {
    const nextStatus = currentlyPaused ? "active" : "paused";
    const verb = currentlyPaused ? "Resume" : "Pause";
    Alert.alert(
      `${verb} subscription?`,
      currentlyPaused
        ? `Resume ${tenant.name}'s subscription? Access will follow their paid-through date.`
        : `Pause ${tenant.name}'s subscription? This immediately locks their POS and admin access until resumed.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: verb,
          style: currentlyPaused ? "default" : "destructive",
          onPress: async () => {
            setBusySubTenantId(tenant.id);
            const { error: upsertError } = await supabase
              .from("tenant_subscriptions")
              .upsert(
                {
                  tenant_id: tenant.id,
                  status: nextStatus,
                  updated_at: new Date().toISOString(),
                },
                { onConflict: "tenant_id" }
              );
            setBusySubTenantId(null);
            if (upsertError) {
              Alert.alert("Update failed", upsertError.message);
              return;
            }
            void load();
          },
        },
      ]
    );
  };

  const handleOpenAsMerchant = (tenant: TenantListRow) => {
    const state = useAuthStore.getState();
    // Hand over the whole row: a rebuilt literal here once dropped logo_url
    // and the impersonated reprint lost its logo block silently.
    useAuthStore.getState().setAuth(enterTenant(state, tenant));
    router.replace("/(main)/dashboard");
  };

  const handleClearFilters = () => {
    setQuery("");
    setStatus("all");
    setSubFilter("all");
    setFeature(undefined);
  };

  if (tenants === null)
    return <LoadingState fullScreen message="Loading restaurants…" />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  const isFiltered =
    query !== "" || status !== "all" || subFilter !== "all" || feature !== undefined;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} />
      }
    >
      <ScreenHeader
        eyebrow="Platform"
        title="Restaurants"
        subtitle={
          isFiltered
            ? `${visible.length} of ${tenants.length} shown`
            : pluralize(tenants.length, "restaurant")
        }
      />

      <View style={styles.body}>
        <View style={styles.headerActions}>
          <FormButton
            label="New store"
            compact
            onPress={() => router.push("/(superadmin)/tenant-new" as Href)}
          />
          <FormButton
            label="Sign-up and set-up links"
            variant="secondary"
            compact
            onPress={() => router.push("/(superadmin)/links" as Href)}
          />
        </View>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder="Search by name or slug"
        />

        <FilterChips
          caption="Status"
          options={statusOptions}
          selected={status}
          onSelect={setStatus}
        />

        <FilterChips
          caption="Subscription"
          options={subFilterOptions}
          selected={subFilter}
          onSelect={setSubFilter}
        />

        <FilterChips
          caption="Feature"
          options={FEATURE_FILTERS}
          selected={feature}
          // Tapping the active feature clears it — these are toggles, not a
          // radio group, so there must be a way back to "any feature".
          onSelect={(key) => setFeature(feature === key ? undefined : key)}
        />

        {visible.length === 0 ? (
          <View style={styles.emptyBlock}>
            <EmptyState message="No restaurants match these filters" />
            {isFiltered ? (
              <TouchableOpacity
                onPress={handleClearFilters}
                activeOpacity={0.8}
                style={styles.clearFilters}
              >
                <Text style={styles.clearFiltersText}>Clear filters</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          visible.map((tenant) => {
            const tone = tenantStatusTone(tenant.is_active);
            const features = tenantFeatureLabels(tenant);
            const subAccess = accessByTenant[tenant.id];
            const subPill = subAccess ? subscriptionPillMeta(subAccess) : null;
            const isManuallyPaused = subAccess?.manualBlock === "paused";
            const isCancelled = subAccess?.manualBlock === "cancelled";
            const isSubBusy = busySubTenantId === tenant.id;
            return (
              <View key={tenant.id} style={styles.card}>
                <TouchableOpacity
                  style={styles.cardHeader}
                  onPress={() =>
                    router.push(`/(superadmin)/tenant/${tenant.id}` as Href)
                  }
                  activeOpacity={0.7}
                >
                  <TenantLogo
                    name={tenant.name}
                    logoUrl={tenant.logo_url}
                    seed={tenant.id}
                  />
                  <View style={styles.cardHeading}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      {tenant.name}
                    </Text>
                    <Text style={styles.cardSlug}>/{tenant.slug}</Text>
                  </View>
                  <Pill label={tenant.is_active ? "Active" : "Inactive"} tone={tone} />
                </TouchableOpacity>

                {subAccess && subPill ? (
                  <View style={styles.subStrip}>
                    <View style={styles.subStripInfo}>
                      <View style={styles.subStripTop}>
                        <Pill label={subPill.label} tone={subPill.tone} />
                        <Text style={styles.subPrice}>
                          {formatPeso(subAccess.monthlyPricePhp)}/mo
                        </Text>
                      </View>
                      <Text style={styles.subMeta}>
                        {subAccess.paidThroughDayKey
                          ? `Paid through ${formatSubscriptionDay(subAccess.paidThroughDayKey)}${
                              subAccess.daysUntilDue !== null
                                ? ` · ${subAccess.daysUntilDue}d left`
                                : subAccess.daysOverdue > 0
                                  ? ` · ${subAccess.daysOverdue}d overdue`
                                  : ""
                            }`
                          : "No paid-through date set"}
                      </Text>
                    </View>
                    {!isCancelled ? (
                      <TouchableOpacity
                        style={[
                          styles.subToggleBtn,
                          isManuallyPaused ? styles.subResumeBtn : styles.subPauseBtn,
                          isSubBusy && { opacity: 0.5 },
                        ]}
                        onPress={() =>
                          handleToggleSubscriptionPause(tenant, isManuallyPaused)
                        }
                        disabled={isSubBusy}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.subToggleText,
                            isManuallyPaused
                              ? styles.subResumeText
                              : styles.subPauseText,
                          ]}
                        >
                          {isSubBusy
                            ? "…"
                            : isManuallyPaused
                              ? "Resume"
                              : "Pause"}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}

                {features.length > 0 ? (
                  <View style={styles.featureRow}>
                    {features.map((label) => (
                      <View key={label} style={styles.featureChip}>
                        <Text style={styles.featureText}>{label}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.noFeatures}>No optional features enabled</Text>
                )}

                <View style={styles.actionRow}>
                  {/* Manage is the primary action: editing is the common task,
                      while impersonation is deliberately the quieter one. */}
                  <TouchableOpacity
                    style={styles.primaryButton}
                    onPress={() =>
                      router.push(`/(superadmin)/tenant/${tenant.id}` as Href)
                    }
                    activeOpacity={0.85}
                  >
                    <Text style={styles.primaryButtonText}>Manage</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => handleOpenAsMerchant(tenant)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.secondaryButtonText}>Open store ↗</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl * 2 },
  body: { padding: spacing.lg, gap: spacing.md },

  emptyBlock: { alignItems: "center", gap: spacing.sm },
  clearFilters: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.separator,
    backgroundColor: colors.card,
  },
  clearFiltersText: { ...typography.caption, color: colors.textPrimary, fontWeight: "700" },

  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.sm,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  cardHeading: { flex: 1, gap: 1 },
  cardTitle: { ...typography.heading, color: colors.textPrimary },
  cardSlug: { ...typography.small, color: colors.textTertiary },

  subStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  subStripInfo: { flex: 1, gap: 4 },
  subStripTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  subPrice: { fontSize: 13, fontWeight: "700", color: colors.textPrimary },
  subMeta: { ...typography.small, color: colors.textSecondary },
  subToggleBtn: {
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
  },
  subPauseBtn: {
    backgroundColor: colors.dangerLight,
    borderColor: "#FCA5A5",
  },
  subResumeBtn: {
    backgroundColor: "#DCFCE7",
    borderColor: "#86EFAC",
  },
  subToggleText: { fontSize: 12, fontWeight: "700" },
  subPauseText: { color: colors.danger },
  subResumeText: { color: "#166534" },

  featureRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  featureChip: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  featureText: { ...typography.small, color: colors.textSecondary, fontWeight: "600" },
  noFeatures: { ...typography.small, color: colors.textTertiary, fontStyle: "italic" },

  actionRow: { flexDirection: "row", gap: spacing.sm },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: "center",
  },
  primaryButtonText: { color: colors.textOnDark, fontSize: 15, fontWeight: "700" },
  secondaryButton: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.separator,
  },
  secondaryButtonText: { color: colors.textPrimary, fontSize: 15, fontWeight: "700" },
});
