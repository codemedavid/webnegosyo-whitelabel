/**
 * Can a dish stocked through its REQUIRED choices be made at all?
 *
 * Some stores leave the dish's own recipe empty and put the ingredients on
 * each size (Xin Chao, 2026-12-17: Size 16 oz / 22 oz each carry a recipe).
 * A sale spends base + the picked choice (`resolveLineRecipePortions`), and
 * checkout already refuses a size the shelf can't cover. What only reads the
 * base recipe — auto-86, the dish stock cap, "turn back on?", "why hidden" —
 * used to treat such a dish as untracked and leave it on the menu with every
 * size sold out. This is the one rule those four share for these dishes.
 *
 * **Which dishes.** A per-choice dish has no base recipe listing an
 * ingredient, and `dishRecipeCoverage` calls it covered: some required group
 * has a choice whose recipe lists one. Every other dish is not judged here at
 * all, so a dish with a base recipe keeps its base-only rule unchanged (a
 * backtest found the shelf, not the rule, wrong whenever extending it to them
 * would have hidden something: `docs/plans/2026-12-17-per-choice-auto-86.md`).
 *
 * **When it cannot be made.** One serving of base + choice is checkout's own
 * arithmetic (`resolveProducibleUnits` with the choice id in every bucket, as
 * `resolveOptionCeilings` asks). The dish is out when some stocked required
 * group has no choice that could still be sold. A choice "could be sold"
 * unless its recipe says zero: a choice with no recipe, counted by hand
 * (simple stock), standing for another dish, or whose recipe names nothing
 * judgeable has no opinion, so the dish stays — unknown is never zero.
 * Choices the merchant switched off (or a simple counter at zero) are not
 * sellable and are left out; a group with none left on sale has no opinion.
 *
 * Groups are judged one at a time. That is exact for one stocked group (every
 * store at the time of writing); with two that share an ingredient it can keep
 * a dish on that is really short, never hide one that can be made — the same
 * side every other stock rule here errs on.
 */

import { dishRecipeCoverage, recipeChoiceId, stockedChoiceIdsByDish, type DishOptionSource } from '@/lib/inventory/recipe-coverage'
import { resolveProducibleUnits, type ProducibleStock } from '@/lib/inventory/producible'
import type { InventoryUnit } from '@/lib/inventory/unit-conversion'
import { isOptionAvailable, normalizeModifierGroups } from '@/lib/modifier-groups'

// Row shapes taken from the functions this judge calls, so it never drifts from them
// (and needs nothing from the hand-written @/types/database).
type Recipe = Parameters<typeof resolveProducibleUnits>[1][number]
type RecipeComponent = Parameters<typeof resolveProducibleUnits>[2][number]
type ModifierGroup = ReturnType<typeof normalizeModifierGroups>[number]

export type PerChoiceDishSource = DishOptionSource & { id: string }

export interface PerChoiceChoice {
  id: string
  name: string
}

export interface PerChoiceVerdict {
  /** False: no serving can be made in any on-sale configuration. True otherwise. */
  canBeMade: boolean
  /** On-sale stocked choices whose own recipe says zero, menu order. */
  outChoices: PerChoiceChoice[]
  /** Every stocked choice of the judged groups (on sale or not), menu order. */
  stockedChoices: PerChoiceChoice[]
}

/** The ids one choice is passed as, so whichever recipe target exists matches. */
export function choiceTarget(menuItemId: string, choiceId: string) {
  return { menuItemId, optionIds: [choiceId], addonIds: [choiceId], modifierOptionIds: [choiceId] }
}

/**
 * The per-choice rule over one set of recipes and components, indexed once so
 * a caller judging a whole menu does not rescan them per dish.
 */
export interface PerChoiceJudge {
  /** The stocked required groups of a per-choice dish; null when it is not one. */
  groupsOf(item: PerChoiceDishSource): ModifierGroup[] | null
  /** Ids of the recipes a per-choice dish spends through its stocked choices. */
  choiceRecipeIdsOf(item: PerChoiceDishSource): string[]
  /** The verdict on this shelf; null when the dish is not a per-choice dish. */
  judge(item: PerChoiceDishSource, shelf: readonly ProducibleStock[], units: readonly InventoryUnit[]): PerChoiceVerdict | null
}

export function createPerChoiceJudge(
  recipes: readonly Recipe[],
  components: readonly RecipeComponent[],
): PerChoiceJudge {
  const recipeIdsWithLines = new Set(components.map((component) => component.recipe_id))
  const stockedByDish = stockedChoiceIdsByDish(recipes, recipeIdsWithLines)
  const dishesWithBase = new Set(
    recipes
      .filter((recipe) => recipe.target_type === 'menu_item' && recipe.menu_item_id && recipeIdsWithLines.has(recipe.id))
      .map((recipe) => recipe.menu_item_id as string),
  )
  const noChoices: ReadonlySet<string> = new Set()

  const groupsOf = (item: PerChoiceDishSource): ModifierGroup[] | null => {
    if (dishesWithBase.has(item.id)) return null
    const stocked = stockedByDish.get(item.id) ?? noChoices
    if (stocked.size === 0 || dishRecipeCoverage(item, stocked).withRecipe.length === 0) return null
    // Exactly the groups `dishRecipeCoverage` counted: required, with a stocked choice.
    return normalizeModifierGroups(item).filter((group) =>
      group.min_select > 0 && group.options.some((option) => stocked.has(option.id)))
  }

  const isStocked = (item: PerChoiceDishSource, choiceId: string) => (stockedByDish.get(item.id) ?? noChoices).has(choiceId)

  return {
    groupsOf,
    choiceRecipeIdsOf(item) {
      const groups = groupsOf(item)
      if (!groups) return []
      const choiceIds = new Set(groups.flatMap((group) => group.options.map((option) => option.id)))
      return recipes
        .filter((recipe) => recipe.menu_item_id === item.id && recipeIdsWithLines.has(recipe.id))
        .filter((recipe) => choiceIds.has(recipeChoiceId(recipe) ?? ''))
        .map((recipe) => recipe.id)
    },
    judge(item, shelf, units) {
      const groups = groupsOf(item)
      if (!groups) return null

      const outChoices: PerChoiceChoice[] = []
      const stockedChoices: PerChoiceChoice[] = []
      let canBeMade = true
      for (const group of groups) {
        let sellable = 0
        let judged = 0
        for (const option of group.options) {
          const stocked = isStocked(item, option.id)
          if (stocked) stockedChoices.push({ id: option.id, name: option.name })
          if (!isOptionAvailable(option)) continue
          judged += 1
          // No recipe, another dish, or counted by hand: no opinion, so sellable.
          if (!stocked || option.menu_item_id || option.stock_mode === 'simple') {
            sellable += 1
            continue
          }
          const made = resolveProducibleUnits(choiceTarget(item.id, option.id), recipes, components, shelf, units)
          if (made === 0) outChoices.push({ id: option.id, name: option.name })
          else sellable += 1
        }
        if (judged > 0 && sellable === 0) canBeMade = false
      }
      return { canBeMade, outChoices, stockedChoices }
    },
  }
}
