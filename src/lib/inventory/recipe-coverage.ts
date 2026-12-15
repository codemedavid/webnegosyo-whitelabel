/**
 * Which dishes are actually set up, and which ingredients are doing nothing.
 *
 * Recipes are the gate on this entire feature. Without one, a dish's sale
 * depletes nothing, so no ingredient ever crosses a line, so no alert is raised
 * and nothing is ever 86'd — the stock figure simply never moves. The first
 * tenant to switch inventory on stalled exactly here: one ingredient created,
 * zero recipes, and no screen that could have said so.
 *
 * Until now a recipe was reachable only one dish at a time, from the bottom of
 * the menu-item form. These rules back the surface that answers the two
 * questions that were unanswerable: which dishes still need a recipe, and which
 * ingredients nothing consumes.
 *
 * Pure, like `low-stock.ts` and `menu-availability.ts` — the merchant app will
 * want the same answers and must not compute them differently.
 */

import { normalizeModifierGroups } from '@/lib/modifier-groups'
import { dishRecipeGroups } from '@/lib/inventory/dish-recipe/model'
import type { InventoryItem, MenuItem, ModifierGroup, Recipe, RecipeComponent } from '@/types/database'

export interface RecipeCoverageRow {
  menuItemId: string
  name: string
  /**
   * True when a sale of the dish spends at least one ingredient: its dish
   * recipe lists one, or (recipe by size) at least one version in a pick-one
   * list such as Size carries its own lines.
   */
  hasRecipe: boolean
  ingredientCount: number
  /**
   * Versions of a dish set up by size (no dish recipe, only per-version
   * recipes) whose own recipe is still empty: selling one of those deducts
   * nothing. Absent when there is nothing to say.
   */
  versionsWithoutRecipe?: string[]
  /**
   * Groups on a TRACKED dish where the diner picks portions (flavours ×N,
   * add-ons) but no choice carries a recipe: those picks deduct nothing, so
   * the dish spends only its base recipe, once per order line. Absent when
   * there is nothing to say.
   */
  unrecipedOptionGroups?: string[]
}

export interface RecipeCoverageSummary {
  total: number
  covered: number
  uncovered: number
}

/**
 * How many ingredients each base recipe lists.
 *
 * Only `menu_item` recipes are counted here, the same rule auto-86 uses: a
 * prep recipe belongs to an ingredient, and an addon recipe to an option. A
 * dish whose recipe lives on its sizes instead is handled by
 * `sizeRecipeCoverage`.
 */
function countIngredientsPerDish(
  recipes: readonly Recipe[],
  components: readonly RecipeComponent[],
): Map<string, number> {
  const dishByRecipe = new Map<string, string>()
  for (const recipe of recipes) {
    if (recipe.target_type !== 'menu_item') continue
    if (!recipe.menu_item_id) continue
    dishByRecipe.set(recipe.id, recipe.menu_item_id)
  }

  const counts = new Map<string, number>()
  for (const component of components) {
    const menuItemId = dishByRecipe.get(component.recipe_id)
    if (!menuItemId) continue
    counts.set(menuItemId, (counts.get(menuItemId) ?? 0) + 1)
  }
  return counts
}

/** Option ids that carry their own recipe, per dish. */
function optionRecipeIdsByDish(recipes: readonly Recipe[]): Map<string, Set<string>> {
  const byDish = new Map<string, Set<string>>()
  for (const recipe of recipes) {
    if (!recipe.menu_item_id) continue
    const optionId = recipe.modifier_option_id ?? recipe.addon_id ?? recipe.variation_option_id
    if (!optionId) continue
    const ids = byDish.get(recipe.menu_item_id) ?? new Set<string>()
    ids.add(optionId)
    byDish.set(recipe.menu_item_id, ids)
  }
  return byDish
}

/** A group where the diner can take more than one portion. */
function isPortionGroup(group: ModifierGroup): boolean {
  return group.selection_mode === 'quantity' || group.max_select === null || group.max_select > 1
}

/**
 * The portion groups of a dish whose choices spend no ingredients of their
 * own. A group is left out when any choice has a recipe, is another dish
 * (that dish's recipe is spent) or is counted by hand (simple stock) — the
 * merchant has clearly set that group up.
 */
export function findUnrecipedPortionGroups(
  item: Pick<MenuItem, 'modifier_groups' | 'variation_types' | 'variations' | 'addons'>,
  optionIdsWithRecipe: ReadonlySet<string>,
): string[] {
  return normalizeModifierGroups(item)
    .filter((group) => isPortionGroup(group) && group.options.length > 0)
    .filter((group) => !group.options.some((option) =>
      optionIdsWithRecipe.has(option.id) || option.menu_item_id || option.stock_mode === 'simple'))
    .map((group) => group.name)
}

/** Ingredient ids each recipe lists. */
function ingredientsPerRecipe(components: readonly RecipeComponent[]): Map<string, Set<string>> {
  const byRecipe = new Map<string, Set<string>>()
  for (const component of components) {
    const ids = byRecipe.get(component.recipe_id) ?? new Set<string>()
    ids.add(component.inventory_item_id)
    byRecipe.set(component.recipe_id, ids)
  }
  return byRecipe
}

