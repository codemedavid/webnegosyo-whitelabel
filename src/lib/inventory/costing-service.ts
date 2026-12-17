/**
 * Costing read path — the bridge between persisted inventory rows and the pure
 * costing core.
 *
 * A tenant's units, ingredients, recipes, and recipe components are loaded once
 * per call and projected into an in-memory `CostingGraph`. Everything after the
 * fetch is pure, so the interesting behavior is testable without a database.
 *
 * The row fetch is injectable (see `CostingFetchDeps`). Production callers
 * omit the argument and get the Supabase-backed default.
 *
 * Reads are `cache()`-wrapped per request: a page that costs several items
 * loads the tenant's inventory once rather than once per item.
 */

import { cache } from 'react'
import { INVENTORY_ITEM_COLUMNS } from '@/lib/inventory/cost-columns'
import { readItemCosts, type CostReaderClient } from '@/lib/inventory/item-costs'
import { selectAllPages, type PageResponse } from '@/lib/storefront/paged-select'
import { createClient } from '@/lib/supabase/server'
import { PERMISSION_REFUSALS, requireGrant } from '@/lib/inventory/permission-gate'
import { buildCostingGraph } from '@/lib/inventory/graph-builder'
import {
  computeDishCostBreakdowns,
  computeMenuItemCostBreakdown,
  type MenuItemCostBreakdown,
} from '@/lib/inventory/cost-breakdown'
import type { CostingGraph } from '@/lib/inventory/costing'
import type {
  InventoryItem,
  InventoryUnitRow,
  Recipe,
  RecipeComponent,
} from '@/types/database'

export interface CostingRowSets {
  units: InventoryUnitRow[]
  items: InventoryItem[]
  recipes: Recipe[]
  components: RecipeComponent[]
}

export interface CostingFetchDeps {
  fetchCostingRows: (tenantId: string) => Promise<CostingRowSets>
}

export type TenantQuery = {
  eq: (column: string, value: string) => TenantQuery
  order: (column: string, options: { ascending: boolean }) => TenantQuery
  range: (from: number, to: number) => PromiseLike<PageResponse<{ id: string }>>
}

export interface TableReader {
  from: (table: string) => { select: (columns: string, options?: { count: 'exact' }) => TenantQuery }
}

/**
 * Every row of one inventory table for a tenant, past PostgREST's 1000-row cap.
 * The biggest store held 481 recipe lines on 2026-11-26; an unpaged read would
 * start pricing dishes from a silently truncated recipe set past 1000. A failed
 * page, or a table past the paging bound, throws: a partial graph prices a
 * dish below its real cost, which is worse than no figure.
 */
export async function readTenantTable<T>(
  client: TableReader,
  table: string,
  columns: string,
  tenantId: string,
): Promise<T[]> {
  const result = await selectAllPages<{ id: string }>(
    ({ from, to, withCount }) =>
      client
        .from(table)
        .select(columns, withCount ? { count: 'exact' } : undefined)
        .eq('tenant_id', tenantId)
        .order('id', { ascending: true })
        .range(from, to),
    { label: table },
  )
  if (result.error) throw result.error
  if (result.isTruncated) throw new Error(`Too many ${table} rows to read for this store`)
  return result.data as unknown as T[]
}

interface RawCostingRows extends Omit<CostingRowSets, 'items'> {
  items: Omit<InventoryItem, 'unit_cost'>[]
  /** Ingredient prices; `null` = the caller does not hold `costs` (42501). */
  itemCosts: Map<string, number> | null
}

/**
 * Load every costing-relevant row for a tenant in one round of parallel reads.
 * Errors are thrown, never coerced into empty sets — an empty graph would show
 * a confident ₱0 cost for every item, which is worse than a visible failure.
 */
const fetchRawCostingRows = cache(async (tenantId: string): Promise<RawCostingRows> => {
  const supabase = (await createClient()) as unknown as TableReader & CostReaderClient

  const [units, items, recipes, components, itemCosts] = await Promise.all([
    readTenantTable<InventoryUnitRow>(supabase, 'inventory_units', '*', tenantId),
    readTenantTable<Omit<InventoryItem, 'unit_cost'>>(supabase, 'inventory_items', INVENTORY_ITEM_COLUMNS, tenantId),
    readTenantTable<Recipe>(supabase, 'recipes', '*', tenantId),
    readTenantTable<RecipeComponent>(supabase, 'recipe_components', '*', tenantId),
    // Through the `costs`-gated reader: null for an account without the key.
    readItemCosts(supabase, tenantId),
  ])

  return { units, items, recipes, components, itemCosts }
})

const fetchCostingRowsFromSupabase = async (tenantId: string): Promise<CostingRowSets> => {
  const { itemCosts, items, ...rest } = await fetchRawCostingRows(tenantId)
  // The graph prices every dish, so it needs the ingredient costs (0 for an
  // account without the key, which sees no costs — as `withItemCosts` does).
  return { ...rest, items: items.map((item) => ({ ...item, unit_cost: itemCosts?.get(item.id) ?? 0 })) }
}

/**
 * Every dish's recipe costs at once, for the menu lists (web menu management,
 * the app's Products list). `null` when the caller does not hold `costs`:
 * fails CLOSED, because the 0-cost graph an account without the key gets would
 * show every dish at a 100% margin. Callers check `costs` first anyway.
 */
export async function getTenantDishCostBreakdowns(
  tenantId: string,
): Promise<Map<string, MenuItemCostBreakdown> | null> {
  const rows = await fetchRawCostingRows(tenantId)
  if (rows.itemCosts === null) return null
  const items = rows.items.map((item) => ({ ...item, unit_cost: rows.itemCosts?.get(item.id) ?? 0 }))
  const graph = buildCostingGraph(rows.units, items, rows.recipes, rows.components)
  return computeDishCostBreakdowns(rows.recipes, graph)
}

const defaultDeps: CostingFetchDeps = { fetchCostingRows: fetchCostingRowsFromSupabase }

/** In-memory costing graph for a tenant. */
export async function getCostingGraph(
  tenantId: string,
  deps: CostingFetchDeps = defaultDeps,
): Promise<CostingGraph> {
  const rows = await deps.fetchCostingRows(tenantId)
  return buildCostingGraph(rows.units, rows.items, rows.recipes, rows.components)
}

/**
 * Recipe-derived cost of one menu item's targets: its base configuration, each
 * variation option, each addon, and each unified modifier option. A recipe that
 * cannot be costed lands in `errors` without taking the other targets down.
 *
 * Dish cost is `costs`, not `menu` (Phase 0d): a cook writing a recipe has no
 * claim on the store's margins.
 */
export async function getMenuItemCost(
  tenantId: string,
  menuItemId: string,
  deps: CostingFetchDeps = defaultDeps,
): Promise<MenuItemCostBreakdown> {
  await requireGrant(tenantId, 'costs', 'view', PERMISSION_REFUSALS.dishCost)
  const rows = await deps.fetchCostingRows(tenantId)
  const graph = buildCostingGraph(rows.units, rows.items, rows.recipes, rows.components)
  return computeMenuItemCostBreakdown(menuItemId, rows.recipes, graph)
}
