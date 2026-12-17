/**
 * Reading recipe coverage for the inventory page.
 *
 * Runs for an admin looking at their own inventory, so it goes through the
 * RLS-enforcing server client like every other admin read — not the
 * service-role client the order-driven write path needs.
 *
 * The rules live in `recipe-coverage.ts`; this only fetches what they need.
 */

import { createClient } from '@/lib/supabase/server'
import { readAllRows, type PageResponse } from '@/platform/db/read-all-rows'
import { buildRecipeCoverage, type RecipeCoverageRow } from '@/lib/inventory/recipe-coverage'
import type { MenuItem, Recipe, RecipeComponent } from '@/types/database'

export interface RecipeCoverageResult {
  coverageRows: RecipeCoverageRow[]
  /** Every component, so "which ingredients are unused?" can be answered too. */
  recipeComponents: RecipeComponent[]
  /**
   * The raw rows behind the coverage, returned so the Overview can answer "why
   * is this dish hidden?" without a second pass over the same three tables.
   */
  menuItems: MenuItem[]
  recipes: Recipe[]
  /**
   * The read failed. Reported rather than swallowed: an empty list means "this
   * tenant has no dishes", and letting a failure borrow that meaning is how a
   * bug gets rendered to a merchant as a confident, wrong fact about their menu.
   */
  loadFailed: boolean
}

/** Rows per table read before the store counts as too large to read in one request. */
const MAX_COVERAGE_ROWS = 20_000

const NOTHING: RecipeCoverageResult = {
  coverageRows: [],
  recipeComponents: [],
  menuItems: [],
  recipes: [],
  loadFailed: true,
}

/**
 * Coverage for every dish on one tenant's menu.
 *
 * Returns empty rather than throwing: this renders inside the inventory page,
 * and a failed coverage read must not take ingredients and units down with it.
 */
export async function getRecipeCoverage(tenantId: string): Promise<RecipeCoverageResult> {
  try {
    const supabase = await createClient()

    // Paged past PostgREST's 1000-row cap: a store that sets recipes per size
    // has several component rows per dish, and a cut-off read would quietly
    // report finished dishes as "No recipe yet". Ordered by id so pages never
    // overlap; a store past the ceiling is a failed read, never a partial one.
    const page = <Row,>(
      read: (from: number, to: number) => PromiseLike<PageResponse<Row>>,
    ) => readAllRows<Row>(read, { maxRows: MAX_COVERAGE_ROWS })
    const [menuItemsResult, recipesResult, componentsResult] = await Promise.all([
      page<MenuItem>((from, to) =>
        supabase
          .from('menu_items')
          // The option JSON lets coverage spot portion picks that deduct nothing.
          .select('id, name, is_available, auto_disabled_at, modifier_groups, variation_types, variations, addons')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(from, to) as unknown as PromiseLike<PageResponse<MenuItem>>,
      ),
      page<Recipe>((from, to) =>
        supabase
          .from('recipes')
          .select('id, target_type, menu_item_id, variation_option_id, addon_id, modifier_option_id')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(from, to) as unknown as PromiseLike<PageResponse<Recipe>>,
      ),
      page<RecipeComponent>((from, to) =>
        supabase
          .from('recipe_components')
          .select('recipe_id, inventory_item_id')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(from, to) as unknown as PromiseLike<PageResponse<RecipeComponent>>,
      ),
    ])

    for (const result of [menuItemsResult, recipesResult, componentsResult]) {
      if (!result.ok) {
        console.error(
          '[inventory] Recipe coverage read failed',
          tenantId,
          result.reason === 'error' ? result.error : `more than ${MAX_COVERAGE_ROWS} rows`,
        )
        return NOTHING
      }
    }
    const menuItems = menuItemsResult.ok ? menuItemsResult.rows : []
    const recipes = recipesResult.ok ? recipesResult.rows : []
    const components = componentsResult.ok ? componentsResult.rows : []

    return {
      coverageRows: buildRecipeCoverage(menuItems, recipes, components),
      recipeComponents: components,
      menuItems,
      recipes,
      loadFailed: false,
    }
  } catch (error) {
    console.error('[inventory] Failed to read recipe coverage', tenantId, error)
    return NOTHING
  }
}
