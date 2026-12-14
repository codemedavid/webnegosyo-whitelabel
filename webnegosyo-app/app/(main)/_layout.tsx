import { Tabs, router, type ErrorBoundaryProps } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing } from "../../theme/colors";
import { TabIcon } from "../../components/Icon";
import { CrashFallback } from "../../components/CrashFallback";
import { useAuthStore } from "../../stores/auth-store";
import { isTabOnBar } from "../../lib/tab-visibility";
import { useTabVisibilityContext } from "../../lib/use-tab-visibility-context";
import { tabLabel } from "../../lib/workspace-presentation";
import { supabase } from "../../lib/supabase";
import { signOutThisDevice } from "../../lib/sign-out";
import { GlobalOrderAlerts } from "../../components/GlobalOrderAlerts";
import { GlobalKitchenAutoPrint } from "../../components/GlobalKitchenAutoPrint";
import { GlobalKitchenConfirmAlerts } from "../../components/GlobalKitchenConfirmAlerts";
import { GlobalReceiptAutoPrint } from "../../components/GlobalReceiptAutoPrint";
import { PrinterWarmUp } from "../../components/PrinterWarmUp";
import { OfflineSalesSync } from "../../components/OfflineSalesSync";
import { ExpenseSync } from "../../components/expenses/ExpenseSync";
import { ExpenseUndoHost } from "../../components/expenses/ExpenseUndoHost";
import { BillReminderSync } from "../../components/expenses/BillReminderSync";
import { ImpersonationBanner } from "../../components/ImpersonationBanner";
import { BranchContextBar } from "../../components/BranchContextBar";
import { SubscriptionBanner } from "../../components/SubscriptionBanner";
import { AccessLockedScreen } from "../../components/AccessLockedScreen";
import { WhatsNewPopup } from "../../components/WhatsNewPopup";
import { TutorialWelcomePopup } from "../../components/tutorial/TutorialWelcomePopup";
import { useBranchLanding } from "../../lib/use-branch-landing";
import { useAccountAccessGuard } from "../../lib/use-account-access-guard";
import { SubscriptionReminderSync } from "../../lib/subscription-reminder";
import { resolveMerchantBlockReason } from "../../lib/subscription";
import { OwlLauncher } from "../../components/assistant/OwlLauncher";
import { useStockAlertPushRefresh } from "../../lib/merchant-notifications/use-merchant-notifications";
import { canReadOrders } from "../../lib/staff-permissions";

/**
 * Error Boundary scoped to the main (post-login) tab tree. A render throw in any
 * tab degrades to this screen instead of force-closing the app. expo-router
 * wraps this route segment with this same-file export.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const handleSignOut = async () => {
    try {
      await signOutThisDevice(supabase);
    } catch {
      // No session (e.g. demo) — ignore.
    }
    useAuthStore.getState().clear();
    router.replace("/(auth)/welcome");
  };
  return (
    <CrashFallback
      error={error}
      onRetry={() => {
        void retry();
      }}
      onSignOut={handleSignOut}
    />
  );
}

/** Icon + label rows of the bar, before the home-indicator inset is added. */
const TAB_BAR_CONTENT_HEIGHT = 56;

