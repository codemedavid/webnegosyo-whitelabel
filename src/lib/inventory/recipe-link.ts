/**
 * Which dishes are actually linked to inventory — the cheap, id-set answer.
 *
 * `recipe-coverage.ts` builds the full per-dish picture for the inventory
 * screen. The menu list needs far less: just the ids whose sales will deduct
 * stock, so it can badge the ones that silently won't. One query feeds this
 * (recipe components joined to their recipe), and the rule matches coverage:
 * a dish is linked when its base recipe lists an ingredient, OR a choice in a
 * required group (Size) carries a recipe that does — every sale picks one
 * (`dishRecipeCoverage`). An empty recipe row is a shell that deducts nothing,
 * and an optional add-on's recipe never links the dish by itself.
 *
 * Pure, so the rule is provable without a database.
 */

import { dishRecipeCoverage, recipeChoiceId, type DishOptionSource } from '@/lib/inventory/recipe-coverage'

/** One `recipe_components` row with its recipe joined in. */
export interface RecipeLinkRow {
  recipes: {
    menu_item_id: string | null
    target_type: string
    modifier_option_id?: string | null
    addon_id?: string | null
    variation_option_id?: string | null
  } | null
}

/** The option JSON of a dish, enough to tell which of its groups are required. */
export type RecipeLinkDish = DishOptionSource & { id: string }

function baseLinkedIds(rows: readonly RecipeLinkRow[]): Set<string> {
  const linked = new Set<string>()
  for (const row of rows) {
    const recipe = row.recipes
    if (!recipe || recipe.target_type !== 'menu_item' || !recipe.menu_item_id) continue
    linked.add(recipe.menu_item_id)
  }
  return linked
}

/** Choice ids with a non-empty recipe, per dish (each row IS an ingredient). */
function choiceIdsByDish(rows: readonly RecipeLinkRow[]): Map<string, Set<string>> {
  const byDish = new Map<string, Set<string>>()
  for (const row of rows) {
    const recipe = row.recipes
    if (!recipe?.menu_item_id) continue
    const choiceId = recipeChoiceId({
      target_type: recipe.target_type,
      modifier_option_id: recipe.modifier_option_id ?? null,
      addon_id: recipe.addon_id ?? null,
      variation_option_id: recipe.variation_option_id ?? null,
    })
    if (!choiceId) continue
    const ids = byDish.get(recipe.menu_item_id) ?? new Set<string>()
    ids.add(choiceId)
    byDish.set(recipe.menu_item_id, ids)
  }
  return byDish
}

/**
 * Dishes with no base recipe but at least one choice recipe: the only ones
 * whose option JSON is needed to decide, so the reader fetches just these.
 */
export function dishesNeedingChoiceCheck(rows: readonly RecipeLinkRow[]): string[] {
  const base = baseLinkedIds(rows)
  return [...choiceIdsByDish(rows).keys()].filter((id) => !base.has(id))
}

/**
 * Ids of every dish whose sales deduct stock. `choiceDishes` carries the
 * option JSON of the `dishesNeedingChoiceCheck` dishes; one left out is
 * judged by its base recipe alone.
 */
export function collectLinkedMenuItemIds(
  rows: readonly RecipeLinkRow[],
  choiceDishes: readonly RecipeLinkDish[] = [],
): string[] {
  const linked = baseLinkedIds(rows)
  const choices = choiceIdsByDish(rows)
  for (const dish of choiceDishes) {
    if (linked.has(dish.id)) continue
    const stocked = choices.get(dish.id)
    if (stocked && dishRecipeCoverage(dish, stocked).withRecipe.length > 0) linked.add(dish.id)
  }
  return [...linked]
}
