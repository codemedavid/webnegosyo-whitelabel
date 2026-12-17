import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { router, useFocusEffect } from "expo-router";
import { FunctionReference } from "convex/server";
import { useSafeQuery } from "../../lib/hooks";
import { filterQueueToScope } from "../../lib/branch-dashboard";
import { useBranchScope } from "../../lib/use-branch-scope";
import { useAuthStore } from "../../stores/auth-store";
import { hasLiveOrderBackend, resolveOrderBackend } from "../../lib/order-backend";
import {
  selectIncomingOrders,
  countUnseenIncoming,
  type RealtimeQueue,
  type IncomingOrder,
} from "../../lib/pos-incoming";
import { usePosCartStore } from "../../stores/pos-cart-store";
import type { Category } from "../../lib/products";
import { type PosOrderType } from "../../lib/pos-catalog";
import {
  pricingForOrderType,
  type OrderTypePriceIndex,
} from "../../lib/order-type-pricing";
import { usePosCatalog, type RegisterItem } from "../../lib/query/use-pos-catalog";
import { useRegisterPricing } from "../../lib/query/use-register-pricing";
import { useRefetchOnScreenFocus } from "../../lib/query/use-screen-focus";
import { PLATFORM_STALE_MS } from "../../lib/query/query-client";
import { displayPriceForOrderType } from "../../lib/pos-order-type-pricing";
import { quantityByItem, type PosCartSelection } from "../../lib/pos-cart";
import { usePosSaleTotals } from "../../lib/use-pos-sale-totals";
import { useTenderPaymentMethods } from "../../lib/query/use-tender-payment-methods";
import { SaleCompleteBanner } from "../../components/pos/SaleCompleteBanner";
import { useLastSaleReprint } from "../../hooks/useLastSaleReprint";
import { useOutbox } from "../../lib/offline/use-outbox-sync";
import { usePosStockCeilings } from "../../lib/query/use-pos-stock-ceilings";
import {
  resolvePosStockWarning,
  saleStockDemand,
  type StockDemandLine,
} from "../../lib/pos-stock-warning";
import { describeStockHint, unitsByDish } from "../../lib/pos-stock-hint";
import { canSellPastStock, parsePosStockPolicy } from "../../lib/pos-stock-decision";
import { useRegisterStockGuard } from "../../lib/use-register-stock-guard";
import { useSoldOutOverride } from "../../lib/use-sold-out-override";
import { filterRegisterItems } from "../../lib/pos-grid-filter";
import { hasPermission } from "../../lib/staff-permissions";
import { useConnectivity } from "../../lib/offline/use-connectivity";
import { usePosLastSaleStore } from "../../stores/pos-last-sale-store";
import { StockShortSheet } from "../../components/pos/StockShortSheet";
import { SoldOutSheet } from "../../components/pos/SoldOutSheet";
import { formatPeso } from "../../lib/format";
import { resolvePosLayout, withChatColumn } from "../../lib/pos-layout";
import { colors, radius, spacing, typography } from "../../theme/colors";
import { ModifierSheet } from "../../components/pos/ModifierSheet";
import { CartSheet } from "../../components/pos/CartSheet";
import { DiscountSheet } from "../../components/pos/DiscountSheet";
import { RegisterGovDiscount } from "../../components/pos/gov-discount/RegisterGovDiscount";
import { useGovDiscountRegister } from "../../lib/use-gov-discount-register";
import { DeliverySheet } from "../../components/pos/DeliverySheet";
import { PosTablePickerSheet } from "../../components/pos/PosTablePickerSheet";
import { useDiningTables } from "../../lib/tables/use-dining-tables";
import { IncomingOrdersSheet } from "../../components/pos/IncomingOrdersSheet";
import { ProductTile } from "../../components/pos/ProductTile";
import { EmptyState } from "../../components/EmptyState";
import { ScreenHeader } from "../../components/ScreenHeader";
import { OfflineBanner } from "../../components/pos/OfflineBanner";
import { ChatOrderBanner } from "../../components/chat/ChatOrderBanner";
import { ChatSplitPane } from "../../components/chat/ChatSplitPane";
import { OfflineReadyStatus } from "../../components/pos/OfflineReadyStatus";
import { isNetworkFailure } from "../../lib/offline/network-error";
import { SubScreenLinks } from "../../components/SubScreenLinks";
import { PayOutButton } from "../../components/money/PayOutButton";
import { Icon } from "../../components/Icon";
import { CollapsingHeaderList, DOCKED_SEARCH_CLEARANCE } from "../../components/CollapsingHeaderList";
import { useScreenTopInset } from "../../lib/use-screen-top-inset";

/**
 * The option picker is a modal; the stock question is another. iOS will not
 * present one while the other is still animating away.
 */
const MODAL_HANDOFF_MS = 350;

/** Rows rendered before the first scroll — roughly two screens' worth. */
const INITIAL_ROWS = 6;

// TODO: Replace double assertion with a generated Convex function reference once
// codegen is wired into the mobile app (same workaround used across the screens).
const getRealtimeQueueRef = "orders:getRealtimeQueue" as unknown as FunctionReference<"query">;

/** No exact per-order-type prices loaded yet — every type prices by markup alone. */
const EMPTY_PRICE_INDEX: OrderTypePriceIndex = {};

