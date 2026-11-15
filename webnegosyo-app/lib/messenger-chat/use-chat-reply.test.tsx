/**
 * A reply that timed out on the phone but reached the customer is logged as
 * this account's own staff line. The red "Try again" bubble must go then, or
 * staff retype it and the customer gets it twice.
 */
import { act, renderHook } from "@testing-library/react-native";
import { useAuthStore } from "../../stores/auth-store";
import type { ChatMessage } from "./chat";
import { useChatReply } from "./use-chat-reply";

const mockSendStaffText = jest.fn();
jest.mock("./staff-chat-service", () => ({
  sendStaffText: (...args: unknown[]) => mockSendStaffText(...args),
  setChatBotPaused: jest.fn(),
}));

const line = (id: string, sentAt: number, sentBy?: string): ChatMessage =>
  ({ id, direction: "staff", kind: "text", body: "Ready na po!", sentAt, ...(sentBy ? { sentBy } : {}) });

beforeEach(() => {
  mockSendStaffText.mockReset();
  useAuthStore.setState({ userId: "u-me" });
});

it("drops a failed reply once this account's line with its words reaches the log", async () => {
  mockSendStaffText.mockResolvedValue({ ok: false, error: "Timed out" });
  const onChanged = jest.fn();
  const { result, rerender } = renderHook(
    ({ messages }: { messages: ChatMessage[] }) => useChatReply({ tenantId: "t1", sessionId: "s1", messages, onChanged }),
    { initialProps: { messages: [] as ChatMessage[] } },
  );

  act(() => result.current.setDraft("Ready na po!"));
  await act(async () => result.current.submitDraft());
  expect(result.current.pending).toMatchObject([{ status: "failed", text: "Ready na po!" }]);

  // A Page Inbox line with the same words proves nothing about OUR send.
  rerender({ messages: [line("m0", Date.now() + 1000)] });
  expect(result.current.pending).toHaveLength(1);

  rerender({ messages: [line("m0", Date.now() + 1000), line("m1", Date.now() + 2000, "u-me")] });
  expect(result.current.pending).toEqual([]);
});
