/**
 * The Products list's profit badge: the web's figures (GET /api/menu/dish-profits,
 * smallest size, recipe else typed cost), falling back to the typed cost the
 * list showed before. Never throws; ₱0 cost is "unknown", never 100%.
 */

import { fetchDishProfits, parseDishProfits, profitBadgeFor, profitTone, DISH_PROFITS_ROUTE } from "./dish-profits";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { expoConfig: { extra: { webAppUrl: "https://shop.test" } } },
}));

const mockToken = jest.fn();
jest.mock("./authorized-post", () => ({
  getAccessTokenBounded: (...args: unknown[]) => mockToken(...args),
}));

const ROW = { price: 110, cost: 5, profit: 105, marginPercent: 95.45, isFrom: true, source: "recipe" };

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  mockToken.mockReset();
  mockToken.mockResolvedValue("token-1");
});

describe("parseDishProfits", () => {
  it("reads the route's profits by dish id", () => {
    const profits = parseDishProfits({ success: true, data: { profits: { latte: ROW } } });
    expect(profits?.get("latte")).toEqual(ROW);
  });

  it("drops rows that are malformed or carry no real cost", () => {
    const profits = parseDishProfits({
      success: true,
      data: { profits: { a: { ...ROW, cost: 0 }, b: { ...ROW, profit: "lots" }, c: null, d: ROW } },
    });
    expect([...(profits?.keys() ?? [])]).toEqual(["d"]);
  });

  it("is null for anything but a successful answer", () => {
    expect(parseDishProfits(null)).toBeNull();
    expect(parseDishProfits({ success: false, error: "no" })).toBeNull();
    expect(parseDishProfits({ success: true, data: {} })).toBeNull();
  });
});

describe("fetchDishProfits", () => {
  it("asks the web route for this store with the session token", async () => {
    const fetchImpl = jest.fn(async () => ok({ success: true, data: { profits: { latte: ROW } } }));

    const profits = await fetchDishProfits("store-1", { fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(profits?.get("latte")?.profit).toBe(105);
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://shop.test${DISH_PROFITS_ROUTE}?tenantId=store-1`,
      expect.objectContaining({ headers: { Authorization: "Bearer token-1" } }),
    );
  });

  it("is null — never throws — when refused, offline, signed out or on an old web build", async () => {
    const refused = jest.fn(async () => ({ ok: false, status: 403 }) as Response);
    const offline = jest.fn(async () => {
      throw new Error("Network request failed");
    });
    expect(await fetchDishProfits("store-1", { fetchImpl: refused as unknown as typeof fetch })).toBeNull();
    expect(await fetchDishProfits("store-1", { fetchImpl: offline as unknown as typeof fetch })).toBeNull();
    expect(await fetchDishProfits(null)).toBeNull();
    mockToken.mockResolvedValue(null);
    expect(await fetchDishProfits("store-1", { fetchImpl: refused as unknown as typeof fetch })).toBeNull();
  });
});

describe("profitBadgeFor", () => {
  it("shows the server's figure, with 'from' for the smallest size", () => {
    expect(profitBadgeFor(110, ROW as never, null)).toEqual({ text: "from ₱105.00 profit · 95%", tone: "good" });
  });

  it("prefers the server's figure over the typed cost", () => {
    expect(profitBadgeFor(110, { ...ROW, isFrom: false } as never, 90)?.text).toBe("₱105.00 profit · 95%");
  });

  it("falls back to the typed cost when the server has no figure", () => {
    expect(profitBadgeFor(100, undefined, 60)).toEqual({ text: "₱40.00 profit · 40%", tone: "ok" });
  });

  it("shows nothing for no cost, a ₱0 cost or a ₱0 price", () => {
    expect(profitBadgeFor(100, undefined, null)).toBeNull();
    expect(profitBadgeFor(100, undefined, 0)).toBeNull();
    expect(profitBadgeFor(0, undefined, 20)).toBeNull();
  });

  it("uses the web's tones", () => {
    expect([profitTone(60), profitTone(30), profitTone(29)]).toEqual(["good", "ok", "low"]);
  });
});
