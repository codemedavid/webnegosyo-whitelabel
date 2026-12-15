jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));

import {
  looksLikeEmail,
  requestPasswordReset,
  PASSWORD_RESET_FALLBACK_ERROR,
} from "./password-reset";

const BASE = "https://staging.webnegosyo.test";
const reply = (status: number, body: unknown) => async () => ({ status, json: async () => body });

describe("looksLikeEmail", () => {
  it("accepts a normal address and rejects obvious typos", () => {
    expect(looksLikeEmail(" owner+cafe@webnegosyo.test ")).toBe(true);
    expect(looksLikeEmail("owner@cafe")).toBe(false);
    expect(looksLikeEmail("owner cafe@x.com")).toBe(false);
    expect(looksLikeEmail("")).toBe(false);
  });
});

describe("requestPasswordReset", () => {
  it("posts the trimmed email to the web app and returns the server's neutral message", async () => {
    const fetchImpl = jest.fn(reply(200, { message: "If that email belongs to an account, a reset link is on its way." }));
    const result = await requestPasswordReset("  owner+cafe@webnegosyo.test ", { fetchImpl, baseUrl: BASE });
    expect(result).toEqual({ ok: true, message: "If that email belongs to an account, a reset link is on its way." });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/admin-auth/password-reset`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ email: "owner+cafe@webnegosyo.test" });
  });

  it("never calls the server for an invalid email", async () => {
    const fetchImpl = jest.fn();
    expect(await requestPasswordReset("nope", { fetchImpl, baseUrl: BASE })).toEqual({ ok: false, error: "Enter a valid email address." });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("shows the server's own error, like the rate limit", async () => {
    const result = await requestPasswordReset("a@b.co", {
      fetchImpl: reply(429, { error: "Too many reset requests. Please wait 15 minute(s) and try again." }),
      baseUrl: BASE,
    });
    expect(result).toEqual({ ok: false, error: "Too many reset requests. Please wait 15 minute(s) and try again." });
  });

  it("falls back to a plain message on a network failure, a bad body or a hang", async () => {
    const thrown = await requestPasswordReset("a@b.co", { fetchImpl: async () => { throw new Error("offline"); }, baseUrl: BASE });
    const garbled = await requestPasswordReset("a@b.co", { fetchImpl: async () => ({ status: 502, json: async () => { throw new Error("html"); } }), baseUrl: BASE });
    const hung = await requestPasswordReset("a@b.co", {
      fetchImpl: (_url, init) => new Promise((_, rejectFn) => init.signal?.addEventListener("abort", () => rejectFn(new Error("aborted")))),
      baseUrl: BASE,
      timeoutMs: 20,
    });
    for (const r of [thrown, garbled, hung]) expect(r).toEqual({ ok: false, error: PASSWORD_RESET_FALLBACK_ERROR });
  });
});
