/**
 * The chat beside a sale being rung up: while the sheet is open the thread is
 * read live, so the number or address the customer types right now appears.
 */
import React from "react";
import { render } from "@testing-library/react-native";
import { ChatFillSheet } from "./ChatFillSheet";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockUseChatThread = jest.fn();
jest.mock("../../lib/messenger-chat/use-chats", () => ({
  useChatThread: (sessionId: unknown, options: unknown) => mockUseChatThread(sessionId, options),
}));

const idle = { thread: { messages: [] }, isLoading: false, error: null, refetch: jest.fn() };

function sheet(visible: boolean) {
  return <ChatFillSheet visible={visible} sessionId="s1" name="Ana" facebookName="Ana Cruz" onClose={jest.fn()} onFill={() => ""} />;
}

beforeEach(() => {
  mockUseChatThread.mockReset();
  mockUseChatThread.mockReturnValue(idle);
});

it("reads the chat live while the sheet is open", () => {
  render(sheet(true));
  expect(mockUseChatThread).toHaveBeenLastCalledWith("s1", { isLive: true });
});

it("reads nothing (and polls nothing) while closed", () => {
  render(sheet(false));
  expect(mockUseChatThread).toHaveBeenLastCalledWith(null, { isLive: false });
});
