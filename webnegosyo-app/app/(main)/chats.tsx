import React, { useCallback, useMemo, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { BackHeader } from "../../components/BackHeader";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LoadingState } from "../../components/LoadingState";
import { ChatAvatar } from "../../components/chat/ChatAvatar";
import { useTickerNow } from "../../components/TickerProvider";
import { chatHref } from "../../lib/navigation";
import { formatDailyOrderNumber } from "../../lib/order-number";
import { getStatusMeta } from "../../lib/order-visuals";
import {
  botState,
  chatCustomerName,
  formatChatAge,
  isChatUnread,
  mergeChatPages,
  needsReplyLabel,
  sortChatsForMonitoring,
} from "../../lib/messenger-chat/chat";
import { platformChatDb } from "../../lib/messenger-chat/client";
import { fetchChats, type ChatListEntry } from "../../lib/messenger-chat/repo";
import { useCanReadChats, useChats, useUnreadChats, useWaitingChats } from "../../lib/messenger-chat/use-chats";
import { useIsScreenFocused } from "../../lib/query/use-screen-focus";
import { colors, radius, shadow, spacing, typography } from "../../theme/colors";

// The store's Messenger conversations, newest first, each with the customer's
// latest order. Opened from the Orders header: it answers "who is this, and
// what did they say?" without leaving the app for the Page inbox.