/**
 * A dish set up by size: no dish recipe, the whole recipe on each version.
 *
 * The dish editor writes the part every version shares into the dish recipe
 * and the rest into each version (`toStored`). When no ingredient is in every
 * version, or a row was first saved with one size blank, nothing is shared and
 * the dish recipe is empty, yet every sold size spends its own lines
 * (`resolveLineRecipePortions`). Bug 2026-12-15: those dishes read "No recipe
 * yet" right after the recipe was saved.
 *
 * Picks the pick-one list whose versions carry the most recipes, the same
 * choice the editor opens on (`defaultByGroup`). Null when no version has one.
 */
function sizeRecipeCoverage(
  item: MenuItem,
  recipes: readonly Recipe[],
  ingredientsByRecipe: ReadonlyMap<string, ReadonlySet<string>>,
): { ingredientCount: number; versionsWithoutRecipe: string[] } | null {
  const linesByOption = new Map<string, ReadonlySet<string>>()
  for (const recipe of recipes) {
    if (recipe.menu_item_id !== item.id) continue
    const optionId = recipe.modifier_option_id ?? recipe.variation_option_id ?? recipe.addon_id
    const ingredients = ingredientsByRecipe.get(recipe.id)
    if (!optionId || !ingredients || ingredients.size === 0) continue
    linesByOption.set(optionId, ingredients)
  }
  if (linesByOption.size === 0) return null

  let best: { options: { id: string; name: string }[]; withRecipe: number } | null = null
  for (const group of dishRecipeGroups(item)) {
    if (!group.isPickOne) continue
    const withRecipe = group.options.filter((option) => linesByOption.has(option.id)).length
    if (withRecipe > 0 && (!best || withRecipe > best.withRecipe)) best = { options: group.options, withRecipe }
  }
  if (!best) return null

  const ingredients = new Set<string>()
  for (const option of best.options) for (const id of linesByOption.get(option.id) ?? []) ingredients.add(id)
  return {
    ingredientCount: ingredients.size,
    versionsWithoutRecipe: best.options.filter((option) => !linesByOption.has(option.id)).map((option) => option.name),
  }
}

/**
 * Every dish with whether it has a working recipe.
 *
 * Sorted with the unset dishes first — those are the ones the merchant can act
 * on, and burying them under a long list of finished ones is how the surface
 * would fail at the only job it has. Alphabetical within each group so the list
 * does not reshuffle between visits.
 */
export function buildRecipeCoverage(
  menuItems: readonly MenuItem[],
  recipes: readonly Recipe[],
  components: readonly RecipeComponent[],
): RecipeCoverageRow[] {
  const counts = countIngredientsPerDish(recipes, components)
  const optionRecipes = optionRecipeIdsByDish(recipes)
  const ingredientsByRecipe = ingredientsPerRecipe(components)
  const noOptionRecipes: ReadonlySet<string> = new Set()

  const rows = menuItems.map((item): RecipeCoverageRow => {
    const baseCount = counts.get(item.id) ?? 0
    // An empty recipe row is a shell that depletes nothing. Calling it
    // covered would report a dish as ready while it does nothing at all.
    const bySize = baseCount > 0 ? null : sizeRecipeCoverage(item, recipes, ingredientsByRecipe)
    const hasRecipe = baseCount > 0 || bySize !== null
    const ingredientCount = bySize ? bySize.ingredientCount : baseCount
    // Only a tracked dish gets the hint; an untracked one is already flagged.
    const unrecipedOptionGroups = hasRecipe
      ? findUnrecipedPortionGroups(item, optionRecipes.get(item.id) ?? noOptionRecipes)
      : []
    const versionsWithoutRecipe = bySize?.versionsWithoutRecipe ?? []
    return {
      menuItemId: item.id,
      name: item.name,
      hasRecipe,
      ingredientCount,
      ...(unrecipedOptionGroups.length > 0 ? { unrecipedOptionGroups } : {}),
      ...(versionsWithoutRecipe.length > 0 ? { versionsWithoutRecipe } : {}),
    }
  })

  return rows.sort((a, b) => {
    if (a.hasRecipe !== b.hasRecipe) return a.hasRecipe ? 1 : -1
    return a.name.localeCompare(b.name)
  })
}

export function summarizeRecipeCoverage(
  rows: readonly RecipeCoverageRow[],
): RecipeCoverageSummary {
  const covered = rows.filter((row) => row.hasRecipe).length
  return { total: rows.length, covered, uncovered: rows.length - covered }
}

/**
 * Ingredients no recipe consumes — stock that can never move.
 *
 * Deliberately a broader question than coverage: an ingredient used only by an
 * addon or a prep recipe is still consumed by sales, so it is in use even
 * though it makes no dish depletable on its own. Retired ingredients are left
 * out; the merchant has already dealt with those.
 */
export function findUnusedIngredients(
  ingredients: readonly InventoryItem[],
  components: readonly RecipeComponent[],
): InventoryItem[] {
  const used = new Set(components.map((component) => component.inventory_item_id))
  return ingredients.filter((ingredient) => ingredient.is_active && !used.has(ingredient.id))
}
