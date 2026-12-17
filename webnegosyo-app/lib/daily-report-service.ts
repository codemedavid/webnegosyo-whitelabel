/**
 * Reading one business day of the ledger for the merchant app.
 *
 * Inventory lives in the PLATFORM Supabase for every tenant regardless of where
 * their orders live — the same reasoning as lib/inventory-service.ts — so this
 * is a plain Supabase read carrying the merchant's own session, not a Convex
 * query and not a service role.
 *
 * All arithmetic and wording come from lib/daily-report/, which is a
 * parity-guarded copy of the web core. That is the point: a report that graded
 * a day differently on the phone than on the web would leave a merchant with
 * two verdicts about one day and no way to choose.
 *
 * Returns `null` rather than an empty report on ANY failure. An empty report
 * reads as "nothing moved today", which on a phone with a poor connection is
 * the most misleading thing this screen could say.
 */

import { supabase } from "./supabase";
import { loadItemCosts, type RpcClient } from "./inventory-costs";
import {
  buildDailyInventoryReport,
  type DailyInventoryReport,
  type DailyReportIngredient,
  type DailyReportMovement,
} from "./daily-report/daily-report";
import { MIDNIGHT_SCHEDULE, tradingDayWindow, type CutoffSchedule } from "./business-day/trading-day";
import type { CountSessionProgress } from "./daily-report/count-session";
import { judgeDaysCounts, type DayCountRow } from "./daily-report/day-counts";

/** Counts one day can have: one per shelf, plus recounts. Bounds the read. */
const MAX_DAY_COUNTS = 200;
import type { StockMovementReason } from "./daily-report/movement-reason";

const MOVEMENT_COLUMNS =
  "inventory_item_id, reason, quantity_delta, balance_after, created_at, inventory_count_id, outlet_id";
const ITEM_COLUMNS = "id, name, stock_unit_id";

export interface DailyReportForDay extends DailyInventoryReport {
  /** The business day this covers, `YYYY-MM-DD`. */
  dayKey: string;
  /**
   * How far the day's stock count got, or `null` when nobody opened one.
   *
   * `null` means "no count session", NOT "an abandoned count" — every day
   * before sessions existed looks like this, as does every tenant who counts
   * without opening one.
   */
  countSession: CountSessionProgress | null;
}

/** PostgREST caps a response at 1000 rows; a busy day has more movements. */
const MOVEMENT_PAGE_SIZE = 1000;
/** Bounds memory: a day this large is refused (the report then reads unavailable), never shown short. */
const MAX_MOVEMENT_ROWS = 100_000;

