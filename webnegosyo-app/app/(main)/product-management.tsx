import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  RefreshControl,
  Switch,
  Alert,
} from "react-native";
import { router } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { FunctionReference } from "convex/server";
import { useAuthStore } from "../../stores/auth-store";
import { DEMO_READONLY_MESSAGE } from "../../lib/demo";
import { useSafeQuery } from "../../lib/hooks";
import { notifyMenuRevalidate } from "../../lib/menu-revalidate";
import { ingredientHref, productHref, NEW_PRODUCT_ID } from "../../lib/navigation";
import { ScreenHeader } from "../../components/ScreenHeader";
import { IconButton } from "../../components/IconButton";
import { Icon } from "../../components/Icon";
import type { Category } from "../../lib/products";
import {
  describeMenuAvailability,
  MENU_AVAILABILITY_LABEL,
} from "../../lib/menu-availability";
import type { Product } from "../../lib/products";
import { fetchDishProfits, profitBadgeFor, type ProfitTone } from "../../lib/dish-profits";
import {
  describeDishAvailabilityBlockers,
  findIngredientIdByName,
  setDishAvailability,
  type DishAvailabilityBlocker,
} from "../../lib/dish-availability";
import { loadIngredientIndex } from "../../lib/ingredient-service";
import { formatManilaTime } from "../../lib/activity/format";
import { moveId, reorderProducts, STALE_ARRANGEMENT_ERROR } from "../../lib/product-arrangement";
import type { MoveDirection } from "../../lib/categories";
import { useCategories, useMenuCatalogCache, useProducts } from "../../lib/query/use-products";
import { useRefetchOnScreenFocus } from "../../lib/query/use-screen-focus";
import { PLATFORM_STALE_MS } from "../../lib/query/query-client";
import { refreshWithMinSpinner } from "../../lib/query/pull-to-refresh";
import { colors, typography, spacing, radius, shadow } from "../../theme/colors";
import { formatPeso } from "../../lib/format";
import { useHasPermission } from "../../lib/use-has-permission";
import { LoadingState } from "../../components/LoadingState";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";

/** Same tones as the web menu list: 60%+ good, 30%+ fair, below that low. */
const PROFIT_BADGE: Record<ProfitTone, { background: string; text: string }> = {
  good: { background: colors.successLight, text: colors.success },
  ok: { background: colors.warningLight, text: colors.statusPending.text },
  low: { background: colors.dangerLight, text: colors.danger },
};

const getAllCostsRef = "productCosts:getAllCosts" as unknown as FunctionReference<"query">;

/** Never an empty list after a failed read: "no products" is a claim. */
const LOAD_ERROR = "Could not load products. Pull down to try again.";

const NO_PRODUCTS: Product[] = [];
const NO_CATEGORIES: Category[] = [];
const MOVE_CHEVRON_SIZE = 16;

/** A category arrangement the merchant made that the cache has not caught up with. */
interface PendingArrangement {
  categoryId: string;
  ids: string[];
}

/** `products` in the pending arrangement's order; anything it does not name goes last. */
function applyArrangement(products: readonly Product[], ids: readonly string[]): Product[] {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return [...products].sort(
    (a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length),
  );
}

interface ProductCost {
  menuItemId: string;
  costPrice: number;
}