export default function MainLayout() {
  // One bar, five slots, never re-shaped: Home · Orders · POS · Reports ·
  // Manage. Every other screen is registered here with href: null so its
  // route exists for pushes and deep links, and is reached from the tab it
  // hangs under (lib/subscreen-links.ts) or from one of the two hubs
  // (lib/hubs.ts). Which slots this account gets — and whether Kitchen takes
  // the Orders slot for a cook — is answered once, in lib/tab-visibility.ts.
  //
  // Opens an account on its pinned screen, and loads the branch list the
  // context rules validate selections against.
  useBranchLanding();
  useStockAlertPushRefresh();
  const { refreshAccess } = useAccountAccessGuard();

  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const isDemo = useAuthStore((s) => s.isDemo);
  const tenantIsActive = useAuthStore((s) => s.tenantIsActive);
  const subscription = useAuthStore((s) => s.subscription);

  const ctx = useTabVisibilityContext();
  const show = (tab: string) => (isTabOnBar(tab, ctx) ? undefined : null);
  // The watchers below subscribe to new orders. An account the database
  // refuses orders to would subscribe, be answered with nothing, and wait.
  const canSeeOrders = canReadOrders(ctx.caller);
  // The bar sits on the home-indicator inset rather than a fixed 85pt guess
  // that was too tall on Android and too short on some iPhones.
  const insets = useSafeAreaInsets();
  const tabBarHeight = TAB_BAR_CONTENT_HEIGHT + Math.max(insets.bottom, spacing.sm);

  // Hard gate: if this merchant's store is inactive or their subscription is
  // paused/expired, replace the entire tab tree (including POS) with the
  // locked screen so no sales or admin actions can proceed.
  const blockReason = resolveMerchantBlockReason(
    { isSuperadmin, isDemo, tenantIsActive, subscription },
    new Date().toISOString()
  );
  if (blockReason !== null) {
    return <AccessLockedScreen reason={blockReason} onRefresh={refreshAccess} />;
  }

  return (
    <>
      {canSeeOrders && (
        <>
          {/* App-wide new-order ringtone — active on every tab, not just Home. */}
          <GlobalOrderAlerts />
          {/* Auto-prints kitchen chits on new orders, whichever tab is open. */}
          <GlobalKitchenAutoPrint />
          {/* Prints the cashier receipt when an order is confirmed, from any screen. */}
          <GlobalReceiptAutoPrint />
        </>
      )}
      <PrinterWarmUp />
      {/* Watches the connection and replays counter sales taken offline. */}
      <OfflineSalesSync />
      {/* Sends expenses (and their receipts) this phone kept while offline. */}
      <ExpenseSync />
      {/* Keeps the owner's morning bill reminders in line with Bills to pay. */}
      <BillReminderSync />
      {/* Fires a daily local reminder when the store's subscription is ending soon. */}
      <SubscriptionReminderSync />
      {/* The Undo bar after an expense save, on whatever screen the sheet closed onto. */}
      <ExpenseUndoHost />
      {/* Renders only while a superadmin is viewing another store. */}
      <ImpersonationBanner />
      {/* Warns the merchant when their subscription is ending soon or in grace. */}
      <SubscriptionBanner />
      {/* Renders only when the visible orders are one branch's, not the store's. */}
      <BranchContextBar />
      {/* Greets a signed-in merchant with the newest unread platform post. */}
      <WhatsNewPopup />
      {/* Offers a first-time merchant the guided tour, once per account. */}
      <TutorialWelcomePopup />
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarStyle: {
            backgroundColor: colors.tabBar,
            borderTopColor: colors.tabBarBorder,
            borderTopWidth: 0.5,
            height: tabBarHeight,
            paddingTop: spacing.sm,
            paddingBottom: Math.max(insets.bottom, spacing.sm),
          },
          tabBarActiveTintColor: colors.tabBarActive,
          tabBarInactiveTintColor: colors.tabBarInactive,
          tabBarLabelStyle: { fontSize: 11, fontWeight: "600", marginTop: 2 },
          tabBarItemStyle: { paddingVertical: 2 },
        }}
      >
        {/* ── The bar ─────────────────────────────────────────────────── */}
        <Tabs.Screen
          name="dashboard"
          options={{
            href: show("dashboard"),
            tabBarLabel: tabLabel("dashboard"),
            tabBarIcon: ({ color }) => <TabIcon name="dashboard" color={color} />,
          }}
        />
        <Tabs.Screen
          name="orders"
          options={{
            href: show("orders"),
            tabBarLabel: tabLabel("orders"),
            tabBarIcon: ({ color }) => <TabIcon name="orders" color={color} />,
          }}
        />
        {/* Takes the Orders slot for an account that holds only the kitchen grant. */}
        <Tabs.Screen
          name="kitchen"
          options={{
            href: show("kitchen"),
            tabBarLabel: tabLabel("kitchen"),
            tabBarIcon: ({ color }) => <TabIcon name="kitchen" color={color} />,
          }}
        />
        <Tabs.Screen
          name="pos"
          options={{
            href: show("pos"),
            tabBarLabel: tabLabel("pos"),
            tabBarIcon: ({ color }) => <TabIcon name="register" color={color} />,
          }}
        />
        <Tabs.Screen
          name="reports"
          options={{
            href: show("reports"),
            tabBarLabel: tabLabel("reports"),
            tabBarIcon: ({ color }) => <TabIcon name="trends" color={color} />,
          }}
        />
        <Tabs.Screen
          name="menu"
          options={{
            href: show("menu"),
            tabBarLabel: tabLabel("menu"),
            tabBarIcon: ({ color }) => <TabIcon name="settings" color={color} />,
          }}
        />

        {/* ── Under Orders and POS ───────────────────────────────────── */}
        <Tabs.Screen name="tables" options={{ href: show("tables"), title: "Tables" }} />
        <Tabs.Screen name="scheduled" options={{ href: show("scheduled"), title: "Schedule" }} />
        <Tabs.Screen name="pos-sales" options={{ href: show("pos-sales"), title: "Drawer" }} />

        {/* ── Reports ─────────────────────────────────────────────────── */}
        <Tabs.Screen name="analytics" options={{ href: show("analytics"), title: "Sales" }} />
        <Tabs.Screen name="trends" options={{ href: show("trends"), title: "Trends" }} />
        <Tabs.Screen name="growth" options={{ href: show("growth"), title: "Growth" }} />
        <Tabs.Screen name="customers" options={{ href: show("customers"), title: "Guest list" }} />
        <Tabs.Screen name="loyalty" options={{ href: show("loyalty"), title: "Rewards" }} />
        <Tabs.Screen name="texts" options={{ href: show("texts"), title: "Texts" }} />
        <Tabs.Screen
          name="product-analytics"
          options={{ href: show("product-analytics"), title: "Performance" }}
        />
        <Tabs.Screen name="daily-report" options={{ href: show("daily-report"), title: "Stock report" }} />
        <Tabs.Screen name="branches" options={{ href: show("branches"), title: "Compare branches" }} />
        {/* Money: the expense book — what the store spent (`expenses` key). */}
        <Tabs.Screen name="expenses" options={{ href: show("expenses"), title: "Expenses" }} />
        {/* Money: Bills to pay — rent, kuryente, sahod (`expenses`), entered from Expenses. */}
        <Tabs.Screen name="expense-bills" options={{ href: show("expense-bills"), title: "Bills to pay" }} />
        {/* Money: Profit = Sales − Ingredients − Expenses (`reports`; the screen re-checks expenses + costs). */}
        <Tabs.Screen name="profit" options={{ href: show("profit"), title: "Profit" }} />
        {/* Store activity — the store's view (owners, activity_view, approve_requests). */}
        <Tabs.Screen name="activity" options={{ href: show("activity"), title: "Activity" }} />

        {/* ── Manage ──────────────────────────────────────────────────── */}
        <Tabs.Screen
          name="product-management"
          options={{ href: show("product-management"), title: "Products" }}
        />
        <Tabs.Screen name="categories" options={{ href: show("categories"), title: "Categories" }} />
        <Tabs.Screen name="inventory" options={{ href: show("inventory"), title: "Stock" }} />
        <Tabs.Screen name="payments" options={{ href: show("payments"), title: "Payment Methods" }} />
        <Tabs.Screen name="vouchers" options={{ href: show("vouchers"), title: "Vouchers" }} />
        <Tabs.Screen name="portfolio" options={{ href: show("portfolio"), title: "Branches" }} />
        <Tabs.Screen name="branch-menu" options={{ href: show("branch-menu"), title: "Branch products" }} />

        {/* ── Detail and utility screens — never tabs ─────────────────── */}
        <Tabs.Screen name="product/[productId]" options={{ href: null, title: "Product" }} />
        <Tabs.Screen name="product-performance/[productId]" options={{ href: null, title: "Product performance" }} />
        <Tabs.Screen name="product/recipe/[productId]" options={{ href: null, title: "Recipe" }} />
        <Tabs.Screen name="ingredient/[ingredientId]" options={{ href: null, title: "Ingredient" }} />
        <Tabs.Screen name="ingredient/edit/[ingredientId]" options={{ href: null, title: "Edit ingredient" }} />
        <Tabs.Screen name="payment/[methodId]" options={{ href: null, title: "Payment Method" }} />
        <Tabs.Screen name="voucher/[voucherId]" options={{ href: null, title: "Voucher" }} />
        {/* One expense: receipt, history, Fix / Void — pushed from Expenses. */}
        <Tabs.Screen name="expense/[expenseId]" options={{ href: null, title: "Expense" }} />
        {/* Expense categories: add, rename, reorder, archive (store-wide `expenses`; the screen checks). */}
        <Tabs.Screen name="expense-categories" options={{ href: null, title: "Expense categories" }} />
        <Tabs.Screen name="category/[categoryId]" options={{ href: null, title: "Category" }} />
        <Tabs.Screen name="campaign/[campaignId]" options={{ href: null, title: "Campaign" }} />
        {/* One automatic text's settings and message — pushed from Texts. */}
        <Tabs.Screen name="automation/[recipe]" options={{ href: null, title: "Automation" }} />
        <Tabs.Screen name="scan" options={{ href: null, title: "Scan QR" }} />
        <Tabs.Screen name="order/[orderId]" options={{ href: null, title: "Order Detail" }} />
        {/* One table's party, its open orders and its scan-to-order code. */}
        <Tabs.Screen name="table/[tableId]" options={{ href: null, title: "Table" }} />
        {/* One bill over one or more orders: combine, split, print, collect. */}
        <Tabs.Screen name="bill" options={{ href: null, title: "Bill" }} />
        <Tabs.Screen
          name="pos-loyalty"
          options={{ href: null, title: "Redeem Reward", tabBarStyle: { display: "none" } }}
        />
        <Tabs.Screen name="pos-tender" options={{ href: null, title: "Take Payment" }} />
        <Tabs.Screen name="printer-settings" options={{ href: null, title: "Printer Settings" }} />
        {/* The receipt designer — a full-screen studio, so the real bar hides. */}
        <Tabs.Screen
          name="receipt-editor"
          options={{ href: null, title: "Receipt", tabBarStyle: { display: "none" } }}
        />
        <Tabs.Screen name="account" options={{ href: null, title: "Account" }} />
        <Tabs.Screen name="subscription" options={{ href: null, title: "Subscription" }} />
        <Tabs.Screen name="team" options={{ href: null, title: "Team" }} />
        {/* One person's own Store activity — pushed from Account or the Drawer. */}
        <Tabs.Screen name="my-activity" options={{ href: null, title: "Your activity" }} />
        {/* One refund / paid-cancel request to approve or read — from To review, Home, an order or a push. */}
        <Tabs.Screen name="approval/[approvalId]" options={{ href: null, title: "Request" }} />
        {/* Owner-only refund limits and who approves — pushed from Manage. */}
        <Tabs.Screen name="approval-rules" options={{ href: null, title: "Approval rules" }} />
        {/* Tills (Cashier 1, Cashier 2, zero-balance) — pushed from Manage or the Drawer. */}
        <Tabs.Screen name="cash-drawers" options={{ href: null, title: "Cash drawers" }} />
        {/* Cashier shifts & remittance (docs/plans/cashier-remittance, CONTRACTS §7) — every
            one a utility screen with its own gate; doors and hrefs live in lib/cash-routes.ts.
            Registered together, ahead of the screens that later waves add: until a file
            lands, expo-router only warns in development and nothing links to it. */}
        <Tabs.Screen name="cash-rules" options={{ href: null, title: "Shift & remit rules" }} />
        <Tabs.Screen name="shift-sales" options={{ href: null, title: "Shift sales" }} />
        <Tabs.Screen name="my-shifts" options={{ href: null, title: "My shifts" }} />
        {/* Export: the web Export page's files, built by the server as this account — pushed from Reports. */}
        <Tabs.Screen name="export" options={{ href: null, title: "Export" }} />
        {/* The 4-step count and remit needs the whole screen; ExpenseUndoHost lists it too. */}
        <Tabs.Screen name="end-shift" options={{ href: null, title: "End shift", tabBarStyle: { display: "none" } }} />
        <Tabs.Screen name="remittance" options={{ href: null, title: "Remittance" }} />
        <Tabs.Screen name="remittances" options={{ href: null, title: "Remittances" }} />
        <Tabs.Screen name="day-close" options={{ href: null, title: "Day close" }} />
        {/* VAT status, BIR details, Senior/PWD rules — pushed from Manage or the register. */}
        <Tabs.Screen name="tax-settings" options={{ href: null, title: "Tax & discounts" }} />
        {/* The Senior/PWD sales book and its reviews — pushed from Reports or Tax & discounts. */}
        <Tabs.Screen name="gov-discounts" options={{ href: null, title: "Senior & PWD" }} />
        {/* Owner-only order deletion — pushed from Account. */}
        <Tabs.Screen name="delete-orders" options={{ href: null, title: "Delete orders" }} />
        {/* One colleague's shifts, activity and access — pushed from Team. */}
        <Tabs.Screen name="staff/[userId]" options={{ href: null, title: "Staff" }} />
        {/* One guest's contact, spend and favourites — pushed from Customers. */}
        <Tabs.Screen name="customer/[customerId]" options={{ href: null, title: "Customer" }} />
        {/* One customer's stamp cards, rewards and orders — pushed from Rewards. */}
        <Tabs.Screen
          name="loyalty-member/[customerKey]"
          options={{ href: null, title: "Member" }}
        />
        {/* Platform "What's New" inbox + post — reached from Manage or a push. */}
        <Tabs.Screen name="whats-new/index" options={{ href: null, title: "What's New" }} />
        <Tabs.Screen name="whats-new/[announcementId]" options={{ href: null, title: "Update" }} />
        {/* The bell's list (low / out of stock) — reached from the header bell or a push. */}
        <Tabs.Screen name="notifications" options={{ href: null, title: "Notifications" }} />
        {/* Messenger conversations and one chat: reached from the Orders header or an order. */}
        <Tabs.Screen name="chats" options={{ href: null, title: "Chats" }} />
        <Tabs.Screen name="chat/[sessionId]" options={{ href: null, title: "Chat" }} />
        {/* Guided tour: the chapter list and one chapter — reached from the greeter or Manage. */}
        <Tabs.Screen name="tutorial/index" options={{ href: null, title: "Learn the app" }} />
        {/* The chapter draws its own bar inside the simulation, so the real one hides. */}
        <Tabs.Screen
          name="tutorial/[chapterId]"
          options={{ href: null, title: "Chapter", tabBarStyle: { display: "none" } }}
        />
      </Tabs>
      {/* The floating Owl assistant — only for stores with it switched on. */}
      <OwlLauncher bottomOffset={tabBarHeight} />
      {/* "Kitchen confirmed #07" for the counter — after the tabs so it sits on top. */}
      {canSeeOrders && <GlobalKitchenConfirmAlerts />}
    </>
  );
}
