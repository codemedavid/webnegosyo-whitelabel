/**
 * Reading which dishes are linked to inventory, for the admin menu list.
 *
 * Runs for an admin looking at their own menu, so it goes through the
 * RLS-enforcing server client like every other admin read. One query — the
 * components with their recipe joined — because the menu page already loads
 * everything else it shows and must not pay a coverage-sized read for a badge.
 *
 * The rule lives in `recipe-link.ts`; this only fetches what it needs.
 */

import { createClient } from '@/lib/supabase/server'
import { readAllRows, type PageResponse } from '@/platform/db/read-all-rows'
import {
  collectLinkedMenuItemIds,
  dishesNeedingChoiceCheck,
  type RecipeLinkDish,
  type RecipeLinkRow,
} from '@/lib/inventory/recipe-link'

export interface RecipeLinkResult {
  /**
   * Ids of dishes whose sales deduct stock, or `null` when the read failed.
   * The distinction matters: an empty list accuses every dish of being
   * unlinked, and a failure must never borrow that meaning.
   */
  linkedMenuItemIds: string[] | null
}

/** Rows read before the store counts as too large to badge in one request. */
const MAX_LINK_ROWS = 20_000
/** Dish ids per `in.(…)` filter. */
const IDS_PER_REQUEST = 100

/** Which of this tenant's dishes have a working recipe. Never throws. */
export async function getLinkedMenuItemIds(tenantId: string): Promise<RecipeLinkResult> {
  try {
    const supabase = await createClient()
    // Paged past PostgREST's 1000-row cap: per-size recipes multiply the
    // component rows, and a cut-off read would badge finished dishes as
    // "Not linked". Ordered by id so pages never overlap.
    const read = await readAllRows<RecipeLinkRow>(
      (from, to) =>
        supabase
          .from('recipe_components')
          .select('recipes!inner(menu_item_id, target_type, modifier_option_id, addon_id, variation_option_id)')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(from, to) as unknown as PromiseLike<PageResponse<RecipeLinkRow>>,
      { maxRows: MAX_LINK_ROWS },
    )

    if (!read.ok) {
      console.error(
        '[inventory] Recipe link read failed',
        tenantId,
        read.reason === 'error' ? read.error : `more than ${MAX_LINK_ROWS} rows`,
      )
      return { linkedMenuItemIds: null }
    }

    const rows = read.rows
    // Dishes set up per choice (a recipe on each size, none on the base) are
    // decided by whether that choice's group is required, which lives in the
    // dish's option JSON. Usually none, so usually no second read; asked in
    // batches because hundreds of ids in one URL outgrow the gateway's limit.
    const candidates = dishesNeedingChoiceCheck(rows)
    const choiceDishes: RecipeLinkDish[] = []
    for (let start = 0; start < candidates.length; start += IDS_PER_REQUEST) {
      const dishes = await supabase
        .from('menu_items')
        .select('id, modifier_groups, variation_types, variations, addons')
        .eq('tenant_id', tenantId)
        .in('id', candidates.slice(start, start + IDS_PER_REQUEST))
      if (dishes.error) {
        console.error('[inventory] Recipe link dish read failed', tenantId, dishes.error)
        return { linkedMenuItemIds: null }
      }
      choiceDishes.push(...((dishes.data ?? []) as unknown as RecipeLinkDish[]))
    }

    return { linkedMenuItemIds: collectLinkedMenuItemIds(rows, choiceDishes) }
  } catch (error) {
    console.error('[inventory] Failed to read recipe links', tenantId, error)
    return { linkedMenuItemIds: null }
  }
}