/** Stable empties, so a render before the reads land does not churn the memos. */
const NO_ITEMS: RegisterItem[] = [];
const NO_CATEGORIES: Category[] = [];
const NO_ORDER_TYPES: PosOrderType[] = [];

function toRows<T>(items: T[], size: number): T[][] {
  return items.reduce<T[][]>((rows, item, index) => {
    if (index % size === 0) return [...rows, [item]];
    return [...rows.slice(0, -1), [...rows[rows.length - 1], item]];
  }, []);
}

export default function PosScreen() {
  const tenantId = useAuthStore((s) => s.tenantId);
  const isOwner = useAuthStore((s) => s.isOwner);
  const permissions = useAuthStore((s) => s.permissions);
  const role = useAuthStore((s) => s.role);
  const convexUrl = useAuthStore((s) => s.convexUrl);
  const orderBackend = useAuthStore((s) => s.orderBackend);
  const hasOrderBackend = hasLiveOrderBackend({ convexUrl, orderBackend });

  const lines = usePosCartStore((s) => s.lines);
  const orderTypeId = usePosCartStore((s) => s.orderTypeId);
  // Sales still on their way to the server (written behind).
  const outbox = useOutbox();
  // The banner's "Reprint" (undefined without a receipt printer on this device).
  const reprintLastSale = useLastSaleReprint();
  // Warm the tender screen's payment methods while items are still being
  // added, so Charge opens on the amount due instead of a spinner. Keyed the
  // way the tender screen reads them (impersonation included).
  useTenderPaymentMethods(
    useAuthStore((s) => s.impersonatedTenantId ?? s.tenantId),
    orderTypeId,
    false,
  );
  const add = usePosCartStore((s) => s.add);
  const setQty = usePosCartStore((s) => s.setQty);
  const setLineNote = usePosCartStore((s) => s.setLineNote);
  const reset = usePosCartStore((s) => s.reset);
  const setOrderType = usePosCartStore((s) => s.setOrderType);
  const editContext = usePosCartStore((s) => s.editContext);
  const editWarnings = usePosCartStore((s) => s.editWarnings);
  const endEdit = usePosCartStore((s) => s.endEdit);
  const discount = usePosCartStore((s) => s.discount);
  const applyVoucher = usePosCartStore((s) => s.applyVoucher);
  const checkVoucher = usePosCartStore((s) => s.checkVoucher);
  const removeVoucher = usePosCartStore((s) => s.removeVoucher);
  const setManualDiscount = usePosCartStore((s) => s.setManualDiscount);
  const clearManualDiscount = usePosCartStore((s) => s.clearManualDiscount);
  const setItemDiscount = usePosCartStore((s) => s.setItemDiscount);
  const removeItemDiscount = usePosCartStore((s) => s.removeItemDiscount);
  const setVoucherUnitPicks = usePosCartStore((s) => s.setVoucherUnitPicks);
  const voucherUnitChoices = usePosCartStore((s) => s.voucherUnitChoices);
  const delivery = usePosCartStore((s) => s.delivery);
  const setDelivery = usePosCartStore((s) => s.setDelivery);
  const setEditDeliveryFee = usePosCartStore((s) => s.setEditDeliveryFee);
  const saleTable = usePosCartStore((s) => s.table);
  const setTable = usePosCartStore((s) => s.setTable);
  // The floor, for the dine-in table picker; empty for a store without one.
  const floor = useDiningTables();
  const [isDiscountOpen, setIsDiscountOpen] = useState(false);
  const [isGovDiscountOpen, setIsGovDiscountOpen] = useState(false);
  const [isDeliveryOpen, setIsDeliveryOpen] = useState(false);
  const [isTableOpen, setIsTableOpen] = useState(false);

  // The register's shape, recomputed on every rotation and split-screen resize
  // (lib/pos-layout.ts). A tablet gets the sale as a column beside the grid; a
  // phone keeps the bottom sheet it has always had.
  const windowSize = useWindowDimensions();
  // Ringing up an order for a Messenger chat keeps the chat on screen: a
  // column on a wide tablet, above the grid otherwise (canvas 4a / 4c).
  const chatForSale = usePosCartStore((s) => (s.editContext ? null : s.chat));
  const layout = useMemo(() => {
    const size = { width: windowSize.width, height: windowSize.height };
    const base = resolvePosLayout(size);
    return chatForSale ? withChatColumn(base, size) : { ...base, chatWidth: 0 };
  }, [windowSize.width, windowSize.height, chatForSale]);
  // Each column clears the notch itself: the grid above its banners and list,
  // the sale column on a tablet above the sale. Zero under the impersonation
  // banner, which already cleared it.
  const topInset = useScreenTopInset();

  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // Focused by the docked search button once the header has scrolled away.
  const searchInputRef = useRef<TextInput>(null);
  const [sheetFor, setSheetFor] = useState<RegisterItem | null>(null);
  const [isCartExpanded, setIsCartExpanded] = useState(false);
  const [isIncomingExpanded, setIsIncomingExpanded] = useState(false);

  // Ids the cashier has already been shown. `null` until the first snapshot
  // lands, so a store that is simply busy does not greet them with a badge.
  const seenIncomingRef = useRef<Set<string> | null>(null);
  const [unseenCount, setUnseenCount] = useState(0);

  // The same live queue the dashboard and the ringtone watch, so the backend
  // de-dupes the subscription. Orders from the web land here without a refresh.
  const { data: queue } = useSafeQuery<RealtimeQueue>(getRealtimeQueueRef);
  const scope = useBranchScope();
  // The register only accepts its own branch's incoming orders.
  const incomingOrders = useMemo(
    () =>
      selectIncomingOrders(
        filterQueueToScope(scope, queue as Record<string, IncomingOrder[]> | undefined),
      ),
    [scope, queue],
  );

  // Totals, the discount rows inside them, and an edit's balance — re-priced
  // on every store change (lib/use-pos-sale-totals.ts), the same source the
  // tender screen reads, so the cart and "Amount due" cannot disagree.
  // Every judgement about an edit comes from `pos-edit-mode.ts`, which is
  // unit tested; nothing about the money is decided in this file.
  const { totals, discountLines, edit } = usePosSaleTotals();

  const inSale = useMemo(() => quantityByItem(lines), [lines]);

  // The register rings up the branch it belongs to. A store-wide account (the
  // owner, a single-location merchant) gets the store-wide menu, exactly as
  // before per-branch pricing existed.
  const registerOutletId = scope.kind === "branch" ? scope.outletId : null;

  // ── The menu the register sells from ──
  // Read through the shared cache, not a mount-time `useEffect`: this is a TAB,
  // so it mounts once per launch and never again. Its own one-shot read meant a
  // dish added in the editor — or by anyone on the web admin — was unsellable
  // until the cashier force-quit the app.
  const catalog = usePosCatalog(tenantId, registerOutletId);
  const pricing = useRegisterPricing(tenantId);

  const items = catalog.data?.items ?? NO_ITEMS;
  // Senior/PWD rules (VAT status, exclusions) where the cart prices from.
  useGovDiscountRegister(tenantId, items);
  const categories = catalog.data?.categories ?? NO_CATEGORIES;
  const orderTypes = pricing.data?.orderTypes ?? NO_ORDER_TYPES;
  const priceIndex = pricing.data?.priceIndex ?? EMPTY_PRICE_INDEX;
  const isLoading = catalog.isLoading || pricing.isLoading;
  // A failed PRICE read is a load error, not a fallback to list prices: the
  // register must never quietly undercharge on a marked-up channel.
  const loadError = catalog.error ?? pricing.error;

  // What the chosen channel charges. Loaded with the catalog, so a chip and
  // its pricing arrive together — a type shown before its prices would ring
  // up at list. Null under edit: a placed order keeps the prices it was
  // quoted, and its type cannot be switched anyway.
  const pricingFor = useCallback(
    (type: PosOrderType | undefined) =>
      editContext ? null : pricingForOrderType(type, priceIndex),
    [editContext, priceIndex],
  );
  const activePricing = useMemo(
    () => pricingFor(orderTypes.find((type) => type.id === orderTypeId)),
    [pricingFor, orderTypes, orderTypeId],
  );

  // ── What the kitchen can actually make ──
  // A WARNING, never a refusal: the cashier is facing a paying customer and can
  // see the shelf, so the software says its piece and the human decides — when
  // a dish is added, and again at Charge. The web checkout refuses instead,
  // because nobody is standing over that customer. Only the merchant's own
  // "sold out" switch refuses here (greyed tiles and options).
  // Debounce dish changes; changing a quantity does not change kitchen stock.
  // Kept fresh while the register is on screen and after each sale, so the
  // "N left" badges follow what other tills and the storefront sell.
  const [isRegisterFocused, setIsRegisterFocused] = useState(false);
  const lastSaleStamp = usePosLastSaleStore((s) => s.lastSale?.shownAt ?? null);
  const stockCeilings = usePosStockCeilings(tenantId, registerOutletId, lines, {
    isFocused: isRegisterFocused,
    saleStamp: lastSaleStamp,
  });

  // What THIS sale asks of the shelf. Under an edit that is only what the edit
  // adds: the ceilings already have the placed order taken out.
  const stockDemand = useMemo(
    () =>
      saleStockDemand(
        lines,
        editContext
          ? { mode: editContext.mode, originalStockItems: editContext.originalStockItems }
          : null,
      ),
    [lines, editContext],
  );
  const stockWarning = useMemo(
    () => resolvePosStockWarning(stockDemand, stockCeilings),
    [stockDemand, stockCeilings],
  );
  const demandByDish = useMemo(() => unitsByDish(stockDemand), [stockDemand]);

  // The "Only 5 left" question (lib/pos-stock-decision.ts). The store's policy
  // rides on the stock read: warn (default) lets the cashier sell anyway; block
  // needs an account that may sell past the count. Offline never blocks.
  const { status: connectivity } = useConnectivity();
  // A new platform sale can get a manager's PIN approval from the server at
  // Charge (lib/pos-stock-clearance.ts); an edit or a Convex store cannot.
  const canAskManagerPin =
    !editContext && resolveOrderBackend({ order_backend: orderBackend, convex_deployment_url: convexUrl }) === "platform";
  const stockContext = useMemo(
    () => ({
      policy: parsePosStockPolicy(stockCeilings.stockPolicy),
      isOnline: connectivity !== "offline",
      canSellShort: canSellPastStock({ role, isOwner, permissions }),
      canAskManagerPin,
    }),
    [stockCeilings.stockPolicy, connectivity, role, isOwner, permissions, canAskManagerPin],
  );
  const stockGuard = useRegisterStockGuard({
    lines,
    demand: stockDemand,
    ceilings: stockCeilings,
    context: stockContext,
    // A revised order's demand is a difference; cutting its lines is the
    // cashier's call, not a button's.
    canClamp: editContext?.mode !== "revise",
  });

  // Default to the first order type so the cashier can ring up immediately;
  // they can switch before tendering. Priced from the index that came with the
  // types, so a chip is never shown ahead of what it charges.
  useEffect(() => {
    if (orderTypes.length === 0) return;
    if (usePosCartStore.getState().orderTypeId) return;
    const [first] = orderTypes;
    const startingPricing = usePosCartStore.getState().editContext
      ? null
      : pricingForOrderType(first, priceIndex);
    setOrderType(first.id, first.name, first.serviceCharge, startingPricing, first.type);
  }, [orderTypes, priceIndex, setOrderType]);

  // Coming back to the register stands in for the mount it never gets again,
  // and only when the cache is stale — an ordinary tab switch is not a read.
  const { refetch: refetchCatalog } = catalog;
  const { refetch: refetchPricing } = pricing;
  const menuUpdatedAt = Math.min(catalog.dataUpdatedAt, pricing.dataUpdatedAt);
  const isMenuBusy = isLoading || catalog.isRefetching || pricing.isRefetching;
  useRefetchOnScreenFocus({
    enabled: !!tenantId,
    dataUpdatedAt: menuUpdatedAt,
    staleMs: PLATFORM_STALE_MS,
    isFetching: isMenuBusy,
    refetch: async () => { await Promise.all([refetchCatalog(), refetchPricing()]); },
  });

  // Returning from a completed sale must never show the previous cart's state.
  useFocusEffect(
    useCallback(() => {
      setSheetFor(null);
      setIsCartExpanded(false);
      setIsIncomingExpanded(false);
      setIsRegisterFocused(true);
      return () => setIsRegisterFocused(false);
    }, []),
  );

  useEffect(() => {
    const ids = new Set(incomingOrders.map((order) => order._id));

    // First snapshot: everything already open is old news to the cashier.
    if (seenIncomingRef.current === null) {
      seenIncomingRef.current = ids;
      return;
    }

    // While the drawer is open the cashier is looking straight at the list, so
    // arrivals are acknowledged on sight instead of piling into a badge.
    if (isIncomingExpanded) {
      seenIncomingRef.current = ids;
      setUnseenCount(0);
      return;
    }

    setUnseenCount(countUnseenIncoming(seenIncomingRef.current, incomingOrders));
  }, [incomingOrders, isIncomingExpanded]);

  // Only one bottom sheet may be open: expanded together they would bury the
  // product grid, and the cashier would lose the thing they came here to tap.
  const toggleIncoming = () => {
    setIsCartExpanded(false);
    setIsIncomingExpanded((open) => !open);
  };

  const toggleCart = () => {
    setIsIncomingExpanded(false);
    setIsCartExpanded((open) => !open);
  };

  const openIncomingOrder = (orderId: string) => {
    setIsIncomingExpanded(false);
    router.push(`/(main)/order/${orderId}`);
  };

  // Sold-out tiles stay in every category and search (lib/pos-grid-filter.ts).
  const visibleItems = useMemo(
    () => filterRegisterItems(items, activeCategory, search),
    [items, activeCategory, search],
  );

  const rows = useMemo(
    () => toRows(visibleItems, layout.columns),
    [visibleItems, layout.columns],
  );

  const commitAdd = (
    item: RegisterItem,
    selections: PosCartSelection[],
    quantity: number,
    note?: string,
  ) => {
    // Both at the store price: the store derives `basePrice` from
    // `listBasePrice` through the sale's channel pricing.
    const listBasePrice = item.product.discounted_price ?? item.product.price;
    try {
      add({
        menuItemId: item.product.id,
        name: item.product.name,
        listBasePrice,
        basePrice: listBasePrice,
        quantity,
        selections,
        ...(note ? { note } : {}),
      });
      setSheetFor(null);
    } catch (error) {
      Alert.alert("Check branch", error instanceof Error ? error.message : "Unable to add this item.");
    }
  };

  // Loyverse-style: an estimate that says the shelf is short asks once, at the
  // tap ("Only 5 left" → Sell 5 / Sell anyway / Cancel). No ceilings (offline,
  // a failed read, inventory off) means no question — the till never waits on
  // a guess.
  const addToCart = (
    item: RegisterItem,
    selections: PosCartSelection[],
    quantity: number,
    note?: string,
  ) => {
    const added: StockDemandLine = {
      menuItemId: item.product.id,
      name: item.product.name,
      quantity,
      options: selections.map((s) => ({ id: s.optionId, name: s.optionName })),
    };
    const isPickerOpen = sheetFor !== null;
    stockGuard.guardAdd(
      added,
      (units) => commitAdd(item, selections, units, note),
      isPickerOpen ? { presentAfterMs: MODAL_HANDOFF_MS } : undefined,
    );
    // The picker closes either way; a question takes over from it.
    if (isPickerOpen) setSheetFor(null);
  };

  // Charge asks once more, over the whole sale.
  const handleCharge = () => {
    stockGuard.guardCharge(
      () => router.push("/(main)/pos-tender"),
      (changes) => changes.forEach(({ key, quantity }) => setQty(key, quantity)),
    );
  };

  // A tap on a "Sold out" tile explains itself; a menu holder may put the dish
  // back on sale until end of day (lib/use-sold-out-override.ts).
  const isDemo = useAuthStore((s) => s.isDemo);
  const soldOut = useSoldOutOverride({
    canChangeMenu: !isDemo && hasPermission({ role, isOwner, permissions }, "menu"),
    onTurnedOn: () => {
      void refetchCatalog();
    },
  });

  // The register never unmounts: leaving it (Charge → tender, another tab)
  // drops a stock question still waiting on the picker's close, an open one,
  // and the sold-out sheet, so none of them surfaces over another screen.
  const { cancel: cancelStockQuestion } = stockGuard;
  const { close: closeSoldOut } = soldOut;
  useFocusEffect(
    useCallback(
      () => () => {
        cancelStockQuestion();
        closeSoldOut();
      },
      [cancelStockQuestion, closeSoldOut],
    ),
  );

  // "Found in chat" (T2): the register's dishes by name, for matching what a Messenger customer typed.
  const chatDishes = useMemo(
    () => items.map((item) => ({ id: item.product.id, name: item.product.name ?? "" })).filter((dish) => dish.name !== ""),
    [items],
  );
  const pickChatDish = (dishId: string, quantity: number) => {
    const item = items.find((entry) => entry.product.id === dishId);
    if (!item) return;
    if (item.soldOutReason || item.groups.length > 0) {
      // Sold out explains itself; a dish with choices opens them (quantity is set there).
      handleTap(item);
      return;
    }
    addToCart(item, [], quantity);
  };

  const handleTap = (item: RegisterItem) => {
    // The merchant's switch: the tile explains itself and adds nothing.
    if (item.soldOutReason) {
      soldOut.open({ menuItemId: item.product.id, name: item.product.name ?? "", reason: item.soldOutReason });
      return;
    }
    // Nothing to configure — straight into the cart, one tap.
    if (item.groups.length === 0) {
      addToCart(item, [], 1);
      return;
    }
    setSheetFor(item);
  };

  if (!hasOrderBackend) {
    return (
      <View style={styles.center}>
        <EmptyState message="POS is not available yet — counter sales are written to this store's real-time order backend, which is not configured. Ask your platform admin to connect it." />
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (loadError) {
    // No connection AND no copy saved on this device: say what fixes it,
    // rather than a raw "Network request failed".
    const message = isNetworkFailure(loadError)
      ? "No internet, and this device has not saved the menu yet. Connect once — the register then saves its menu, prices and payment methods so it can sell offline."
      : `Could not load the menu. ${loadError}`;
    return (
      <View style={styles.center}>
        <EmptyState
          message={message}
          actionLabel="Try again"
          onAction={() => {
            void refetchCatalog();
            void refetchPricing();
          }}
        />
      </View>
    );
  }

  // ── The two halves of the register, composed once and then arranged ──
  // Both layouts render exactly these pieces; only where they sit changes.

  // A phone, or a tablet too narrow for a chat column: the chat sits above the grid.
  const chatAbove = chatForSale !== null && layout.chatWidth === 0;

  const searchRow = (
    <View style={styles.searchRow}>
      <Icon name="search" size={18} color={colors.textTertiary} />
      <TextInput
        ref={searchInputRef}
        style={styles.search}
        placeholder="Search products"
        placeholderTextColor={colors.textTertiary}
        value={search}
        onChangeText={setSearch}
        returnKeyType="search"
        autoCorrect={false}
      />
      {search.length > 0 && (
        <TouchableOpacity
          onPress={() => setSearch("")}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <Icon name="close" size={14} color={colors.textSecondary} />
        </TouchableOpacity>
      )}
    </View>
  );

  // Ringing up for a chat on a phone, the chat above already says what this
  // screen is: the big title, its actions and the offline-pack line give their
  // room to the menu, and the search sits on its own.
  const productHeader = (
    <>
      {chatAbove ? (
        <View style={styles.compactSearch}>{searchRow}</View>
      ) : (
        <ScreenHeader
          title="POS"
          subtitle={`${visibleItems.length} ${visibleItems.length === 1 ? "product" : "products"}`}
          ignoreTopInset
          style={styles.header}
          actions={
            <>
              <PayOutButton />
              <SubScreenLinks parent="pos" variant="actions" />
            </>
          }
        >
          {searchRow}
        </ScreenHeader>
      )}

      {/* Whether this device can sell without internet, and the button that makes it so. */}
      {chatAbove ? null : <OfflineReadyStatus />}
      {/* "Ordering for Ana C." while a sale is being rung up for a Messenger chat. */}
      <ChatOrderBanner style={styles.chatBanner} dishes={chatDishes} onPickDish={pickChatDish} besideChat={chatAbove} />
    </>
  );

  // Docks under the status bar once the header above has scrolled away.
  const categoryRail = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.railContent}
    >
      <TouchableOpacity
        style={[styles.chip, activeCategory === null && styles.chipActive]}
        onPress={() => setActiveCategory(null)}
        accessibilityRole="button"
        accessibilityState={{ selected: activeCategory === null }}
      >
        <Text style={[styles.chipText, activeCategory === null && styles.chipTextActive]}>
          All
        </Text>
      </TouchableOpacity>
      {categories.map((category) => {
        const isActive = activeCategory === category.id;
        return (
          <TouchableOpacity
            key={category.id}
            style={[styles.chip, isActive && styles.chipActive]}
            onPress={() => setActiveCategory(category.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
          >
            <Text style={[styles.chipText, isActive && styles.chipTextActive]}>
              {category.name?.trim() || "Uncategorized"}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );

  const productColumn = (
    <>
      {/* Clears the notch, unless the edit banner or the chat above already did. */}
      <View style={{ height: edit || chatAbove ? 0 : topInset }} />

      {/* Silent while online with nothing queued; see components/pos/OfflineBanner. */}
      <OfflineBanner />

      {/* The sale just swiped through: change to hand over, or "unpaid". Kept
          above the list so it is never scrolled out of sight. */}
      <View style={styles.saleNotice}>
        <SaleCompleteBanner
          onOpenOrder={(id) => router.push(`/(main)/order/${id}`)}
          isSaving={(id) => outbox.sales.some((queued) => queued.localId === id)}
          onReprint={reprintLastSale}
        />
      </View>

      {/*
        Virtualized by row: a long menu with a photo per item would otherwise
        mount every tile and decode every image up front. Only the rows near the
        viewport are rendered. The title and search scroll away with the grid;
        the category rail docks at the top.
      */}
      <CollapsingHeaderList
        data={rows}
        keyExtractor={(row) => row[0].product.id}
        header={productHeader}
        toolbar={categoryRail}
        searchInputRef={searchInputRef}
        isSearchActive={search.trim().length > 0}
        filterKey={activeCategory ?? "all"}
        style={styles.gridScroll}
        contentContainerStyle={styles.grid}
        itemStyle={styles.gridItem}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={INITIAL_ROWS}
        maxToRenderPerBatch={INITIAL_ROWS}
        windowSize={7}
        // Detaching offscreen rows reclaims image memory on Android; on iOS it
        // is a known source of blank cells, so it stays off there.
        removeClippedSubviews={Platform.OS === "android"}
        renderItem={({ item: row }) => (
          <View style={styles.row}>
            {row.map((item) => (
              <ProductTile
                key={item.product.id}
                name={item.product.name?.trim() || "Unnamed item"}
                price={displayPriceForOrderType(item.product, activePricing)}
                imageUrl={item.product.image_url}
                quantity={inSale[item.product.id] ?? 0}
                hasOptions={item.groups.length > 0}
                isSoldOut={Boolean(item.soldOutReason)}
                stockHint={describeStockHint(
                  stockCeilings.dishes.get(item.product.id),
                  demandByDish[item.product.id] ?? 0,
                )}
                onPress={() => handleTap(item)}
              />
            ))}
            {/* Keep the final row's columns aligned with the rows above it. */}
            {Array.from({ length: layout.columns - row.length }).map((_, index) => (
              <View key={`filler-${index}`} style={styles.filler} />
            ))}
          </View>
        )}
        emptyComponent={
          <View style={styles.noResults}>
            <Text style={styles.noResultsTitle}>Nothing matches</Text>
            <Text style={styles.noResultsBody}>
              {search
                ? `No product named “${search.trim()}” in this category.`
                : "This category has no available products."}
            </Text>
          </View>
        }
      />
    </>
  );

  // Dims whatever the open drawer is covering. Mounted INSIDE the column that
  // owns that drawer, so on a tablet it dims the grid and leaves the sale
  // panel beside it readable.
  const backdrop = (isCartExpanded || isIncomingExpanded) && (
    <Pressable
      style={styles.backdrop}
      onPress={() => {
        setIsCartExpanded(false);
        setIsIncomingExpanded(false);
      }}
      accessibilityLabel="Collapse the sale"
    />
  );

  /*
    Hidden while editing: accepting a new order would push it into the cart
    that is currently holding someone else's bill.
  */
  const incomingSheet = !edit && (
    <IncomingOrdersSheet
      orders={incomingOrders}
      unseenCount={unseenCount}
      isExpanded={isIncomingExpanded}
      onToggle={toggleIncoming}
      onSelect={openIncomingOrder}
    />
  );

  /*
    Sits above the cart, where the cashier is already looking before they
    charge. Never a blocker — it informs the person who can see the shelf,
    and they sell anyway if they have the stock. The same words are asked
    once as a question at the tap and again at Charge ("Sell anyway").
  */
  const stockBanner = stockWarning ? (
    <View style={styles.stockWarning}>
      <Text style={styles.stockWarningText}>{stockWarning}</Text>
    </View>
  ) : null;

  // A phone, or a tablet too narrow for a chat column: the chat sits above the
  // grid and the two share the height between the app bar and the sale sheet.
  const menuArea = chatForSale && chatAbove ? (
    <ChatSplitPane
      variant="split"
      sessionId={chatForSale.sessionId}
      name={chatForSale.name}
      topInset={edit ? 0 : topInset}
      below={productColumn}
    />
  ) : (
    productColumn
  );

  const sale = (
    <CartSheet
      // Bottom sheet on a phone, permanent column on a tablet. Same
      // props and the same money either way — only the arrangement
      // differs (components/pos/CartSheet.tsx).
      variant={layout.isTwoPane ? "panel" : "sheet"}
      lines={lines}
      // In edit mode the fees live on the edit context, not the counter sale
      // — shown here so the rows the cashier reads reflect what the revision
      // will actually charge. The service charge is the figure the order was
      // PLACED with; the register cannot recompute it (the order type's rate
      // may have moved since) and must not try.
      totals={
        editContext
          ? {
              ...totals,
              deliveryFee: editContext.deliveryFee,
              serviceCharge: editContext.serviceCharge,
            }
          : totals
      }
      // Whatever the placed bill held beyond items, service and delivery.
      // Named `Adjustment` rather than left invisible — see CartSheet.
      adjustment={editContext ? editContext.carriedCharges : 0}
      // The order type is fixed for the life of a placed order: switching it
      // mid-edit would swap the service charge and invalidate the basis the
      // delivery fee was quoted under. Passing none renders no chips.
      orderTypes={edit ? [] : orderTypes}
      orderTypeId={orderTypeId}
      isExpanded={isCartExpanded}
      onToggle={toggleCart}
      onSelectOrderType={(type) =>
        setOrderType(type.id, type.name, type.serviceCharge, pricingFor(type), type.type)
      }
      onChangeQty={setQty}
      onEditNote={setLineNote}
      onClear={() => {
        reset();
        setIsCartExpanded(false);
      }}
      onCharge={handleCharge}
      discountLines={discountLines}
      // Offered on an edit too. The order's own discount is re-priced by
      // `repriceEditDiscount` and a code added here is a second line on top
      // of it, capped against the bill by `editModeTotals` — so a customer
      // who produces a voucher after ordering no longer needs the order
      // cancelled and re-rung.
      onAddDiscount={() => setIsDiscountOpen(true)}
      // Not offered on an edit whose placed bill already carries a voucher:
      // the two never combine, and the placed voucher cannot be taken off here.
      onSeniorPwd={
        editContext?.storedDiscount?.lines.some((line) => line.code) &&
        !editContext.storedDiscount.government
          ? undefined
          : () => setIsGovDiscountOpen(true)
      }
      onEditDelivery={() => setIsDeliveryOpen(true)}
      onEditTable={edit ? undefined : () => setIsTableOpen(true)}
      tableLabel={saleTable.label}
      onRemoveDiscount={(line) => {
        // A Senior/PWD row belongs to a person: change it in its own sheet,
        // never with a single tap that could drop someone's legal discount.
        if (line.isGovernment) setIsGovDiscountOpen(true);
        else if (line.code) removeVoucher(line.code);
        // A cashier's one-item discount names its dish; remove just that one.
        else if (line.items && line.items.length > 0) line.items.forEach((item) => removeItemDiscount(item.lineKey));
        else clearManualDiscount();
      }}
      chargeLabel={
        !edit
          ? undefined
          : edit.intent === "collect"
            ? "Save · collect"
            : edit.intent === "refund"
              ? "Save · refund"
              : "Save changes"
      }
      // The difference to settle, not the order's total — the rest is paid.
      chargeTotal={edit ? Math.abs(edit.balance) : undefined}
      blockedReason={
        edit && !edit.canSave
          ? (edit.blockedReason ?? "Change something to save this order.")
          : undefined
      }
    />
  );

  return (
    <View style={styles.screen}>
      {edit && editContext && (
        <View style={[styles.editBanner, { paddingTop: topInset + spacing.md }]}>
          <View style={styles.editBannerMain}>
            <Text style={styles.editBannerTitle}>
              {editContext.mode === "append"
                ? "Adding to a placed order"
                : "Editing a placed order"}
            </Text>
            <Text style={styles.editBannerTotals}>
              {formatPeso(editContext.originalTotal)} → {formatPeso(edit.newTotal)}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => {
              endEdit();
              router.back();
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Cancel the edit"
          >
            <Text style={styles.editBannerCancel}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      {editWarnings.length > 0 && (
        <View style={styles.editWarnings}>
          {editWarnings.map((warning) => (
            <Text key={warning} style={styles.editWarningText}>
              {warning}
            </Text>
          ))}
        </View>
      )}

      {/*
        Tablet: products on the left, the sale stacked down its own column on
        the right. Phone: one column, with the sale docked to the bottom as a
        collapsible sheet. `resolvePosLayout` picks between them from the live
        window size, so rotating a tablet re-arranges the register.
      */}
      {layout.isTwoPane ? (
        <View style={styles.panes}>
          {chatForSale && layout.chatWidth > 0 ? (
            <View style={{ width: layout.chatWidth }}>
              <ChatSplitPane
                variant="column"
                sessionId={chatForSale.sessionId}
                name={chatForSale.name}
                topInset={topInset}
              />
            </View>
          ) : null}
          <View style={styles.gridColumn}>
            {menuArea}
            {backdrop}
            {incomingSheet}
          </View>
          <View style={[styles.saleColumn, { width: layout.panelWidth, paddingTop: edit ? 0 : topInset }]}>
            {stockBanner}
            {sale}
          </View>
        </View>
      ) : (
        <>
          {menuArea}
          {backdrop}
          {incomingSheet}
          {stockBanner}
          {sale}
        </>
      )}

      {sheetFor && (
        <ModifierSheet
          visible
          itemName={sheetFor.product.name}
          basePrice={displayPriceForOrderType(sheetFor.product, activePricing)}
          groups={sheetFor.groups}
          pricing={activePricing}
          optionCeilings={stockCeilings.options.get(sheetFor.product.id)}
          onCancel={() => setSheetFor(null)}
          onConfirm={(selections, quantity, note) => addToCart(sheetFor, selections, quantity, note)}
        />
      )}

      {/* "Only 5 left" — Sell 5 / Sell anyway / Cancel (lib/pos-stock-decision.ts). */}
      <StockShortSheet {...stockGuard.sheet} />
      {/* A tap on a greyed "Sold out" tile. */}
      <SoldOutSheet override={soldOut} />

      <DiscountSheet
        visible={isDiscountOpen}
        onClose={() => setIsDiscountOpen(false)}
        tenantId={tenantId}
        user={{ role, isOwner, permissions }}
        onCheckVoucher={checkVoucher}
        onApplyVoucher={applyVoucher}
        onApplyManual={(manual) => setManualDiscount(manual, { role, isOwner, permissions })}
        // From the session, not the priced lines: a voucher held but currently
        // worth nothing is still applied, and offering it again would look
        // like the register had forgotten it.
        appliedCodes={discount.vouchers.map((held) => held.code)}
        hasManualDiscount={discount.manual !== null}
        onRemoveVoucher={removeVoucher}
        onRemoveManual={clearManualDiscount}
        cartLines={lines.map((line) => ({ key: line.key, name: line.name, quantity: line.quantity }))}
        itemDiscounts={discount.itemDiscounts ?? []}
        onApplyItemDiscount={(itemDiscount) => setItemDiscount(itemDiscount, { role, isOwner, permissions })}
        onRemoveItemDiscount={removeItemDiscount}
        unitChoices={isDiscountOpen ? voucherUnitChoices() : []}
        onSetUnitPicks={setVoucherUnitPicks}
      />

      <RegisterGovDiscount visible={isGovDiscountOpen} onClose={() => setIsGovDiscountOpen(false)} />

      <PosTablePickerSheet
        visible={isTableOpen}
        onClose={() => setIsTableOpen(false)}
        table={saleTable}
        tables={floor.tables}
        seatings={floor.seatings}
        onSave={(table) => {
          setTable(table);
          setIsTableOpen(false);
        }}
      />
      <DeliverySheet
        visible={isDeliveryOpen}
        onClose={() => setIsDeliveryOpen(false)}
        // Editing a placed order revises the fee it carries; address and phone
        // belong to the order and are not editable at the till, so the sheet
        // shows the fee alone there.
        feeOnly={editContext !== null}
        delivery={
          editContext
            ? {
                fee: editContext.deliveryFee > 0 ? editContext.deliveryFee : null,
                address: "",
                phone: "",
              }
            : delivery
        }
        itemsSubtotal={totals.subtotal}
        onSave={(details) => {
          if (editContext) setEditDeliveryFee(details.fee ?? 0);
          else setDelivery(details);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  chatBanner: { marginHorizontal: spacing.lg, marginTop: spacing.sm },
  saleNotice: { paddingHorizontal: spacing.lg },
  screen: { flex: 1, backgroundColor: colors.background },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  header: { paddingBottom: spacing.sm },
  compactSearch: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
  editBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    backgroundColor: colors.accentLight,
  },
  // Amber, not red: this is something to know, not something that went wrong.
  stockWarning: {
    marginHorizontal: spacing.xl,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.warningLight,
  },
  stockWarningText: { ...typography.caption, color: colors.warning, fontWeight: "600" },
  editBannerMain: { flex: 1 },
  editBannerTitle: { ...typography.caption, fontWeight: "700", color: colors.accent },
  editBannerTotals: { ...typography.body, color: colors.textPrimary, fontWeight: "600" },
  editBannerCancel: { ...typography.body, color: colors.accent, fontWeight: "600" },
  editWarnings: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
    backgroundColor: colors.warningLight,
  },
  editWarningText: { ...typography.small, color: colors.textPrimary },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.separator,
    paddingHorizontal: spacing.lg,
  },
  search: {
    flex: 1,
    paddingVertical: spacing.md,
    ...typography.body,
    color: colors.textPrimary,
  },
  railContent: {
    paddingLeft: spacing.xl,
    paddingRight: spacing.xl + DOCKED_SEARCH_CLEARANCE,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  chip: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.separator,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { ...typography.caption, fontWeight: "600", color: colors.textSecondary },
  chipTextActive: { color: colors.textOnDark },
  // Two columns on a tablet: the grid takes whatever the sale column leaves.
  panes: { flex: 1, flexDirection: "row" },
  gridColumn: { flex: 1 },
  saleColumn: { backgroundColor: colors.card },
  gridScroll: { flex: 1 },
  grid: { paddingBottom: spacing.xl },
  gridItem: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
  row: { flexDirection: "row", gap: spacing.sm },
  filler: { flex: 1 },
  noResults: { alignItems: "center", paddingTop: spacing.xxl * 2, paddingHorizontal: spacing.xl },
  noResultsTitle: { ...typography.heading, color: colors.textPrimary },
  noResultsBody: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
    marginTop: spacing.xs,
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(29,24,21,0.35)",
  },
});
