/**
 * A quick action's Send keeps ONE id until it goes out. A send that timed out
 * may still have reached the customer: closing the preview, opening it again
 * and tapping Send is the same tap (the server answers "already sent"), never
 * a second card.
 */
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { QuickSendSheet } from "./QuickSendSheet";
import type { StaffChip } from "../../lib/messenger-chat/staff-chat";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockPreviewStaffCard = jest.fn();
const mockSendStaffCard = jest.fn();
jest.mock("../../lib/messenger-chat/staff-chat-service", () => ({
  previewStaffCard: (...args: unknown[]) => mockPreviewStaffCard(...args),
  sendStaffCard: (...args: unknown[]) => mockSendStaffCard(...args),
}));

const chip = (): StaffChip => ({ card: "pay", label: "How to pay", orderId: "o-quick-send" });

function sheet(open: StaffChip | null, onSent = jest.fn()) {
  return <QuickSendSheet chip={open} tenantId="t1" sessionId="s-quick" name="Ana" onClose={jest.fn()} onSent={onSent} />;
}

async function tapSend() {
  await waitFor(() => expect(screen.getByText("Pay by GCash")).toBeTruthy());
  fireEvent.press(screen.getByText(/Send to Ana|Try again/));
  await waitFor(() => expect(mockSendStaffCard).toHaveBeenCalled());
}

beforeEach(() => {
  mockPreviewStaffCard.mockReset();
  mockSendStaffCard.mockReset();
  mockPreviewStaffCard.mockResolvedValue({ ok: true, value: [{ kind: "text", text: "Pay by GCash" }] });
});

it("reuses the Send id after a timeout, across closing and reopening, until it goes out", async () => {
  mockSendStaffCard.mockResolvedValueOnce({ ok: false, error: "Timed out" });
  const view = render(sheet(chip()));
  await tapSend();
  const firstId = mockSendStaffCard.mock.calls[0][1];
  await waitFor(() => expect(screen.getByText("Timed out")).toBeTruthy());

  // Closed, then the same chip opened again (a fresh object, as the screen makes one).
  view.rerender(sheet(null));
  view.rerender(sheet(chip()));
  mockSendStaffCard.mockClear();
  mockSendStaffCard.mockResolvedValueOnce({ ok: true, value: { alreadySent: true, pausedUntil: null } });
  const onSent = jest.fn();
  view.rerender(sheet(chip(), onSent));
  await tapSend();
  expect(mockSendStaffCard.mock.calls[0][1]).toBe(firstId);
  await waitFor(() => expect(onSent).toHaveBeenCalled());

  // It went out: sending the same card later is a new tap.
  view.rerender(sheet(null));
  view.rerender(sheet(chip()));
  mockSendStaffCard.mockClear();
  mockSendStaffCard.mockResolvedValueOnce({ ok: true, value: { alreadySent: false, pausedUntil: null } });
  await tapSend();
  expect(mockSendStaffCard.mock.calls[0][1]).not.toBe(firstId);
});
