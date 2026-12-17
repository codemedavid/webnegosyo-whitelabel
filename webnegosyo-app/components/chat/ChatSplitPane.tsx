import React, { useMemo, useState, type ReactNode } from "react";
import { FlatList, StyleSheet, Text, TouchableOpacity, View, type ViewStyle } from "react-native";
import { colors, radius, spacing, typography } from "../../theme/colors";
import { ChatLine } from "./ChatLine";
import { ChatFillSheet } from "./ChatFillSheet";
import { fillRegisterFromChat } from "./ChatOrderBanner";
import { useChatThread } from "../../lib/messenger-chat/use-chats";
import { useIsScreenFocused } from "../../lib/query/use-screen-focus";
import {
  CHAT_PANE_LINES,
  CHAT_SPLIT_LABELS,
  CHAT_SPLIT_MIN_HEIGHT,
  CHAT_SPLIT_SIZES,
  chatPeekLines,
  chatSplitFlex,
  type ChatSplitSize,
} from "../../lib/messenger-chat/chat-split";

interface ChatSplitPaneProps {
  sessionId: string;
  name: string;
  /**
   * `split`: above the register on a phone, with the More chat · Half · More
   * menu switch. `column`: a tablet column left of the grid, full height.
   */
  variant: "split" | "column";
  /** Space for the notch (the pane is the top of the screen). */
  topInset: number;
  /**
   * `split`: the register's menu, laid out below the chat. The pane splits
   * the height it is given between the two, so the menu always gets its
   * share of what is really left (not of the window).
   */
  below?: ReactNode;
  style?: ViewStyle;
}

/**
 * What the customer wrote, kept on screen while the order is rung up (plan
 * 2026-11-15, canvas 4a / 4c). The register below is the normal register:
 * same cart, same send. A tap on a line opens the tap-to-fill sheet (name,
 * phone, address, note), the same one the banner's "View chat" opens.
 */
export function ChatSplitPane({ sessionId, name, variant, topInset, below, style }: ChatSplitPaneProps) {
  const [size, setSize] = useState<ChatSplitSize>("half");
  const [isFillOpen, setIsFillOpen] = useState(false);
  // Keeps reading at the chat screen's pace while the register is in view (the
  // POS tab stays mounted behind other tabs; the app's background stops it too).
  const isOnScreen = useIsScreenFocused();
  const { thread, isLoading, error } = useChatThread(sessionId, { isLive: isOnScreen });

  const isSplit = variant === "split";
  const flex = isSplit ? chatSplitFlex(size) : null;
  const isPeek = isSplit && flex === null;
  const messages = thread?.messages;
  // Newest first for the inverted list: the latest line sits just above the switch.
  const lines = useMemo(() => (messages ?? []).slice(-CHAT_PANE_LINES).reverse(), [messages]);
  // "More menu": the newest thing a person said, oldest first, sized to its lines.
  const peek = useMemo(() => chatPeekLines(messages ?? []), [messages]);
  const fullName = [thread?.session.firstName, thread?.session.lastName].filter(Boolean).join(" ");

  const empty = (
    <Text style={styles.empty}>
      {isLoading ? "Loading the chat…" : error ? "The chat could not be loaded." : "No messages in the last 30 days."}
    </Text>
  );

  const pane = (
    <View
      style={[
        isSplit ? styles.split : styles.column,
        flex ? { flex: flex.chat, minHeight: CHAT_SPLIT_MIN_HEIGHT } : null,
        { paddingTop: topInset },
        style,
      ]}
      accessibilityLabel={`Chat with ${name}`}
    >
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>Chat with {name}</Text>
        <TouchableOpacity
          onPress={() => setIsFillOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`Copy details from the chat with ${name}`}
          hitSlop={8}
        >
          <Text style={styles.headerAction}>Copy details</Text>
        </TouchableOpacity>
      </View>

      {isPeek ? (
        <View style={styles.peek}>
          {peek.length === 0
            ? empty
            : peek.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  activeOpacity={0.7}
                  disabled={item.direction !== "in"}
                  onPress={() => setIsFillOpen(true)}
                  accessibilityHint={item.direction === "in" ? "Copy a name, phone or address from this chat onto the order" : undefined}
                >
                  <ChatLine message={item} compact />
                </TouchableOpacity>
              ))}
        </View>
      ) : (
        // Clipped: an inverted list otherwise draws its older lines up over the header.
        <View style={styles.body}>
          {lines.length === 0 ? (
            empty
          ) : (
            <FlatList
              data={lines}
              inverted
              keyExtractor={(line) => line.id}
              contentContainerStyle={styles.lines}
              renderItem={({ item }) => (
                <TouchableOpacity
                  activeOpacity={0.7}
                  disabled={item.direction !== "in"}
                  onPress={() => setIsFillOpen(true)}
                  accessibilityHint={item.direction === "in" ? "Copy a name, phone or address from this chat onto the order" : undefined}
                >
                  <ChatLine message={item} />
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      )}

      {isSplit ? (
        <View style={styles.switchBar} accessibilityRole="tablist">
          <View style={styles.segments}>
            {CHAT_SPLIT_SIZES.map((option) => {
              const isOn = option === size;
              return (
                <TouchableOpacity
                  key={option}
                  style={[styles.segment, isOn && styles.segmentOn]}
                  onPress={() => setSize(option)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isOn }}
                  hitSlop={{ top: 6, bottom: 6 }}
                >
                  <Text style={[styles.segmentText, isOn && styles.segmentTextOn]}>{CHAT_SPLIT_LABELS[option]}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}

      <ChatFillSheet
        visible={isFillOpen}
        sessionId={sessionId}
        name={name}
        facebookName={fullName || null}
        onClose={() => setIsFillOpen(false)}
        onFill={fillRegisterFromChat}
      />
    </View>
  );

  if (!isSplit) return pane;
  return (
    <View style={styles.splitRoot}>
      {pane}
      <View style={{ flex: flex ? flex.menu : 1 }}>{below}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  split: {
    backgroundColor: colors.surfaceSubtle,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  column: {
    flex: 1,
    backgroundColor: colors.surfaceSubtle,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.separator,
  },
  splitRoot: { flex: 1 },
  body: { flex: 1, overflow: "hidden" },
  peek: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  title: { ...typography.caption, fontWeight: "700", color: colors.textPrimary, flex: 1 },
  headerAction: { ...typography.caption, fontWeight: "700", color: colors.accent },
  lines: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  empty: { ...typography.caption, color: colors.textMuted, textAlign: "center", padding: spacing.lg },
  // Slim: no drag grip (the pane is sized by tapping, not dragging).
  switchBar: { alignItems: "center", paddingBottom: spacing.xs, paddingTop: 2 },
  segments: {
    flexDirection: "row",
    gap: 2,
    padding: 2,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
  },
  segment: { paddingHorizontal: spacing.md, paddingVertical: 3, borderRadius: radius.full, minHeight: 26, justifyContent: "center" },
  segmentOn: { backgroundColor: colors.primary },
  segmentText: { ...typography.caption, fontWeight: "700", color: colors.textSecondary },
  segmentTextOn: { color: colors.textOnDark },
});
