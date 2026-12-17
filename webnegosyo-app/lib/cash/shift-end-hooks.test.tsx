/**
 * End shift is a hidden TAB: it stays mounted after the shift is closed, and
 * the app re-reads every mounted query when it comes back to the front. The
 * preview used to be asked again on each foreground for the closed shift
 * (≈178 × "This shift is already closed." a day on the platform). A closed
 * shift is never previewed, and "already closed" is a final answer.
 */
import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { focusManager } from "@tanstack/query-core";

const mockRpc = jest.fn();
jest.mock("../supabase", () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock("../../stores/auth-store", () => ({
  useAuthStore: (select: (s: { tenantId: string; impersonatedTenantId: null }) => unknown) => select({ tenantId: "t1", impersonatedTenantId: null }),
}));

import { createAppQueryClient } from "../query/query-client";
import { useClosePreview } from "./shift-end-hooks";

const PREVIEW = { source: "server", hidden: false, expectedCents: 100, breakdown: null, nonCashByMethod: null, floatCents: 0, isZeroBalance: false, countAttempts: 0 };
const CLOSED = { data: null, error: { code: "55000", message: "This shift is already closed." } };

let client: QueryClient;
function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** The app going to the background and back, as AppState drives it. */
async function comeBackToFront() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

const previewCalls = () => mockRpc.mock.calls.filter(([fn]) => fn === "preview_shift_close").length;

beforeEach(() => {
  client = createAppQueryClient();
  mockRpc.mockReset();
});
afterEach(() => {
  client.clear();
  focusManager.setFocused(undefined);
});

describe("useClosePreview", () => {
  it("re-reads an OPEN shift's preview when the app comes back (the count needs fresh figures)", async () => {
    mockRpc.mockResolvedValue({ data: PREVIEW, error: null });
    const { result } = renderHook(() => useClosePreview("s1"), { wrapper });
    await waitFor(() => expect(result.current.data).toMatchObject({ ok: true }));
    await comeBackToFront();
    await waitFor(() => expect(previewCalls()).toBe(2));
  });

  it("asks once for a shift the server says is closed, then never again on foreground", async () => {
    mockRpc.mockResolvedValue(CLOSED);
    const { result } = renderHook(() => useClosePreview("s1"), { wrapper });
    await waitFor(() => expect(result.current.data).toMatchObject({ ok: false, refusal: "not_open" }));
    await comeBackToFront();
    await comeBackToFront();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(previewCalls()).toBe(1);
  });

  it("never asks for a shift the shift row already says is closed", async () => {
    mockRpc.mockResolvedValue(CLOSED);
    const { result } = renderHook(() => useClosePreview("s1", true), { wrapper });
    await comeBackToFront();
    expect(result.current.isLoading).toBe(false);
    expect(previewCalls()).toBe(0);
  });

  it("after this tablet closes the shift, the still-mounted screen stops asking", async () => {
    mockRpc.mockResolvedValue({ data: PREVIEW, error: null });
    const { result } = renderHook(() => useClosePreview("s1"), { wrapper });
    await waitFor(() => expect(result.current.data).toMatchObject({ ok: true }));
    act(() => result.current.markClosed());
    await waitFor(() => expect(result.current.data).toMatchObject({ ok: false, refusal: "not_open" }));
    await comeBackToFront();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(previewCalls()).toBe(1);
  });
});