export default function ProductManagementScreen() {
  const tenantId = useAuthStore((s) => s.tenantId);
  const tenantSlug = useAuthStore((s) => s.tenantSlug);

  // The shared, cached copies of `listProducts` and `listCategories`. This is
  // a TAB: it mounts once and is never unmounted, so its own mount-time read
  // would be the ONLY one of the launch — a dish added in the editor, or by
  // someone on the web admin, stayed invisible until the app was force-quit.
  const productsResource = useProducts(tenantId);
  const categoriesResource = useCategories(tenantId);
  const { patchProductAvailability, invalidate: invalidateCatalog } = useMenuCatalogCache();

  const products = productsResource.data ?? NO_PRODUCTS;
  const categories = categoriesResource.data ?? NO_CATEGORIES;
  const isLoading = productsResource.isLoading || categoriesResource.isLoading;
  const error =
    productsResource.error || categoriesResource.error ? LOAD_ERROR : null;

  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  /**
   * The order shown while a move is saving. A move writes several rows; until
   * they land and the catalog re-reads, the cache still holds the old order,
   * and the row would snap back under the merchant's thumb.
   */
  const [pending, setPending] = useState<PendingArrangement | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [productsSeen, setProductsSeen] = useState(products);
  if (productsSeen !== products) {
    setProductsSeen(products);
    if (!isSavingOrder) setPending(null);
  }

  // Dish costs belong to `costs`: the database returns none without it, so
  // the "set a cost" nudge would only mislead.
  const canSeeCosts = useHasPermission("costs");
  const { data: costs } = useSafeQuery<ProductCost[]>(getAllCostsRef, {});
  const costByItem = new Map((costs ?? []).map((c) => [c.menuItemId, c.costPrice]));
  // What each dish earns from its inventory recipe (else typed cost), smallest
  // size — the web's figures, so the app and web menu management agree. Null
  // on any failure: the badge falls back to the typed cost as before.
  const profitsResource = useQuery({
    queryKey: ["dish-profits", tenantId],
    queryFn: () => fetchDishProfits(tenantId),
    enabled: canSeeCosts && !!tenantId,
    staleTime: PLATFORM_STALE_MS,
  });
  const profitByItem = profitsResource.data ?? null;

  const { refetch: refetchProducts } = productsResource;
  const { refetch: refetchCategories } = categoriesResource;
  const { refetch: refetchProfits } = profitsResource;
  const load = useCallback(async () => {
    await Promise.all([
      refetchProducts(),
      refetchCategories(),
      canSeeCosts ? refetchProfits() : Promise.resolve(),
    ]);
  }, [refetchProducts, refetchCategories, refetchProfits, canSeeCosts]);

  // Coming back to the tab stands in for the mount this screen never gets
  // again — and only when the cache is actually stale, so ordinary tab
  // switching is not a round trip.
  const isBusy = isLoading || productsResource.isRefetching || categoriesResource.isRefetching;
  const dataUpdatedAt = Math.min(
    productsResource.dataUpdatedAt,
    categoriesResource.dataUpdatedAt,
  );
  useRefetchOnScreenFocus({
    enabled: !!tenantId,
    dataUpdatedAt,
    staleMs: PLATFORM_STALE_MS,
    isFetching: isBusy,
    refetch: load,
  });

  const onRefresh = useCallback(
    () => refreshWithMinSpinner([load], setRefreshing),
    [load],
  );

  /**
   * "Record a count" on the turn-back-on question: straight to the short
   * ingredient's page when it can be pinned down, else the Stock list.
   */
  const openStockFor = async (blocker: DishAvailabilityBlocker | undefined) => {
    if (!tenantId || !blocker) {
      router.push("/(main)/inventory");
      return;
    }
    try {
      const id =
        blocker.inventoryItemId ??
        findIngredientIdByName(await loadIngredientIndex(tenantId), blocker.name);
      router.push(id ? ingredientHref(id) : "/(main)/inventory");
    } catch {
      router.push("/(main)/inventory");
    }
  };

  /**
   * One save through the web route (`lib/dish-availability.ts`). The switch is
   * flipped optimistically and ALWAYS rolled back unless the server saved that
   * exact state — a re-enable the kitchen can't make comes back as a question,
   * never as a silently flipped switch.
   */
  const saveAvailability = async (product: Product, nextAvailable: boolean, sellAnyway: boolean) => {
    if (!tenantId) return;
    const rollback = patchProductAvailability(tenantId, product.id, nextAvailable);
    try {
      const result = await setDishAvailability({
        menuItemId: product.id,
        isAvailable: nextAvailable,
        sellAnyway,
      });

      if (result.status === "needs_confirmation") {
        rollback();
        askToTurnBackOn(product, result.blockers, result.sellAnywayUntil);
        return;
      }

      if (result.isAvailable !== nextAvailable) {
        rollback();
        patchProductAvailability(tenantId, product.id, result.isAvailable);
      }
      // The register sells from its own cached copy: 86'ing a dish here has to
      // reach it, or the cashier keeps ringing up something the kitchen pulled.
      void invalidateCatalog(tenantId);
      if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
    } catch (saveError) {
      rollback();
      Alert.alert(
        "Couldn't update availability",
        saveError instanceof Error ? saveError.message : "Please try again.",
      );
    }
  };

  const askToTurnBackOn = (
    product: Product,
    blockers: DishAvailabilityBlocker[],
    sellAnywayUntil: string,
  ) => {
    const copy = describeDishAvailabilityBlockers(product.name, blockers);
    const until = formatManilaTime(sellAnywayUntil);
    Alert.alert(copy.title, copy.message, [
      { text: "Record a count", onPress: () => void openStockFor(blockers[0]) },
      {
        text: until ? `Sell anyway until ${until}` : "Sell anyway for today",
        onPress: () => void saveAvailability(product, true, true),
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  const handleToggleAvailability = (product: Product) => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
    void saveAvailability(product, !product.is_available, false);
  };

  const handleCreate = () => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
    router.push(productHref(NEW_PRODUCT_ID));
  };

  const matching = products.filter((p) => {
    const matchesSearch = p.name.toLowerCase().includes(search.trim().toLowerCase());
    const matchesCategory = categoryFilter === "all" || p.category_id === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  // Arranging needs the WHOLE category on screen: an order set over a search
  // result would move products the merchant cannot see.
  const canArrange = categoryFilter !== "all" && search.trim() === "";
  const filtered =
    canArrange && pending?.categoryId === categoryFilter
      ? applyArrangement(matching, pending.ids)
      : matching;

  const handleMove = async (product: Product, direction: MoveDirection) => {
    if (useAuthStore.getState().isDemo) {
      Alert.alert("Demo mode", DEMO_READONLY_MESSAGE);
      return;
    }
    if (!tenantId || !canArrange || isSavingOrder) return;

    const previous = pending;
    const ids = moveId(
      filtered.map((p) => p.id),
      product.id,
      direction,
    );
    setPending({ categoryId: categoryFilter, ids });
    setIsSavingOrder(true);
    try {
      await reorderProducts(tenantId, categoryFilter, ids);
      // The register sells from its own cached copy, and the storefront is
      // ISR-cached: both must hear about the new order.
      void invalidateCatalog(tenantId);
      if (tenantSlug) void notifyMenuRevalidate(tenantId, tenantSlug);
    } catch (error) {
      setPending(previous);
      const isStale = error instanceof Error && error.message === STALE_ARRANGEMENT_ERROR;
      Alert.alert("Error", isStale ? STALE_ARRANGEMENT_ERROR : "Could not rearrange your products.");
    } finally {
      setIsSavingOrder(false);
    }
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="Products"
        subtitle="Create, edit, and price your menu"
        actions={
          <IconButton icon="plus" label="Add product" tone="primary" onPress={handleCreate} />
        }
      >
        <View style={styles.searchBox}>
          <Icon name="search" size={18} color={colors.textSecondary} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search products"
            placeholderTextColor={colors.textTertiary}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            accessibilityLabel="Search products by name"
          />
        </View>
      </ScreenHeader>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterScroll}
        contentContainerStyle={styles.filterRow}
      >
        <TouchableOpacity
          style={[styles.filterPill, categoryFilter === "all" && styles.filterPillActive]}
          onPress={() => setCategoryFilter("all")}
        >
          <Text
            style={[styles.filterPillText, categoryFilter === "all" && styles.filterPillTextActive]}
          >
            All
          </Text>
        </TouchableOpacity>
        {categories.map((cat) => (
          <TouchableOpacity
            key={cat.id}
            style={[styles.filterPill, categoryFilter === cat.id && styles.filterPillActive]}
            onPress={() => setCategoryFilter(cat.id)}
          >
            <Text
              style={[
                styles.filterPillText,
                categoryFilter === cat.id && styles.filterPillTextActive,
              ]}
            >
              {cat.name}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <Text style={styles.arrangeHint}>
        {canArrange
          ? "Use the arrows to set the order on your online menu and POS."
          : "Pick a category to arrange its order on your online menu and POS."}
      </Text>

      <ScrollView
        style={styles.list}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
      >
        {isLoading ? (
          <LoadingState message="Loading products..." />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : filtered.length === 0 ? (
          <EmptyState message="No products match your filters." />
        ) : (
          filtered.map((product, index) => {
            // Costs are `costs`: nothing at all for an account without it.
            const badge = canSeeCosts
              ? profitBadgeFor(product.price, profitByItem?.get(product.id), costByItem.get(product.id) ?? null)
              : null;
            return (
              <View key={product.id} style={styles.row}>
                <TouchableOpacity
                  style={styles.rowMain}
                  activeOpacity={0.7}
                  onPress={() => router.push(productHref(product.id))}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${product.name}`}
                >
                  <View style={styles.rowHeader}>
                    <Text style={styles.name} numberOfLines={1}>
                      {product.name}
                    </Text>
                    <Switch
                      value={product.is_available}
                      onValueChange={() => handleToggleAvailability(product)}
                      trackColor={{ false: colors.separator, true: colors.success }}
                    />
                  </View>
                  <View style={styles.metaRow}>
                    <Text style={styles.price}>{formatPeso(product.price)}</Text>
                    {/*
                      Only when the system pulled the dish, never when the
                      merchant switched it off — telling those two apart is the
                      entire reason `auto_disabled_at` exists.
                    */}
                    {describeMenuAvailability(product) === 'auto-hidden' ? (
                      <View style={[styles.marginBadge, { backgroundColor: colors.dangerLight }]}>
                        <Text style={[styles.marginBadgeText, { color: colors.danger }]}>
                          {MENU_AVAILABILITY_LABEL['auto-hidden']}
                        </Text>
                      </View>
                    ) : null}
                    {badge ? (
                      <View style={[styles.marginBadge, { backgroundColor: PROFIT_BADGE[badge.tone].background }]}>
                        <Text style={[styles.marginBadgeText, { color: PROFIT_BADGE[badge.tone].text }]}>
                          {badge.text}
                        </Text>
                      </View>
                    ) : canSeeCosts ? (
                      <Text style={styles.setCostHint}>Set cost in Products tab</Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
                {canArrange && (
                  <View style={styles.moveColumn}>
                    <TouchableOpacity
                      style={[styles.reorder, (index === 0 || isSavingOrder) && styles.reorderDisabled]}
                      disabled={index === 0 || isSavingOrder}
                      onPress={() => handleMove(product, "up")}
                      accessibilityRole="button"
                      accessibilityLabel={`Move ${product.name} up`}
                    >
                      <View style={styles.flip}>
                        <Icon name="chevron-down" size={MOVE_CHEVRON_SIZE} color={colors.textPrimary} />
                      </View>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.reorder,
                        (index === filtered.length - 1 || isSavingOrder) && styles.reorderDisabled,
                      ]}
                      disabled={index === filtered.length - 1 || isSavingOrder}
                      onPress={() => handleMove(product, "down")}
                      accessibilityRole="button"
                      accessibilityLabel={`Move ${product.name} down`}
                    >
                      <Icon name="chevron-down" size={MOVE_CHEVRON_SIZE} color={colors.textPrimary} />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    height: 44,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  searchInput: { flex: 1, ...typography.body, color: colors.textPrimary, padding: 0 },
  filterScroll: { flexGrow: 0, flexShrink: 0 },
  filterRow: { paddingHorizontal: spacing.xl, gap: spacing.sm, paddingBottom: spacing.sm, alignItems: "center" },
  filterPill: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  filterPillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterPillText: { ...typography.caption, color: colors.textSecondary, fontWeight: "500" },
  filterPillTextActive: { color: colors.textOnDark },
  list: { flex: 1 },
  content: { padding: spacing.xl, paddingTop: spacing.sm },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: spacing.lg,
    marginBottom: spacing.sm,
    ...shadow.sm,
  },
  rowMain: { flex: 1 },
  arrangeHint: {
    ...typography.small,
    color: colors.textSecondary,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.xs,
  },
  moveColumn: { gap: spacing.xs },
  reorder: {
    width: 36,
    height: 36,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  reorderDisabled: { opacity: 0.3 },
  flip: { transform: [{ rotate: "180deg" }] },
  rowHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  name: { ...typography.body, color: colors.textPrimary, fontWeight: "600", flex: 1 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: spacing.sm },
  price: { ...typography.body, color: colors.textPrimary, fontWeight: "700" },
  marginBadge: { borderRadius: radius.full, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  marginBadgeText: { fontSize: 11, fontWeight: "700" },
  setCostHint: { ...typography.small, color: colors.textTertiary },
});
