/**
 * Taking an order for a chat on a phone (canvas 4a): the chat on top, the
 * register below, and a switch between them with three sizes. Pure.
 *
 * The two share whatever the screen leaves between the app's bars and the
 * sale sheet, by flex — never a share of the WINDOW, which also holds the
 * status bar, the tab bar and the sale sheet and so left the menu a strip
 * of photo tops (owner, 2026-11-15).
 */

export const CHAT_SPLIT_SIZES = ["chat", "half", "menu"] as const;
export type ChatSplitSize = (typeof CHAT_SPLIT_SIZES)[number];

export const CHAT_SPLIT_LABELS: Record<ChatSplitSize, string> = {
  chat: "More chat",
  half: "Half",
  menu: "More menu",
};

/**
 * Flex weights of the chat and the menu for a size; `null` = the chat takes
 * only what its newest lines need (a peek) and the menu takes the rest.
 * "Half" leans to the menu: the chat's weight carries its own header and
 * switch, the menu's carries its category rail, and an order is rung up on
 * the menu.
 */
const FLEX: Record<ChatSplitSize, { chat: number; menu: number } | null> = {
  chat: { chat: 3, menu: 2 },
  half: { chat: 2, menu: 3 },
  menu: null,
};

export function chatSplitFlex(size: ChatSplitSize): { chat: number; menu: number } | null {
  return FLEX[size];
}

/** The chat never shrinks below this in "More chat" / "Half" (a short phone, a big sale sheet). */
export const CHAT_SPLIT_MIN_HEIGHT = 120;

/** Newest lines the pane keeps above the register (older ones are one tap away in the chat). */
export const CHAT_PANE_LINES = 40;
/** "More menu" shows only the newest line or two. */
export const CHAT_PANE_PEEK_LINES = 2;

/** How many of the newest lines the pane shows: the tablet column always shows the full count. */
export function chatPaneLineLimit(size: ChatSplitSize | "column"): number {
  return size === "menu" ? CHAT_PANE_PEEK_LINES : CHAT_PANE_LINES;
}

interface PeekLine {
  direction: "in" | "bot" | "staff" | string;
}

/**
 * The newest lines worth a glance while the menu has the screen: what the
 * customer and staff said. The bot's "Sent the menu" summaries are skipped —
 * a peek of two of those told the cashier nothing. A chat with only bot lines
 * still shows its newest one. Oldest first.
 */
export function chatPeekLines<T extends PeekLine>(messages: readonly T[], limit = CHAT_PANE_PEEK_LINES): T[] {
  const people = messages.filter((message) => message.direction !== "bot");
  const pool = people.length > 0 ? people : messages;
  return pool.slice(-limit);
}
