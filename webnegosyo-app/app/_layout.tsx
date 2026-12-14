import { useEffect } from "react";
import { Alert, InteractionManager, Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import Constants from "expo-constants";
import {
  Stack,
  router,
  useRootNavigationState,
  useSegments,
  type ErrorBoundaryProps,
} from "expo-router";
import { ConvexAuthProvider } from "../lib/convex-provider";
import { QueryProvider } from "../lib/query/QueryProvider";
import { useAuthStore } from "../stores/auth-store";
import {
  MERCHANT_LANDING_HREF,
  SUPERADMIN_LANDING_HREF,
  needsTenantLookup,
  needsOutletLookup,
  type AppUserRow,
  type OutletRow,
  resolveSession,
  type TenantRow,
  TENANT_SESSION_SELECT,
} from "../lib/session-resolve";
import { SUBSCRIPTION_SELECT, type TenantSubscriptionRow } from "../lib/subscription";
import { usePrinterStore } from "../stores/printer-store";
import { useRegisterSettingsStore } from "../stores/register-settings-store";
import { supabase } from "../lib/supabase";
import { setBeforeSignOut, signOutThisDevice } from "../lib/sign-out";
import {
  BOOTSTRAP_UNREACHABLE_MESSAGE,
  classifyLookup,
  outcomeForThrown,
} from "../lib/session-bootstrap";
import {
  bindSessionSnapshotToAuth,
  isRetryableSessionError,
  loadSessionSnapshot,
  saveSessionSnapshot,
} from "../lib/offline/session-snapshot";
import { reportOffline, reportOnline } from "../lib/offline/connectivity";
import {
  SESSION_LOST_MESSAGE,
  SESSION_LOST_TITLE,
  bindSessionLossToAuth,
} from "../lib/session-loss";
import { requeueSignedOutRefusals } from "../lib/offline/order-outbox";
import { requeueSignedOutEditRefusals } from "../lib/offline/order-edits";

// Every sign-out first deletes this device's platform push token row, so a
// shared tablet stops receiving the previous person's approval pushes, and
// clears every bill reminder scheduled on this phone (they are the owner's).
setBeforeSignOut(withBillAlertsCleared(forgetPlatformDeviceToken, clearBillRemindersOnDevice));

// Bound once for the life of the process: a sign-out anywhere drops the
// offline session snapshot, so the next launch cannot open the old store.
bindSessionSnapshotToAuth(supabase.auth);

// A session the server revoked (password reset, global sign-out) must put the
// device back on the sign-in screen — not leave it polling as the anonymous
// role, where every order read is silently empty. See lib/session-loss.ts.
bindSessionLossToAuth({
  onAuthStateChange: (callback) => supabase.auth.onAuthStateChange((event) => callback(event)),
  isSignedInHere: () => {
    const { isAuthenticated, isDemo } = useAuthStore.getState();
    return isAuthenticated && !isDemo;
  },
  signOutLocally: () => useAuthStore.getState().clear(),
  tellStaff: () => Alert.alert(SESSION_LOST_TITLE, SESSION_LOST_MESSAGE),
  onSignedIn: () => {
    requeueSignedOutRefusals().catch((error) => {
      console.warn("[outbox] Could not requeue sales refused while signed out:", error);
    });
    requeueSignedOutEditRefusals().catch((error) => {
      console.warn("[outbox] Could not requeue order changes refused while signed out:", error);
    });
  },
});
import { postConvexMutation } from "../lib/convex-http";
import { getAccessTokenBounded } from "../lib/authorized-post";
import * as Notifications from "expo-notifications";
import {
  registerForPushNotifications,
  ensureOrdersChannel,
  ensureStockAlertsChannel,
  ensureCashAlertsChannel,
  ensureChatAlertsChannel,
  deviceChannels,
} from "../lib/notifications";
import { platformDeviceRegistration } from "../lib/platform-device-token";
import { forgetPlatformDeviceToken, upsertPlatformDeviceToken } from "../lib/announcements/service";
import { withBillAlertsCleared } from "../lib/expenses/bill-alerts";
import { clearBillRemindersOnDevice } from "../lib/expenses/bill-alerts-device";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { planPushRoute, readConsumed, rememberConsumed } from "../lib/approvals/push-consumed";
import {
  shouldRegisterPushToken,
  pushRegistrationOutletId,
  pushTokenCleanup,
  platformPushRegistration,
  platformPushCleanup,
} from "../lib/push-registration";
import { CrashFallback } from "../components/CrashFallback";
import { reportError, wrapRootComponent } from "../lib/sentry";
import { warnAboutScreensRuntime } from "../lib/native-runtime-parity";
import { useOrientationLock } from "../lib/use-orientation-lock";

/**
 * Runs at import time, before the first screen commits. Expo Go ships an
 * older `react-native-screens` natively than this app is built against, and
 * the resulting native TypeError gets blamed on the <Stack> below — so say so
 * in words first. Silent in every runtime that is not affected.
 */
warnAboutScreensRuntime(
  { appOwnership: Constants.appOwnership, isDev: __DEV__ },
  (message) => console.warn(message),
);

/**
 * App-wide Error Boundary. expo-router automatically wraps the route tree with
 * a same-file `ErrorBoundary` export, so ANY uncaught render throw anywhere in
 * the app degrades to this recoverable screen instead of force-closing the
 * process. "Sign Out" clears the (possibly demo) session and returns to login.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // React hands render throws to this boundary rather than the global handler,
  // so this is the only place Sentry can hear about them.
  useEffect(() => {
    reportError(error, { boundary: "root" });
  }, [error]);

  const handleSignOut = async () => {
    try {
      await signOutThisDevice(supabase);
    } catch {
      // No session to clear (e.g. demo mode) — ignore.
    }
    useAuthStore.getState().clear();
    await retry();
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

/**
 * Catch JS errors that escape React's render phase (async callbacks, event
 * handlers, native module callbacks). Without a handler these can terminate the
 * process in a release build; here we log them so failures are diagnosable.
 */
function useGlobalErrorHandler() {
  useEffect(() => {
    const g = globalThis as unknown as {
      ErrorUtils?: {
        getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
        setGlobalHandler?: (h: (error: unknown, isFatal?: boolean) => void) => void;
      };
    };
    const eu = g.ErrorUtils;
    if (!eu?.setGlobalHandler) return;
    const previous = eu.getGlobalHandler?.();
    eu.setGlobalHandler((error, isFatal) => {
      console.error("[GlobalError]", isFatal ? "(fatal)" : "", error);
      // Preserve the dev red-box; in production swallow non-fatal JS errors so a
      // stray async throw cannot force-close the app. `previous` is Sentry's own
      // handler, so a swallowed error has to be reported here instead.
      if (__DEV__ && previous) {
        previous(error, isFatal);
        return;
      }
      reportError(error, { handler: "global", fatal: String(Boolean(isFatal)) });
    });
    return () => {
      if (previous) eu.setGlobalHandler?.(previous);
    };
  }, []);
}

function useAuthInit() {
  const setAuth = useAuthStore((s) => s.setAuth);
  const bootstrapAttempt = useAuthStore((s) => s.bootstrapAttempt);

  useEffect(() => {
    const signedOut = () => setAuth({ isLoading: false, bootstrapError: null });
    // The stored session stays put: the merchant is asked to try again, not
    // to sign in again (lib/session-bootstrap.ts) — unless this device has the
    // last resolved store on disk, in which case the app opens on it and the
    // register runs offline (lib/offline/session-snapshot.ts).
    const unreachable = async (message: string, userId: string | null) => {
      const snapshot = await loadSessionSnapshot(userId);
      if (snapshot) {
        reportOffline();
        setAuth({ ...snapshot, isLoading: false, bootstrapError: null });
        return;
      }
      setAuth({ isLoading: false, bootstrapError: message });
    };

    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      // An expired access token that could not be refreshed offline comes
      // back as `session: null` WITH a retryable error — that is "unreachable",
      // not "signed out", and used to drop an offline merchant on the login.
      if (isRetryableSessionError(sessionError)) {
        await unreachable(BOOTSTRAP_UNREACHABLE_MESSAGE, null);
        return;
      }
      if (sessionError || !data.session?.user) {
        signedOut();
        return;
      }
      const userId = data.session.user.id;

      try {
        const appUserLookup = classifyLookup<AppUserRow>(
          await supabase
            .from("app_users")
            .select("tenant_id, role, is_owner, permissions, outlet_id, default_tab")
            .eq("user_id", data.session.user.id)
            .in("role", ["admin", "superadmin"])
            .single()
        );
        if (appUserLookup.kind === "unreachable") return unreachable(appUserLookup.message, userId);
        if (appUserLookup.kind === "missing") return signedOut();
        const appUser = appUserLookup.row;

        // A superadmin owns no tenant (tenant_id is NULL), so skip the lookup —
        // querying by a null id would miss and read as a failed sign-in.
        let tenant: TenantRow | null = null;
        let subscription: TenantSubscriptionRow | null = null;
        if (needsTenantLookup(appUser)) {
          const [tenantRes, subRes] = await Promise.all([
            supabase
              .from("tenants")
              .select(TENANT_SESSION_SELECT)
              .eq("id", appUser.tenant_id)
              .single(),
            supabase
              .from("tenant_subscriptions")
              .select(SUBSCRIPTION_SELECT)
              .eq("tenant_id", appUser.tenant_id)
              .maybeSingle(),
          ]);
          const tenantLookup = classifyLookup<TenantRow>(tenantRes);
          if (tenantLookup.kind === "unreachable") return unreachable(tenantLookup.message, userId);
          tenant = tenantLookup.kind === "row" ? tenantLookup.row : null;
          if (!subRes.error) {
            subscription = (subRes.data as TenantSubscriptionRow | null) ?? null;
          }
        }

        // Branch-confined accounts carry their branch onto the session; the
        // name is snapshotted onto counter sales, so it is read here once.
        let outlet: OutletRow | null = null;
        if (needsOutletLookup(appUser)) {
          const outletLookup = classifyLookup<OutletRow>(
            await supabase.from("outlets").select("id, name").eq("id", appUser.outlet_id).single()
          );
          if (outletLookup.kind === "unreachable") return unreachable(outletLookup.message, userId);
          outlet = outletLookup.kind === "row" ? outletLookup.row : null;
        }
        const session = resolveSession(userId, appUser, tenant, outlet, subscription);

        if (session.mode === "denied" || !session.auth) {
          signedOut();
          return;
        }

        setAuth({ ...session.auth, bootstrapError: null });
        // The server answered, so the register is online — and this resolved
        // store is what an offline launch will open on next time.
        reportOnline();
        void saveSessionSnapshot(session.auth);
      } catch (e: unknown) {
        await unreachable(outcomeForThrown(e).message, userId);
      }
    });
  }, [setAuth, bootstrapAttempt]);
}

