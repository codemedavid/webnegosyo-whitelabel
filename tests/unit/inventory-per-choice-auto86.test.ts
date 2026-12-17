/**
 * Auto-86, the dish stock cap, the hand switch and "why hidden" for a dish
 * stocked through its REQUIRED choices (2026-12-17, Xin Chao: Size 16 oz /
 * 22 oz each carry the ingredients, the dish's own recipe is empty).
 *
 * The rule (`choice-producible.ts`): such a dish is out only when no on-sale
 * size can make a serving. One size out leaves the dish on, with that size
 * sold out by its own option cap. A dish WITH a base recipe keeps its
 * base-only rule. Plan and live backtest: docs/plans/2026-12-17-per-choice-auto-86.md.
 */

import { decideAuto86, type Auto86Dish } from '@/lib/inventory/auto-86'
import { explainAutoHiddenDishes } from '@/lib/inventory/auto-86-blame'
import { findPerChoiceDishBlockers, readDishStockBlockers } from '@/lib/inventory/dish-availability'
import type { ProducibleStock } from '@/lib/inventory/producible'
import type { InventoryUnit } from '@/lib/inventory/unit-conversion'
import type { MenuItem, ModifierGroup, ModifierOption, Recipe, RecipeComponent } from '@/types/database'
import { fakeSupabaseTables } from '../fixtures/fake-supabase-tables'

const NOW = Date.parse('2026-12-17T04:00:00.000Z')
const TENANT = 'tenant-1'
const GRAM: InventoryUnit = { id: 'unit-g', name: 'gram', abbreviation: 'g', dimension: 'weight', to_base_factor: 1 }
const UNITS = [GRAM]

function option(id: string, name: string, overrides: Partial<ModifierOption> = {}): ModifierOption {
  return { id, name, price_modifier: 0, display_order: 0, ...overrides } as ModifierOption
}

function group(id: string, name: string, options: ModifierOption[], minSelect = 1): ModifierGroup {
  return { id, name, display_order: 0, min_select: minSelect, max_select: 1, options }
}

const SIZE = (overrides: { small?: Partial<ModifierOption>; large?: Partial<ModifierOption> } = {}) =>
  group('g-size', 'Size', [option('o-16', '16 oz', overrides.small), option('o-22', '22 oz', overrides.large)])

function recipe(id: string, menuItemId: string, choiceId: string | null): Recipe {
  return {
    id,
    tenant_id: TENANT,
    target_type: choiceId ? 'modifier_option' : 'menu_item',
    menu_item_id: menuItemId,
    modifier_option_id: choiceId,
    variation_option_id: null,
    addon_id: null,
    prep_item_id: null,
  } as Recipe
}

function line(recipeId: string, ingredientId: string, quantity: number): RecipeComponent {
  return { id: `${recipeId}-${ingredientId}`, tenant_id: TENANT, recipe_id: recipeId, inventory_item_id: ingredientId, quantity, unit_id: 'unit-g' } as RecipeComponent
}

function shelf(entries: Record<string, number>): ProducibleStock[] {
  return Object.entries(entries).map(([id, qty]) => ({ id, current_qty: qty, is_active: true, stockUnit: GRAM }))
}

/** Brown Coffee: 16 oz = 120 g coffee + 50 g milk, 22 oz = 165 g coffee + 66 g milk; no base recipe. */
const BROWN_RECIPES = [recipe('r-16', 'brown', 'o-16'), recipe('r-22', 'brown', 'o-22')]
const BROWN_LINES = [line('r-16', 'coffee', 120), line('r-16', 'milk', 50), line('r-22', 'coffee', 165), line('r-22', 'milk', 66)]

function brown(overrides: Partial<Auto86Dish> = {}, groups: ModifierGroup[] = [SIZE()]): Auto86Dish {
  return { id: 'brown', is_available: true, auto_disabled_at: null, auto_86_snoozed_until: null, modifier_groups: groups, ...overrides }
}

