/**
 * Bug 2026-12-15 (live cafe, via Messenger): "a recipe is saved, but the dish
 * still shows No recipe yet". Inventory > Recipes read "5 of 25 dishes have a
 * recipe" while a sized coffee's editor showed its ingredients per size.
 *
 * Cause: the editor keeps the part every size shares in the dish recipe and
 * puts the rest on each size. When nothing is shared (here: the 16 oz was
 * saved first with the 12 oz blank, so every row reloads as size-only), the
 * dish recipe stays empty, and coverage only counted the dish recipe. Sales
 * still deducted stock through the size recipes, so only the list was wrong.
 *
 * Seed: tests/seeders/bugs/recipe-by-size-coverage.ts (fake cafe, no database).
 */

import { buildRecipeCoverage, summarizeRecipeCoverage } from '@/lib/inventory/recipe-coverage'
import { resolveOrderDepletions } from '@/lib/inventory/order-depletion'
import {
  addRow,
  dishRecipeGroups,
  defaultByGroup,
  setByGroup,
  setRowAmount,
  toDraft,
  toStored,
  type DishRecipeDraft,
} from '@/lib/inventory/dish-recipe/model'
import { recipesFromRows } from '@/lib/inventory/dish-recipe/rows'
import {
  AMERICANO,
  AVOCADO_COFFEE,
  AVOCADO_ICE_CREAM,
  BREWED_COFFEE,
  CONDENSED_MILK,
  ML,
  SCOOP,
  SIZE_LARGE,
  SIZE_SMALL,
  UNITS,
  savedRows,
} from '../seeders/bugs/recipe-by-size-coverage'

const groups = dishRecipeGroups(AVOCADO_COFFEE)

function rowKey(draft: DishRecipeDraft, ingredientId: string): string {
  const row = draft.rows.find((candidate) => candidate.inventoryItemId === ingredientId)
  if (!row) throw new Error(`no row for ${ingredientId}`)
  return row.key
}

/** What the owner did: the 16 oz first and saved, then the 12 oz and saved again. */
function ownerSavesLargeThenSmall() {
  // A dish with no recipe opens on one column; the owner sets "Amounts change by: Size".
  let draft = setByGroup(toDraft({ base: [], options: {} }, groups, null, UNITS), groups, 'grp-size', UNITS)
  draft = addRow(draft, groups, CONDENSED_MILK, ML.id)
  draft = addRow(draft, groups, BREWED_COFFEE, ML.id)
  draft = addRow(draft, groups, AVOCADO_ICE_CREAM, SCOOP.id)
  draft = setRowAmount(draft, rowKey(draft, CONDENSED_MILK), SIZE_LARGE, 30)
  draft = setRowAmount(draft, rowKey(draft, BREWED_COFFEE), SIZE_LARGE, 90)
  draft = setRowAmount(draft, rowKey(draft, AVOCADO_ICE_CREAM), SIZE_LARGE, 2)
  const first = savedRows(AVOCADO_COFFEE.id, groups, toStored(draft, groups))

  // Reopened from what was saved, then the 12 oz filled in.
  const reloaded = recipesFromRows(groups, first.recipes as never, first.components as never)
  draft = toDraft(reloaded, groups, defaultByGroup(reloaded, groups), UNITS)
  draft = setRowAmount(draft, rowKey(draft, CONDENSED_MILK), SIZE_SMALL, 20)
  draft = setRowAmount(draft, rowKey(draft, BREWED_COFFEE), SIZE_SMALL, 60)
  draft = setRowAmount(draft, rowKey(draft, AVOCADO_ICE_CREAM), SIZE_SMALL, 1)
  const stored = toStored(draft, groups)
  return { stored, ...savedRows(AVOCADO_COFFEE.id, groups, stored) }
}

describe('a dish whose recipe is saved by size', () => {
  it('saves every ingredient on the sizes and nothing on the dish (how the bug arises)', () => {
    const { stored } = ownerSavesLargeThenSmall()

    expect(stored.base).toEqual([])
    expect(stored.options[SIZE_SMALL]).toHaveLength(3)
    expect(stored.options[SIZE_LARGE]).toHaveLength(3)
  })

  it('reads as having a recipe once it is saved', () => {
    const { recipes, components } = ownerSavesLargeThenSmall()

    const [row] = buildRecipeCoverage([AVOCADO_COFFEE], recipes, components)

    expect(row).toEqual({ menuItemId: AVOCADO_COFFEE.id, name: 'Avocado Coffee', hasRecipe: true, ingredientCount: 3 })
  })

  it('counts it in "N of M dishes have a recipe"', () => {
    const { recipes, components } = ownerSavesLargeThenSmall()

    const summary = summarizeRecipeCoverage(buildRecipeCoverage([AVOCADO_COFFEE, AMERICANO], recipes, components))

    expect(summary).toEqual({ total: 2, covered: 1, uncovered: 1 })
  })

  it('deducts stock when a size sells, so the list was the only thing wrong', () => {
    const { recipes, components } = ownerSavesLargeThenSmall()

    const spent = resolveOrderDepletions(
      [{ menuItemId: AVOCADO_COFFEE.id, quantity: 2, modifierOptionIds: [SIZE_LARGE] }],
      recipes,
      components,
    )

    expect(spent).toEqual(
      expect.arrayContaining([
        { inventoryItemId: CONDENSED_MILK, unitId: ML.id, quantity: 60 },
        { inventoryItemId: BREWED_COFFEE, unitId: ML.id, quantity: 180 },
        { inventoryItemId: AVOCADO_ICE_CREAM, unitId: SCOOP.id, quantity: 4 },
      ]),
    )
  })

  it('names a size that still deducts nothing, instead of calling the dish unset', () => {
    // Only the first save: the 16 oz has a recipe, the 12 oz is still blank.
    let draft = setByGroup(toDraft({ base: [], options: {} }, groups, null, UNITS), groups, 'grp-size', UNITS)
    draft = addRow(draft, groups, BREWED_COFFEE, ML.id)
    draft = setRowAmount(draft, rowKey(draft, BREWED_COFFEE), SIZE_LARGE, 90)
    const { recipes, components } = savedRows(AVOCADO_COFFEE.id, groups, toStored(draft, groups))

    const [row] = buildRecipeCoverage([AVOCADO_COFFEE], recipes, components)

    expect(row.hasRecipe).toBe(true)
    expect(row.versionsWithoutRecipe).toEqual(['12 oz'])
  })

  it('still reads "No recipe yet" for a sized dish with nothing saved', () => {
    const [row] = buildRecipeCoverage([AVOCADO_COFFEE], [], [])

    expect(row.hasRecipe).toBe(false)
    expect(row.versionsWithoutRecipe).toBeUndefined()
  })
})
