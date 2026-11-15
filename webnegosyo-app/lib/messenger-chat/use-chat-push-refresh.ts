/**
 * A Messenger chat push that lands while the app is open refreshes what shows
 * chats (the Orders badge, the chats list, the waiting list, that chat), so
 * the screen agrees with the banner at once instead of at the next poll.
 * Mounted once in the main layout, beside the stock-alert refresh.
 */

import { useEffect } from "react";
import * as Notifications from "expo-notifications";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "../../stores/auth-store";
import { invalidateResources } from "../query/resource-cache";
import { CHAT_THREAD_RESOURCE } from "./chat";
import { CHAT_READ_STATE_RESOURCES } from "./use-chats";

export function isChatPush(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === "messenger_chat";
}

export function useChatPushRefresh(): void {
  const queryClient = useQueryClient();
  const tenantId = useAuthStore((s) => s.tenantId);
  useEffect(() => {
    if (!tenantId) return;
    const sub = Notifications.addNotificationReceivedListener((notification) => {
      if (!isChatPush(notification.request.content.data)) return;
      void invalidateResources(queryClient, [...CHAT_READ_STATE_RESOURCES, CHAT_THREAD_RESOURCE], tenantId);
    });
    return () => sub.remove();
  }, [queryClient, tenantId]);
}