type MovementPage = (
  from: number,
  to: number,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/** Every movement of the day, or an error: a truncated ledger must never reconcile as a whole day. */
async function readAllMovementPages(
  page: MovementPage,
): Promise<{ data: unknown[]; error: { message: string } | null }> {
  const rows: unknown[] = [];
  for (let from = 0; from < MAX_MOVEMENT_ROWS; from += MOVEMENT_PAGE_SIZE) {
    const result = await page(from, from + MOVEMENT_PAGE_SIZE - 1);
    if (result.error) return { data: [], error: result.error };
    const batch = (result.data ?? []) as unknown[];
    rows.push(...batch);
    if (batch.length < MOVEMENT_PAGE_SIZE) return { data: rows, error: null };
  }
  return { data: [], error: { message: "Too many stock movements in one day to reconcile." } };
}

interface MovementRow {
  inventory_item_id: string;
  reason: StockMovementReason;
  quantity_delta: number;
  balance_after: number;
  created_at: string;
  inventory_count_id: string | null;
  outlet_id: string | null;
}

interface ItemRow {
  id: string;
  name: string;
  unit_cost: number | null;
  stock_unit_id: string;
}

interface UnitRow {
  id: string;
  abbreviation: string;
}

/** Injected in tests so no connection is opened. */
type Db = Pick<typeof supabase, "from">;

/**
 * The day's report, or `null` when it could not be built.
 *
 * The window is the store's BUSINESS day (`schedule`; empty = Manila midnight
 * to midnight), half-open (`>= start`, `< end`) so consecutive days tile the
 * timeline and no movement is counted twice — the same boundary the web report
 * uses. `inventory_counts.business_day` is stamped by the server on the same
 * business day, so the counts read below describe the same day as the ledger.
 */
export async function loadDailyReport(
  tenantId: string,
  dayKey: string,
  db: Db = supabase,
  outletId?: string | null,
  schedule: CutoffSchedule = MIDNIGHT_SCHEDULE,
): Promise<DailyReportForDay | null> {
  // The auth store starts empty — a cold mount must not query for every tenant.
  if (!tenantId) return null;

  try {
    const { startIso, endIso } = tradingDayWindow(dayKey, schedule);

    /**
     * Narrowed to one branch, or left whole.
     *
     * An absent branch is the OWNER's report and must acquire no filter by
     * accident: an owner silently narrowed to one branch would see a fraction
     * of their own stock with nothing on screen to say so.
     *
     * Written out rather than routed through a generic helper — a generic over
     * the builder sends `tsc` into "type instantiation is excessively deep" on
     * these query types.
     */
    const movementQuery = db
      .from("stock_movements")
      .select(MOVEMENT_COLUMNS)
      .eq("tenant_id", tenantId)
      .gte("created_at", startIso)
      .lt("created_at", endIso);

    const countQuery = db
      .from("inventory_counts")
      .select("id, outlet_id, expected_item_count, closed_at")
      .eq("tenant_id", tenantId)
      .eq("business_day", dayKey);

    const [movementResult, itemResult, unitResult, countResult, itemCosts] = await Promise.all([
      readAllMovementPages((from, to) =>
        (outletId ? movementQuery.eq("outlet_id", outletId) : movementQuery)
          // `id` breaks created_at ties so consecutive pages never overlap.
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ),
      db.from("inventory_items").select(ITEM_COLUMNS).eq("tenant_id", tenantId),
      db.from("inventory_units").select("id, abbreviation").eq("tenant_id", tenantId),
      // Every count the day had, latest first: a store-wide report spans
      // several branches and each opens its own. `judgeDaysCounts` keeps the
      // latest per shelf — a shelf recounted in the evening describes how the
      // day ended.
      // Scoped to the same branch as the ledger. Otherwise a branch manager's
      // coverage would be measured against a count opened for a different
      // shelf — or against the store pool's, whose denominator counts
      // ingredients their branch never stocks.
      (outletId ? countQuery.eq("outlet_id", outletId) : countQuery)
        .order("started_at", { ascending: false })
        .limit(MAX_DAY_COUNTS),
      // The prices come from the `costs`-gated reader (the column is not
      // selectable). The report is a money report: an account without the key
      // gets an empty map and the report counts everything as uncosted.
      loadItemCosts(tenantId, undefined, db as unknown as RpcClient),
    ]);

    if (movementResult.error) throw movementResult.error;
    if (itemResult.error) throw itemResult.error;

    // A unit catalog that cannot be read costs the suffix, not the day —
    // matching loadInventoryStock.
    const units = (unitResult.error ? [] : unitResult.data ?? []) as unknown as UnitRow[];
    const abbreviationById = new Map(units.map((unit) => [unit.id, unit.abbreviation]));

    const ingredients: DailyReportIngredient[] = (
      (itemResult.data ?? []) as unknown as ItemRow[]
    ).map((row) => ({
      id: row.id,
      name: row.name,
      // A null cost is "never priced", which the report counts and reports
      // rather than quietly treating as free.
      unitCost: itemCosts.get(row.id) ?? 0,
      stockUnitAbbreviation: abbreviationById.get(row.stock_unit_id) ?? "",
    }));

    const movements: DailyReportMovement[] = (
      (movementResult.data ?? []) as unknown as MovementRow[]
    ).map((row) => ({
      inventoryItemId: row.inventory_item_id,
      reason: row.reason,
      quantityDelta: row.quantity_delta,
      balanceAfter: row.balance_after,
      createdAt: row.created_at,
      // `balance_after` is a per-branch running total, so the reconciliation
      // needs to know which shelf each row belongs to.
      outletId: row.outlet_id,
    }));

    return {
      dayKey,
      countSession: countResult.error
        ? null
        : judgeDaysCounts(
            (countResult.data ?? []) as unknown as DayCountRow[],
            (movementResult.data ?? []) as unknown as MovementRow[],
          ),
      ...buildDailyInventoryReport({ movements, ingredients }),
    };
  } catch (error) {
    console.warn("[inventory] daily report unavailable", { tenantId, dayKey, error });
    return null;
  }
}

interface RecipeRow {
  id: string;
  target_type: string;
  menu_item_id: string | null;
}

/**
 * How many dishes actually take stock off the shelf when they sell.
 *
 * The verdict refuses to grade a day when this is zero, and that refusal is
 * the feature: a tenant with no recipes gets zero usage and zero shrinkage,
 * which reads as a flawless day forever.
 *
 * `undefined` means "could not tell" and withholds the verdict; `0` is the
 * finding "no dish has a recipe", which the verdict says out loud. Collapsing
 * the two would let a dropped connection state something untrue about the
 * merchant's setup.
 *
 * A dish counts only if its recipe lists at least one ingredient — the same
 * rule as `hasRecipe: ingredientCount > 0` in the web's recipe-coverage.ts. An
 * empty recipe deducts nothing, so it is a recipe nobody finished.
 */
export async function countDishesWithRecipe(
  tenantId: string,
  db: Db = supabase,
): Promise<number | undefined> {
  if (!tenantId) return undefined;

  try {
    const [recipeResult, componentResult] = await Promise.all([
      db.from("recipes").select("id, target_type, menu_item_id").eq("tenant_id", tenantId),
      db.from("recipe_components").select("recipe_id").eq("tenant_id", tenantId),
    ]);

    if (recipeResult.error) throw recipeResult.error;
    if (componentResult.error) throw componentResult.error;

    const recipesWithIngredients = new Set(
      ((componentResult.data ?? []) as unknown as { recipe_id: string }[]).map(
        (row) => row.recipe_id,
      ),
    );

    const dishes = new Set(
      ((recipeResult.data ?? []) as unknown as RecipeRow[])
        .filter(
          (row) =>
            row.target_type === "menu_item" &&
            row.menu_item_id !== null &&
            recipesWithIngredients.has(row.id),
        )
        // A dish can hold more than one recipe row; the question is whether it
        // is covered at all, so it is counted once.
        .map((row) => row.menu_item_id as string),
    );

    return dishes.size;
  } catch (error) {
    console.warn("[inventory] recipe coverage unavailable", { tenantId, error });
    return undefined;
  }
}