function useAuthRedirect() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const bootstrapError = useAuthStore((s) => s.bootstrapError);
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const impersonatedTenantId = useAuthStore((s) => s.impersonatedTenantId);

  const rootNavigationState = useRootNavigationState();
  const navigatorReady = rootNavigationState?.key != null;

  // Which group we are already in, so a redirect only fires when it changes
  // something. Re-dispatching router.replace("/(main)/...") while already on
  // (main) remounts the tab navigator with a fresh, state-less route while its
  // nested params are already marked consumed — react-navigation then calls
  // TabRouter.getRehydratedState(undefined) and throws
  // "Cannot read property 'stale' of undefined".
  const group = useSegments()[0];

  useEffect(() => {
    if (isLoading || !navigatorReady) return;
    // The lookup failed, not the sign-in: app/index.tsx shows a retry.
    if (bootstrapError !== null && !isAuthenticated) return;

    if (isAuthenticated) {
      // A superadmin belongs on the platform surface — unless they have opened
      // a tenant, in which case the merchant tree is exactly where they want
      // to be and this must not yank them back out.
      const wantsPlatform = isSuperadmin && impersonatedTenantId === null;
      const wantedGroup = wantsPlatform ? "(superadmin)" : "(main)";
      if (group !== wantedGroup) {
        router.replace(
          wantsPlatform ? SUPERADMIN_LANDING_HREF : MERCHANT_LANDING_HREF
        );
      }
      return;
    }
    // Signed out: the welcome screen, which leads to Log in or the demo.
    if (group !== "(auth)") router.replace("/(auth)/welcome");
  }, [
    isLoading,
    bootstrapError,
    isAuthenticated,
    navigatorReady,
    group,
    isSuperadmin,
    impersonatedTenantId,
  ]);
}

