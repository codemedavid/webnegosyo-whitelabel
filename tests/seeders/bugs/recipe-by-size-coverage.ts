/**
 * Seed for bug "saved recipe still shows No recipe yet" (2026-12-15).
 *
 * A small fake cafe, never a real store: one coffee sold in two sizes, a
 * plain dish, and the units and ingredients a recipe needs. Fixed ids, plain
 * rows, no database: tests feed these straight into the pure inventory rules.
 *
 * `savedRows` turns what the dish editor would send to `save_dish_recipes`
 * into the `recipes` / `recipe_components` rows that function leaves behind:
 * one recipe per target that has lines, none for an empty one (an empty list
 * removes that target's recipe).
 */

import type { DishRecipeGroup, DishRecipes } from '@/lib/inventory/dish-recipe/model'
import type { InventoryUnit } from '@/lib/inventory/unit-conversion'
import type { MenuItem, Recipe, RecipeComponent } from '@/types/database'

export const SEED_TENANT_ID = 'seed-cafe'

export const ML: InventoryUnit = {
  id: 'unit-ml',
  name: 'Milliliter',
  abbreviation: 'ml',
  dimension: 'volume',
  to_base_factor: 1,
} as InventoryUnit

export const SCOOP: InventoryUnit = {
  id: 'unit-scoop',
  name: 'Scoop',
  abbreviation: 'scoop',
  dimension: 'count',
  to_base_factor: 1,
} as InventoryUnit

export const UNITS: InventoryUnit[] = [ML, SCOOP]

export const CONDENSED_MILK = 'ing-condensed-milk'
export const BREWED_COFFEE = 'ing-brewed-coffee'
export const AVOCADO_ICE_CREAM = 'ing-avocado-ice-cream'

export const SIZE_SMALL = 'opt-12oz'
export const SIZE_LARGE = 'opt-16oz'

/** Sizes as a required pick-one list: every order of this coffee is one size. */
export const AVOCADO_COFFEE = {
  id: 'dish-avocado-coffee',
  tenant_id: SEED_TENANT_ID,
  name: 'Avocado Coffee',
  is_available: true,
  modifier_groups: [
    {
      id: 'grp-size',
      name: 'Size',
      min_select: 1,
      max_select: 1,
      display_order: 0,
      options: [
        { id: SIZE_SMALL, name: '12 oz', price_modifier: 0, display_order: 0 },
        { id: SIZE_LARGE, name: '16 oz', price_modifier: 20, display_order: 1 },
      ],
    },
  ],
} as unknown as MenuItem

/** A dish with no choices at all, for the plain one-recipe case. */
export const AMERICANO = {
  id: 'dish-americano',
  tenant_id: SEED_TENANT_ID,
  name: 'Americano Coffee',
  is_available: true,
} as unknown as MenuItem

/** The rows `save_dish_recipes` leaves for one save of `stored`. */
export function savedRows(
  menuItemId: string,
  groups: readonly DishRecipeGroup[],
  stored: DishRecipes,
): { recipes: Recipe[]; components: RecipeComponent[] } {
  const recipes: Recipe[] = []
  const components: RecipeComponent[] = []
  const add = (recipe: Recipe, lines: DishRecipes['base']) => {
    if (lines.length === 0) return
    recipes.push(recipe)
    lines.forEach((line, index) => {
      components.push({
        id: `${recipe.id}-c${index}`,
        tenant_id: SEED_TENANT_ID,
        recipe_id: recipe.id,
        inventory_item_id: line.inventoryItemId,
        quantity: line.quantity,
        unit_id: line.unitId,
        sort_order: index,
      } as unknown as RecipeComponent)
    })
  }

  add(
    { id: `rcp-${menuItemId}-base`, tenant_id: SEED_TENANT_ID, target_type: 'menu_item', menu_item_id: menuItemId } as Recipe,
    stored.base,
  )
  for (const group of groups) {
    for (const option of group.options) {
      add(
        {
          id: `rcp-${menuItemId}-${option.id}`,
          tenant_id: SEED_TENANT_ID,
          target_type: option.targetType,
          menu_item_id: menuItemId,
          modifier_option_id: option.targetType === 'modifier_option' ? option.id : null,
          variation_option_id: option.targetType === 'variation_option' ? option.id : null,
          addon_id: option.targetType === 'addon' ? option.id : null,
        } as Recipe,
        stored.options[option.id] ?? [],
      )
    }
  }
  return { recipes, components }
}