const ChatRow = React.memo(function ChatRow({ entry, nowMs }: { entry: ChatListEntry; nowMs: number }) {
  const { session, order } = entry;
  const name = chatCustomerName(session);
  const bot = botState(session, nowMs);
  const status = order ? getStatusMeta(order.status) : null;
  const waiting = needsReplyLabel(session, nowMs);
  // The customer wrote and nobody on the team has opened the chat since.
  const isUnread = isChatUnread(session);

  return (
    <TouchableOpacity
      style={[styles.row, waiting !== null && styles.rowWaiting]}
      activeOpacity={0.8}
      onPress={() => router.push(chatHref(session.id))}
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${name}.${isUnread ? " Unread." : ""} ${session.lastMessagePreview ?? ""}`}
    >
      <ChatAvatar name={name} photoUrl={session.photoUrl} size={44} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={[styles.name, isUnread && styles.nameUnread]} numberOfLines={1}>
            {name}
          </Text>
          <Text style={[styles.age, isUnread && styles.ageUnread]}>{formatChatAge(session.lastMessageAt, nowMs)}</Text>
          {isUnread ? <View style={styles.unreadDot} accessibilityElementsHidden importantForAccessibility="no" /> : null}
        </View>
        <Text style={[styles.preview, isUnread && styles.previewUnread]} numberOfLines={1}>
          {session.lastMessagePreview ?? "No recent message"}
        </Text>
        {order || bot.isPaused || waiting ? (
          <View style={styles.chips}>
            {waiting ? (
              <View style={[styles.chip, styles.waitingChip]}>
                <Text style={[styles.chipText, styles.waitingText]}>{waiting}</Text>
              </View>
            ) : null}
            {order && status ? (
              <View style={[styles.chip, { backgroundColor: status.bg }]}>
                <Text style={[styles.chipText, { color: status.text }]}>
                  {formatDailyOrderNumber(order.dailyNumber, order.id)} · {status.label}
                </Text>
              </View>
            ) : null}
            {bot.isPaused ? (
              <View style={[styles.chip, styles.pausedChip]}>
                <Text style={[styles.chipText, styles.pausedText]}>{bot.label}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
});

export default function ChatsScreen() {
  const { canRead, tenantId } = useCanReadChats();
  // New chats, "Needs a reply" and unread show up on their own while the list is in view.
  const isOnScreen = useIsScreenFocused();
  const { chats, hasMore, isLoading, isRefetching, error, refetch } = useChats(true, { isLive: isOnScreen });
  const { chats: waitingChats, refetch: refetchWaiting } = useWaitingChats({ isLive: isOnScreen });
  const { refetch: refetchUnread } = useUnreadChats();
  const nowMs = useTickerNow();

  // Pages after the first live here. A poll or a focus refresh keeps them (the
  // first page's copy of a chat wins); only pulling to refresh starts over.
  const [more, setMore] = useState<ChatListEntry[]>([]);
  const [canLoadMore, setCanLoadMore] = useState<boolean | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const refreshAll = useCallback(() => {
    void refetch();
    void refetchWaiting();
    void refetchUnread();
  }, [refetch, refetchWaiting, refetchUnread]);

  const pullToRefresh = useCallback(() => {
    setMore([]);
    setCanLoadMore(null);
    refreshAll();
  }, [refreshAll]);

  useFocusEffect(refreshAll);

  // Waiting chats come from their own read, so one that fell below the first
  // page is still on top and counted.
  const paged = useMemo(() => mergeChatPages(chats, more), [chats, more]);
  const all = useMemo(() => mergeChatPages(paged, waitingChats), [paged, waitingChats]);
  // Who waits on a person sits on top, longest wait first.
  const shown = useMemo(() => sortChatsForMonitoring(all), [all]);
  const waitingCount = useMemo(() => all.filter((entry) => entry.session.needsReplySince != null).length, [all]);
  const hasNextPage = canLoadMore ?? hasMore;
  const renderRow = useCallback(({ item }: { item: ChatListEntry }) => <ChatRow entry={item} nowMs={nowMs} />, [nowMs]);

  const loadMore = useCallback(async () => {
    // The cursor is the newest-first pages' last row (a waiting chat may be older, and would skip chats).
    const last = paged[paged.length - 1];
    if (!hasNextPage || isLoadingMore || !tenantId || !last?.session.lastMessageAt) return;
    setIsLoadingMore(true);
    const result = await fetchChats(platformChatDb, tenantId, last.session.lastMessageAt);
    setIsLoadingMore(false);
    if (!result.ok) return;
    setMore((current) => [...current, ...result.value.chats]);
    setCanLoadMore(result.value.hasMore);
  }, [paged, hasNextPage, isLoadingMore, tenantId]);

  return (
    <View style={styles.screen}>
      <BackHeader title="Chats" subtitle="Messenger conversations, last 30 days" />
      {!canRead ? (
        <EmptyState
          icon="message"
          title="Chats aren't available here"
          message="Chats show for stores on SmartMenu's order system, to accounts that can see orders."
        />
      ) : error && chats.length === 0 ? (
        <ErrorState message={error} onRetry={() => void refetch()} />
      ) : isLoading ? (
        <LoadingState fullScreen />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(entry) => entry.session.id}
          renderItem={renderRow}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            waitingCount > 0 ? (
              <View style={styles.summary} accessibilityRole="summary">
                <Text style={styles.summaryCount}>{waitingCount}</Text>
                <Text style={styles.summaryText}>
                  {waitingCount === 1 ? "customer is waiting for a person" : "customers are waiting for a person"}
                </Text>
              </View>
            ) : null
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={pullToRefresh} />}
          ListEmptyComponent={
            <EmptyState
              icon="message"
              title="No chats yet"
              message="When a customer messages your Facebook Page, the conversation shows here."
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl * 2 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    ...shadow.sm,
  },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  name: { ...typography.heading, color: colors.textPrimary, flex: 1 },
  nameUnread: { fontWeight: "800" },
  age: { ...typography.caption, color: colors.textMuted },
  ageUnread: { color: colors.accent, fontWeight: "700" },
  unreadDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  preview: { ...typography.caption, color: colors.textMuted },
  previewUnread: { color: colors.textPrimary, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  chip: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.full },
  chipText: { fontSize: 11, fontWeight: "700" },
  pausedChip: { backgroundColor: colors.primaryLight },
  rowWaiting: { borderLeftWidth: 3, borderLeftColor: colors.accent },
  waitingChip: { backgroundColor: colors.accentLight },
  waitingText: { color: colors.statusPreparing.text },
  summary: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.heroInk,
    marginBottom: spacing.xs,
  },
  summaryCount: { fontSize: 28, fontWeight: "800", color: colors.heroInkText },
  summaryText: { ...typography.caption, fontWeight: "700", color: colors.heroInkText, flex: 1 },
  pausedText: { color: colors.textPrimary },
});