// The store's deployment gates these writes on the session token, read with a
// deadline: a stalled auth refresh must not hold up order alerts.
const PUSH_AUTH_TOKEN_TIMEOUT_MS = 5_000;
const readPushAuthToken = () => getAccessTokenBounded(PUSH_AUTH_TOKEN_TIMEOUT_MS);

function usePushNotifications() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const convexUrl = useAuthStore((s) => s.convexUrl);
  const orderBackend = useAuthStore((s) => s.orderBackend);
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const impersonatedTenantId = useAuthStore((s) => s.impersonatedTenantId);

  // Create the ringtone channel as early as possible — before login — so the
  // first order's local alert can ring even if push registration hasn't run.
  useEffect(() => {
    ensureOrdersChannel().catch(() => {});
    ensureStockAlertsChannel().catch(() => {});
    ensureCashAlertsChannel().catch(() => {});
    ensureChatAlertsChannel().catch(() => {});
  }, []);

  useEffect(() => {
    const userId = useAuthStore.getState().userId;
    const session = {
      isAuthenticated,
      userId,
      convexUrl,
      orderBackend,
      isSuperadmin,
      impersonatedTenantId,
      // The account's branch and tenant, read fresh rather than subscribed:
      // this effect only re-runs on the deps below, and both are fixed for a
      // session (impersonation changes orderBackend/convexUrl, which are deps).
      outletId: useAuthStore.getState().outletId,
      tenantId:
        useAuthStore.getState().impersonatedTenantId ??
        useAuthStore.getState().tenantId,
    };

    // A superadmin viewing someone else's store is a spectator: never subscribe
    // them to that store's order alerts, and drop any token an earlier build
    // left behind in that deployment.
    const platformStale = platformPushCleanup(session);
    if (platformStale) {
      supabase
        .from("push_tokens")
        .delete()
        .eq("tenant_id", platformStale.tenantId)
        .eq("user_id", platformStale.userId)
        .then(undefined, () => {});
    }

    const stale = pushTokenCleanup(session);
    if (stale) {
      postConvexMutation(
        {
          convexUrl: stale.convexUrl,
          path: "notifications:removePushToken",
          args: { userId: stale.userId },
        },
        { getToken: readPushAuthToken }
      ).then((result) => {
        if (!result.ok) console.warn("Failed to remove push token:", result.error);
      });
    }

    // Platform messages (What's New posts, on-command notices) are filed in
    // ONE table for every signed-in device, whatever the store's order
    // backend — see lib/platform-device-token.ts.
    const deviceTarget = platformDeviceRegistration({
      ...session,
      isDemo: useAuthStore.getState().isDemo,
      tenantId: useAuthStore.getState().tenantId,
    });
    const wantsOrderPush = shouldRegisterPushToken(session) && !!userId;
    if (!deviceTarget && !wantsOrderPush) return;
    // A platform-backend store files the token in the shared `push_tokens`
    // table, where the orders trigger fans pushes out; everyone else keeps
    // registering with their Convex deployment.
    const platformTarget = wantsOrderPush ? platformPushRegistration(session) : null;
    if (!deviceTarget && !platformTarget && !convexUrl) return;

    // registerForPushNotifications() presents a native OS permission prompt
    // (UIAlertController on iOS). Firing it in the same tick as the
    // post-login router.replace() races the UINavigationController's
    // setViewControllers transition — on iPad this "unbalanced appearance
    // transition" silently terminates the app (no crash log, matches Apple
    // review report of app quitting on login with real credentials, since the
    // read-only demo path has no userId and never reaches this effect).
    // InteractionManager defers the prompt until the navigation transition
    // and any other queued interactions have finished.
    const task = InteractionManager.runAfterInteractions(() => {
      registerForPushNotifications().then(async (token) => {
        if (!token) return;
        if (deviceTarget) {
          // Reports the Android channels created above (approvals), so the
          // server only targets a channel this phone actually has.
          upsertPlatformDeviceToken({ token, ...deviceTarget, channels: deviceChannels() }).catch((e) => {
            console.warn("Failed to register platform device token:", e);
          });
        }
        if (!wantsOrderPush) return;
        if (platformTarget) {
          const { error } = await supabase.from("push_tokens").upsert(
            {
              tenant_id: platformTarget.tenantId,
              user_id: platformTarget.userId,
              token,
              platform: Platform.OS === "ios" ? "ios" : "android",
              outlet_id: platformTarget.outletId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "tenant_id,token" }
          );
          if (error) {
            console.warn("Failed to register push token:", error.message);
          }
          return;
        }
        if (!convexUrl) return;
        const registered = await postConvexMutation(
          {
            convexUrl,
            path: "notifications:registerPushToken",
            args: {
              userId,
              token,
              platform: Platform.OS === "ios" ? "ios" : "android",
              // Binds this device to its branch so it is only rung for that
              // branch's orders. Omitted for an owner, who hears every one.
              outletId: pushRegistrationOutletId(session),
            },
          },
          { getToken: readPushAuthToken }
        );
        if (!registered.ok) {
          console.warn("Failed to register push token:", registered.error);
        }
      }).catch((e) => {
        console.warn("Push notification registration failed:", e);
      });
    });

    return () => task.cancel();
  }, [isAuthenticated, convexUrl, orderBackend, isSuperadmin, impersonatedTenantId]);
}