describe('decideAuto86 — a dish stocked per size', () => {
  it('keeps the dish on while one size can still be made (16 oz fits, 22 oz does not)', () => {
    const decision = decideAuto86([brown()], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 130, milk: 500 }), UNITS, NOW)
    expect(decision).toEqual({ disable: [], reEnable: [] })
  })

  it('takes the dish off when no size can be made', () => {
    const decision = decideAuto86([brown()], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 100, milk: 500 }), UNITS, NOW)
    expect(decision).toEqual({ disable: ['brown'], reEnable: [] })
  })

  it('puts a dish it hid back once one size can be made again', () => {
    const hidden = brown({ is_available: false, auto_disabled_at: '2026-12-16T00:00:00.000Z' })
    const decision = decideAuto86([hidden], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 120, milk: 50 }), UNITS, NOW)
    expect(decision).toEqual({ disable: [], reEnable: ['brown'] })
  })

  it('never puts back a dish a person turned off', () => {
    const off = brown({ is_available: false })
    expect(decideAuto86([off], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 999, milk: 999 }), UNITS, NOW))
      .toEqual({ disable: [], reEnable: [] })
  })

  it('never hides the dish while a size with no recipe is on sale (Americano 16 oz)', () => {
    const groups = [group('g-size', 'Size', [option('o-12', '12 oz'), option('o-16', '16 oz'), option('o-22', '22 oz')])]
    expect(decideAuto86([brown({}, groups)], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('leaves out a size switched off by hand: 22 oz off and 16 oz short hides the dish', () => {
    const groups = [SIZE({ large: { is_available: false } })]
    const decision = decideAuto86([brown({}, groups)], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 100, milk: 500 }), UNITS, NOW)
    expect(decision.disable).toEqual(['brown'])
  })

  it('has no opinion when every size is switched off by hand', () => {
    const groups = [SIZE({ small: { is_available: false }, large: { is_available: false } })]
    expect(decideAuto86([brown({}, groups)], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('treats a size counted by hand (simple stock above zero) as sellable', () => {
    const groups = [SIZE({ large: { stock_mode: 'simple', stock_qty: 4 } })]
    expect(decideAuto86([brown({}, groups)], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('has no opinion on an ingredient left off the shelf (never counted, inactive)', () => {
    expect(decideAuto86([brown()], BROWN_RECIPES, BROWN_LINES, shelf({ milk: 0 }).slice(1), UNITS, NOW).disable).toEqual([])
  })

  it('leaves a snoozed ("sell anyway") dish on sale', () => {
    const snoozed = brown({ auto_86_snoozed_until: '2026-12-17T16:00:00.000Z' })
    expect(decideAuto86([snoozed], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('does not count recipes on an OPTIONAL group: an add-on never makes the dish tracked', () => {
    const groups = [group('g-addon', 'Add-ons', [option('o-16', 'Extra shot'), option('o-22', 'Oat milk')], 0)]
    expect(decideAuto86([brown({}, groups)], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('judges a dish WITH a base recipe on the base alone, sizes ignored (unchanged rule)', () => {
    const recipes = [recipe('r-base', 'brown', null), ...BROWN_RECIPES]
    const lines = [line('r-base', 'cup', 1), ...BROWN_LINES]
    // Every size is short, but the base (a cup) can be made: the dish stays, as before.
    expect(decideAuto86([brown()], recipes, lines, shelf({ cup: 10, coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
    // An empty base recipe row (a shell) is no base recipe: the sizes decide.
    expect(decideAuto86([brown()], [recipe('r-base', 'brown', null), ...BROWN_RECIPES], BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable)
      .toEqual(['brown'])
  })

  it('without the option JSON a dish is judged on its base recipe, exactly as before', () => {
    const bare: Auto86Dish = { id: 'brown', is_available: true, auto_disabled_at: null, auto_86_snoozed_until: null }
    expect(decideAuto86([bare], BROWN_RECIPES, BROWN_LINES, shelf({ coffee: 0, milk: 0 }), UNITS, NOW).disable).toEqual([])
  })

  it('needs every stocked required group: Size can be made but every Milk is out', () => {
    const groups = [SIZE(), group('g-milk', 'Milk', [option('o-oat', 'Oat'), option('o-soy', 'Soy')])]
    const recipes = [...BROWN_RECIPES, recipe('r-oat', 'brown', 'o-oat'), recipe('r-soy', 'brown', 'o-soy')]
    const lines = [...BROWN_LINES, line('r-oat', 'oat', 100), line('r-soy', 'soy', 100)]
    const out = decideAuto86([brown({}, groups)], recipes, lines, shelf({ coffee: 999, milk: 999, oat: 0, soy: 10 }), UNITS, NOW)
    expect(out.disable).toEqual(['brown'])
    const back = decideAuto86([brown({}, groups)], recipes, lines, shelf({ coffee: 999, milk: 999, oat: 0, soy: 100 }), UNITS, NOW)
    expect(back.disable).toEqual([])
  })
})

describe('explainAutoHiddenDishes — a hidden per-size dish', () => {
  it('names the empty ingredients of its sizes', () => {
    const item = { id: 'brown', name: 'Brown Coffee', is_available: false, auto_disabled_at: '2026-12-17T00:00:00.000Z', modifier_groups: [SIZE()] } as unknown as MenuItem
    const [hidden] = explainAutoHiddenDishes([item], BROWN_RECIPES, BROWN_LINES, [
      { id: 'coffee', name: 'Brewed Coffee', current_qty: 0, reorder_level: 0, is_active: true },
      { id: 'milk', name: 'Condensed Milk', current_qty: 900, reorder_level: 0, is_active: true },
    ] as never)
    expect(hidden.blockingIngredients).toEqual([{ id: 'coffee', name: 'Brewed Coffee' }])
  })
})

describe('the hand switch — turning a per-size dish back on', () => {
  const rows = (coffee: number, milk: number) => [
    { id: 'coffee', name: 'Brewed Coffee', stock_unit_id: 'unit-g', current_qty: coffee, is_active: true, counted_at: '2026-12-01T00:00:00Z' },
    { id: 'milk', name: 'Condensed Milk', stock_unit_id: 'unit-g', current_qty: milk, is_active: true, counted_at: '2026-12-01T00:00:00Z' },
  ]

  it('lists what stops the sizes when none can be made', () => {
    const blockers = findPerChoiceDishBlockers(brown(), BROWN_RECIPES, BROWN_LINES, rows(100, 40), UNITS)
    expect(blockers.map((blocker) => blocker.name)).toEqual(['Brewed Coffee', 'Condensed Milk'])
  })

  it('asks nothing while one size can still be made', () => {
    expect(findPerChoiceDishBlockers(brown(), BROWN_RECIPES, BROWN_LINES, rows(130, 500), UNITS)).toEqual([])
  })

  it('reads the dish, its size recipes and the shelf, scoped to the store', async () => {
    const { client } = fakeSupabaseTables({
      recipes: BROWN_RECIPES,
      recipe_components: BROWN_LINES,
      menu_items: [{ id: 'brown', tenant_id: TENANT, modifier_groups: [SIZE()] }],
      inventory_items: rows(0, 0).map((row) => ({ ...row, tenant_id: TENANT })),
      inventory_units: [{ ...GRAM, tenant_id: TENANT }],
      tenants: [{ id: TENANT, pos_stock_policy: 'warn' }],
    })
    const blockers = await readDishStockBlockers(client, TENANT, 'brown')
    expect(blockers).toEqual([
      { ingredientId: 'coffee', name: 'Brewed Coffee', onHand: 0, unit: 'g' },
      { ingredientId: 'milk', name: 'Condensed Milk', onHand: 0, unit: 'g' },
    ])
  })

  it('asks nothing of a dish whose size recipes sit in an optional group', async () => {
    const { client } = fakeSupabaseTables({
      recipes: BROWN_RECIPES,
      recipe_components: BROWN_LINES,
      menu_items: [{ id: 'brown', tenant_id: TENANT, modifier_groups: [group('g', 'Add-ons', SIZE().options, 0)] }],
      inventory_items: rows(0, 0).map((row) => ({ ...row, tenant_id: TENANT })),
      inventory_units: [{ ...GRAM, tenant_id: TENANT }],
      tenants: [{ id: TENANT, pos_stock_policy: 'warn' }],
    })
    expect(await readDishStockBlockers(client, TENANT, 'brown')).toEqual([])
  })
})
