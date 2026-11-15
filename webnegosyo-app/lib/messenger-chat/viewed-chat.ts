/**
 * Which Messenger chat is open on this phone right now. Kept apart from
 * `lib/notifications.ts` (which loads expo-notifications' native module) so
 * the chat screen can set it without pulling notifications into its imports.
 */

/** The Messenger chat open on screen right now (the chat screen sets it), or null. */
let viewedChatSessionId: string | null = null;

/** The chat screen in view says which chat it shows, so a push for that chat stays quiet here. */
export function setViewedChat(sessionId: string | null): void {
  viewedChatSessionId = sessionId;
}

/**
 * A "customer wrote" push for the chat this phone is showing: the line is
 * already on screen (the chat re-reads every few seconds), so no banner or
 * sound here. Every other push shows as before.
 */
export function isPushForViewedChat(data: unknown, viewed: string | null = viewedChatSessionId): boolean {
  if (viewed === null || typeof data !== "object" || data === null) return false;
  const { type, sessionId } = data as { type?: unknown; sessionId?: unknown };
  return type === "messenger_chat" && sessionId === viewed;
}
