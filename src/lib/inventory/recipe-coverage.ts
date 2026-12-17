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

import { normalizeModifierGroups, type ModifierSource } from '@/lib/modifier-groups'
import type { InventoryItem, MenuItem, ModifierGroup, Recipe, RecipeComponent } from '@/types/database'

export interface RecipeCoverageRow {
  menuItemId: string
  name: string
  /**
   * Every sale of the dish deducts something: its base recipe lists at least
   * one ingredient, OR a choice in a required group (Size: 16 oz / 22 oz)
   * carries its own recipe. See `dishRecipeCoverage`.
   */
  hasRecipe: boolean
  /** Ingredients on the BASE recipe; 0 for a dish set up per choice only. */
  ingredientCount: number
  /**
   * A dish with no base recipe whose ingredients are set per choice: the
   * required choices that carry a recipe ("16 oz", "22 oz"). Absent otherwise.
   */
  choiceRecipes?: string[]
  /**
   * Required choices beside `choiceRecipes` with no recipe of their own: a
   * sale of one of them deducts nothing. Absent when there is nothing to say.
   */
  choicesWithoutRecipe?: string[]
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
 * Only `menu_item` recipes are counted here: a prep recipe belongs to an
 * ingredient, and a choice's recipe is weighed by `dishRecipeCoverage`, which
 * knows whether every sale has to pick that choice.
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

/**
 * The choice (modifier option, legacy variation option or add-on) a recipe
 * belongs to. Read from the column its `target_type` names, exactly as a sale
 * matches it (`resolveConfiguredRecipeIds`): a recipe whose type and column
 * disagree is never spent, so it must not make a dish look set up.
 */
export function recipeChoiceId(recipe: {
  target_type: string
  modifier_option_id?: string | null
  addon_id?: string | null
  variation_option_id?: string | null
}): string | null {
  if (recipe.target_type === 'modifier_option') return recipe.modifier_option_id ?? null
  if (recipe.target_type === 'variation_option') return recipe.variation_option_id ?? null
  if (recipe.target_type === 'addon') return recipe.addon_id ?? null
  return null
}

/**
 * Choice ids per dish whose recipe lists at least one ingredient. An empty
 * choice recipe is a shell, exactly like an empty base recipe.
 */
export function stockedChoiceIdsByDish(
  recipes: readonly Pick<Recipe, 'id' | 'target_type' | 'menu_item_id' | 'modifier_option_id' | 'addon_id' | 'variation_option_id'>[],
  recipeIdsWithIngredients: ReadonlySet<string>,
): Map<string, Set<string>> {
  const byDish = new Map<string, Set<string>>()
  for (const recipe of recipes) {
    if (!recipe.menu_item_id || !recipeIdsWithIngredients.has(recipe.id)) continue
    const choiceId = recipeChoiceId(recipe)
    if (!choiceId) continue
    const ids = byDish.get(recipe.menu_item_id) ?? new Set<string>()
    ids.add(choiceId)
    byDish.set(recipe.menu_item_id, ids)
  }
  return byDish
}

/**
 * The option JSON of a dish: enough to tell its groups and which are required.
 * Any of it may be missing (a narrow read, an older dish), which reads as "no
 * groups" exactly as `normalizeModifierGroups` treats it.
 */
export type DishOptionSource = ModifierSource

export interface DishChoiceCoverage {
  /** Required choices whose own recipe lists an ingredient, menu order. */
  withRecipe: string[]
  /** Other choices of those same groups that deduct nothing when picked. */
  withoutRecipe: string[]
}

/**
 * Whether a dish is stocked through its REQUIRED choices.
 *
 * A sale spends the base recipe plus the recipe of every picked choice
 * (`resolveLineRecipePortions`). Stores that size their drinks often leave
 * the base empty and put the ingredients on each size, so every sale still
 * deducts. Only a REQUIRED group counts: an optional add-on's recipe is spent
 * only when someone adds it, so it never makes the dish itself tracked.
 *
 * A choice that is another dish (its recipe is spent) or counted by hand
 * (simple stock) is not reported as missing.
 */
export function dishRecipeCoverage(
  item: DishOptionSource,
  stockedChoiceIds: ReadonlySet<string>,
): DishChoiceCoverage {
  const withRecipe: string[] = []
  const withoutRecipe: string[] = []
  for (const group of normalizeModifierGroups(item)) {
    if (!(group.min_select > 0)) continue
    if (!group.options.some((option) => stockedChoiceIds.has(option.id))) continue
    for (const option of group.options) {
      if (stockedChoiceIds.has(option.id)) withRecipe.push(option.name)
      else if (!option.menu_item_id && option.stock_mode !== 'simple') withoutRecipe.push(option.name)
    }
  }
  return { withRecipe, withoutRecipe }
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
  const stockedChoices = stockedChoiceIdsByDish(
    recipes,
    new Set(components.map((component) => component.recipe_id)),
  )
  const noOptionRecipes: ReadonlySet<string> = new Set()

  const rows = menuItems.map((item): RecipeCoverageRow => {
    const ingredientCount = counts.get(item.id) ?? 0
    // An empty recipe row is a shell that depletes nothing. Calling it
    // covered would report a dish as ready while it does nothing at all.
    const hasBaseRecipe = ingredientCount > 0
    const choices = hasBaseRecipe
      ? { withRecipe: [], withoutRecipe: [] }
      : dishRecipeCoverage(item, stockedChoices.get(item.id) ?? noOptionRecipes)
    const hasRecipe = hasBaseRecipe || choices.withRecipe.length > 0
    // The portion hint speaks about the base recipe ("only this base recipe is
    // used"), so only a dish with one gets it.
    const unrecipedOptionGroups = hasBaseRecipe
      ? findUnrecipedPortionGroups(item, optionRecipes.get(item.id) ?? noOptionRecipes)
      : []
    return {
      menuItemId: item.id,
      name: item.name,
      hasRecipe,
      ingredientCount,
      ...(choices.withRecipe.length > 0 ? { choiceRecipes: choices.withRecipe } : {}),
      ...(choices.withRecipe.length > 0 && choices.withoutRecipe.length > 0
        ? { choicesWithoutRecipe: choices.withoutRecipe }
        : {}),
      ...(unrecipedOptionGroups.length > 0 ? { unrecipedOptionGroups } : {}),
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
