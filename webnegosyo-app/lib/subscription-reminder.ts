import { useEffect } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { useAuthStore } from "../stores/auth-store";
import {
  buildSubscriptionExpiryNotice,
  resolveSubscriptionAccess,
  shouldFireSubscriptionReminder,
  toManilaDayKey,
} from "./subscription";

const STORAGE_KEY_PREFIX = "subscription_reminder_last_day_v1:";

/**
 * Fires at most one local device notification per Manila day when a signed-in
 * merchant's subscription is ending soon (<= 7 days) or in its grace period.
 */
export function SubscriptionReminderSync() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isSuperadmin = useAuthStore((s) => s.isSuperadmin);
  const isDemo = useAuthStore((s) => s.isDemo);
  const tenantId = useAuthStore((s) => s.tenantId);
  const subscription = useAuthStore((s) => s.subscription);

  useEffect(() => {
    if (!isAuthenticated || isSuperadmin || isDemo || !tenantId || !subscription) {
      return;
    }

    const nowIso = new Date().toISOString();
    const access = resolveSubscriptionAccess(subscription, nowIso);
    const notice = buildSubscriptionExpiryNotice(access);
    if (!notice) return;

    let cancelled = false;
    const todayKey = toManilaDayKey(nowIso);
    const storageKey = `${STORAGE_KEY_PREFIX}${tenantId}`;

    (async () => {
      try {
        const lastDay = await AsyncStorage.getItem(storageKey);
        if (cancelled || !shouldFireSubscriptionReminder(lastDay, todayKey)) return;

        await Notifications.scheduleNotificationAsync({
          content: {
            title: notice.title,
            body: notice.body,
            data: { type: "subscription_expiry" },
          },
          trigger: null,
        });

        await AsyncStorage.setItem(storageKey, todayKey);
      } catch {
        // Notification permissions denied or storage unavailable — ignore silently.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isSuperadmin, isDemo, tenantId, subscription]);

  return null;
}