/** Responses already claimed this process, so a warm start's double report opens one screen. */
const routedPushResponses = new Set<string>();

/**
 * The app's one push router: opens the screen a tapped push (or one of its
 * action buttons) points at — approvals (review screen; Approve/Decline carry
 * their intent), What's New posts, low-stock alerts and texting notifications
 * (in that order; lib/approvals/push-route.ts `routeFromPushResponse`) — both
 * for a tap that wakes a running app and for the tap that launched it. Order
 * pushes match none of these and are left to the order screens.
 *
 * A response is acted on once EVER: handled keys are persisted for 7 days
 * (lib/approvals/push-consumed.ts), so a kill and reopen after Undo cannot
 * replay an Approve on binaries without `clearLastNotificationResponse`. An
 * Approve older than two minutes, or one whose history cannot be read, opens
 * the review screen without the approving countdown.
 */
function usePushResponseRouting() {
  useEffect(() => {
    const open = async (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const key = `${response.notification.request.identifier}:${response.actionIdentifier}`;
      if (routedPushResponses.has(key)) return;
      routedPushResponses.add(key);
      const now = Date.now();
      const route = planPushRoute({
        data: response.notification.request.content.data,
        actionIdentifier: response.actionIdentifier,
        key,
        notifiedAt: response.notification.date,
        now,
        consumed: await readConsumed(AsyncStorage, now),
      });
      if (!route) return;
      await rememberConsumed(AsyncStorage, key, now);
      if (route.startsWith("/(main)/approval/")) {
        try {
          Notifications.clearLastNotificationResponse();
        } catch {
          // An older binary without the native call: the persisted list guards replays.
        }
      }
      router.push(route as never);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((response) => void open(response));
    return () => sub.remove();
  }, []);
}

function RootLayout() {
  useGlobalErrorHandler();
  // Tablets lie down, handsets stand up — see lib/use-orientation-lock.ts.
  useOrientationLock();
  useAuthInit();
  useAuthRedirect();
  usePushNotifications();
  usePushResponseRouting();

  // Load saved device settings (printer config, register prefs) on app start
  useEffect(() => {
    usePrinterStore.getState().loadSaved();
    useRegisterSettingsStore.getState().loadSaved();
  }, []);

  // The query cache sits OUTSIDE the Convex provider so the element wrapping
  // the navigation tree is exactly what it was (see lib/convex-provider.tsx).
  return (
    // react-native-gesture-handler needs this at the root or its handlers
    // never fire on Android. Nothing needed it until the floor plan's tables
    // became draggable; it is a plain flex container everywhere else.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryProvider>
        <ConvexAuthProvider>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="(main)" />
            <Stack.Screen name="(superadmin)" />
          </Stack>
        </ConvexAuthProvider>
      </QueryProvider>
    </GestureHandlerRootView>
  );
}

// Sentry's touch breadcrumbs and component context hang off the root.
export default wrapRootComponent(RootLayout);
