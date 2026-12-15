jest.mock("../supabase", () => ({ supabase: { auth: {} } }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

import { bridgeErrorMessage, callBridge, type FetchLike } from "./bridge-client";

function response(status: number, body: unknown): Response {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

const BASE = "https://web.test";

describe("callBridge", () => {
  it("posts the payload with the user's token and returns the data", async () => {
    const fetchMock = jest.fn<ReturnType<FetchLike>, Parameters<FetchLike>>(async () =>
      response(200, { success: true, data: { rows: [] } }),
    );
    const result = await callBridge("collections", { preset: "today" }, {
      fetch: fetchMock,
      getToken: async () => "tok",
      baseUrl: BASE,
    });
    expect(result).toEqual({ ok: true, data: { rows: [] } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://web.test/api/superadmin/collections");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ preset: "today" });
  });

  it("retries once with a fresh token after a 401", async () => {
    const fetchMock = jest
      .fn<ReturnType<FetchLike>, Parameters<FetchLike>>()
      .mockResolvedValueOnce(response(401, { success: false, error: "Missing bearer token" }))
      .mockResolvedValueOnce(response(200, { success: true, data: 1 }));
    const result = await callBridge("payments", { tenantId: "t" }, {
      fetch: fetchMock,
      getToken: async () => "old",
      refreshToken: async () => "new",
      baseUrl: BASE,
    });
    expect(result).toEqual({ ok: true, data: 1 });
    expect((fetchMock.mock.calls[1][1].headers as Record<string, string>).Authorization).toBe("Bearer new");
  });

  it("says the session ended when there is no token", async () => {
    const fetchMock = jest.fn();
    const result = await callBridge("payments", {}, { fetch: fetchMock, getToken: async () => null, baseUrl: BASE });
    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes on the server's reason for a refusal", async () => {
    const result = await callBridge("mark-paid", {}, {
      fetch: async () => response(400, { success: false, error: "Enter the amount received." }),
      getToken: async () => "tok",
      baseUrl: BASE,
    });
    expect(result).toEqual({ ok: false, error: "Enter the amount received.", status: 400 });
  });

  it("settles when the network never answers", async () => {
    const result = await callBridge("collections", {}, {
      fetch: () => new Promise<Response>(() => {}),
      getToken: async () => "tok",
      baseUrl: BASE,
      timeoutMs: 20,
    });
    expect(result).toMatchObject({ ok: false, status: null });
  });
});

describe("bridgeErrorMessage", () => {
  it("never shows a server's internal message on a 500", () => {
    expect(bridgeErrorMessage(500, { error: 'relation "x" does not exist' })).not.toMatch(/relation/);
  });

  it("asks for a newer web app when the action is unknown there", () => {
    expect(bridgeErrorMessage(404, { error: "Unknown action: collections" })).toMatch(/newer version/);
  });
});
