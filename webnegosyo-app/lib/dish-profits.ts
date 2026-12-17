import { getAccessTokenBounded } from "./authorized-post";
import { formatPeso } from "./format";
import { getWebAppUrl } from "./web-app-url";

/**
 * What each dish earns, for the Products list — read from the web's
 * `GET /api/menu/dish-profits`, which prices every dish from its inventory
 * recipe (else its typed cost) at its SMALLEST size, exactly as web menu
 * management shows it (`src/lib/inventory/dish-list-profit.ts`). The app keeps
 * no recipe costing of its own.
 *
 * NEVER THROWS: every failure (offline, an old web build without the route,
 * no `costs`) is `null`, and the list falls back to the typed cost it showed
 * before, so the screen works exactly as it did.
 */

export interface DishProfit {
  price: number;
  cost: number;
  profit: number;
  marginPercent: number;
  /** The smallest size of a dish with sizes: "from". */
  isFrom: boolean;
  source: "recipe" | "typed";
}

export const DISH_PROFITS_ROUTE = "/api/menu/dish-profits";

const TOKEN_TIMEOUT_MS = 2_000;
export const DISH_PROFITS_TIMEOUT_MS = 10_000;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The route's body → profits by dish id; null when it isn't the expected shape. */
export function parseDishProfits(body: unknown): Map<string, DishProfit> | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as { success?: unknown; data?: { profits?: unknown } }).data;
  if ((body as { success?: unknown }).success !== true || !data || typeof data.profits !== "object" || !data.profits) {
    return null;
  }
  const profits = new Map<string, DishProfit>();
  for (const [id, raw] of Object.entries(data.profits as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    if (!isNumber(row.price) || !isNumber(row.cost) || !isNumber(row.profit) || !isNumber(row.marginPercent)) continue;
    // A cost of ₱0 or less is "not known", never a 100% margin.
    if (row.cost <= 0 || row.price <= 0) continue;
    profits.set(id, {
      price: row.price,
      cost: row.cost,
      profit: row.profit,
      marginPercent: row.marginPercent,
      isFrom: row.isFrom === true,
      source: row.source === "recipe" ? "recipe" : "typed",
    });
  }
  return profits;
}

export async function fetchDishProfits(
  tenantId: string | null | undefined,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<Map<string, DishProfit> | null> {
  if (!tenantId) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Aborted AND raced: React Native has not always turned an abort into a rejection.
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("timeout"));
    }, options.timeoutMs ?? DISH_PROFITS_TIMEOUT_MS);
  });
  try {
    const token = await Promise.race([getAccessTokenBounded(TOKEN_TIMEOUT_MS), expiry]);
    if (!token) return null;
    const params = new URLSearchParams({ tenantId });
    const response = await Promise.race([
      fetchImpl(`${getWebAppUrl()}${DISH_PROFITS_ROUTE}?${params.toString()}`, {
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}` },
      }),
      expiry,
    ]);
    if (!response.ok) return null;
    return parseDishProfits(await Promise.race([response.json(), expiry]));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export type ProfitTone = "good" | "ok" | "low";

export interface ProfitBadge {
  text: string;
  tone: ProfitTone;
}

/** Same thresholds as the web editor and menu list (dish-list-profit.ts). */
export function profitTone(marginPercent: number): ProfitTone {
  if (marginPercent >= 60) return "good";
  if (marginPercent >= 30) return "ok";
  return "low";
}

/**
 * The row's badge: the server's figure when there is one, else the typed cost
 * the list used before (a Convex store's typed costs live in Convex, which the
 * route does not read). Null = no cost known.
 */
export function profitBadgeFor(
  price: number,
  serverProfit: DishProfit | undefined,
  typedCost: number | null,
): ProfitBadge | null {
  if (serverProfit) {
    const percent = Math.round(serverProfit.marginPercent);
    return {
      text: `${serverProfit.isFrom ? "from " : ""}${formatPeso(serverProfit.profit)} profit · ${percent}%`,
      tone: profitTone(serverProfit.marginPercent),
    };
  }
  // Same arithmetic as `calculateMargin` (products.ts), which this module does
  // not import: products.ts pulls in the Supabase client.
  if (typedCost === null || !(typedCost > 0) || !(price > 0)) return null;
  const profit = price - typedCost;
  const marginPercent = (profit / price) * 100;
  return {
    text: `${formatPeso(profit)} profit · ${Math.round(marginPercent)}%`,
    tone: profitTone(marginPercent),
  };
}
