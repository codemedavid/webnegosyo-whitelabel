/**
 * Properties of the per-choice stock rule (`choice-producible.ts`), checked
 * against CHECKOUT — the code that already refuses orders — not against
 * itself.
 *
 *   1. A dish stocked through its required choices is taken off by auto-86,
 *      capped at 0 by the storefront/register ceilings, and answered with
 *      "what's short" by the hand switch EXACTLY when checkout
 *      (`findCartStockShortfalls`) would refuse one serving of every on-sale
 *      way to order it; it comes back exactly when it would not.
 *   2. Every other dish (a base recipe, recipes only on optional groups, no
 *      option JSON) is decided exactly as before the change: a frozen copy of
 *      the old `decideAuto86` is the reference.
 *
 * Choice groups draw on separate ingredients here; with two groups that share
 * one, the rule may keep a dish on that is really short (documented, and the
 * safe side), so that case is outside property 1.
 */
import fc from 'fast-check'
import { decideAuto86, type Auto86Dish } from '@/lib/inventory/auto-86'
import { createPerChoiceJudge } from '@/lib/inventory/choice-producible'
import { findPerChoiceDishBlockers } from '@/lib/inventory/dish-availability'
import { getMenuStockAvailability } from '@/lib/inventory/menu-ceilings'
import { findCartStockShortfalls, resolveProducibleUnits, type ProducibleStock } from '@/lib/inventory/producible'
import { readTenantStockGraph } from '@/lib/inventory/stock-graph-read'
import type { InventoryUnit } from '@/lib/inventory/unit-conversion'
import { isOptionAvailable } from '@/lib/modifier-groups'
import type { ModifierGroup, Recipe, RecipeComponent } from '@/types/database'
import { propertyParameters } from '../utils/property'

jest.mock('@/lib/inventory/stock-graph-read', () => ({ readTenantStockGraph: jest.fn() }))
const mockedGraph = readTenantStockGraph as jest.MockedFunction<typeof readTenantStockGraph>

const NOW = Date.parse('2026-12-17T04:00:00.000Z')
const PIECE: InventoryUnit = { id: 'unit-pc', name: 'piece', abbreviation: 'pc', dimension: 'count', to_base_factor: 1 }
const UNITS = [PIECE]
const DISH = 'dish'

interface OptionSpec {
  hasRecipe: boolean
  lines: Array<{ ingredient: number; quantity: number }>
  onSale: boolean
  kind: 'plain' | 'simple-empty' | 'simple-stocked' | 'linked'
}
interface GroupSpec { required: boolean; options: OptionSpec[] }
interface World {
  base: 'none' | 'shell' | 'stocked'
  groups: GroupSpec[]
  /** Per ingredient (group 0: 0–2, group 1: 3–5, base: 6): on-hand, or null = not on the judged shelf. */
  stock: Array<number | null>
  dishState: 'on' | 'auto-hidden' | 'person-off' | 'snoozed'
}

const optionArb: fc.Arbitrary<OptionSpec> = fc.record({
  hasRecipe: fc.boolean(),
  lines: fc.array(fc.record({ ingredient: fc.integer({ min: 0, max: 2 }), quantity: fc.integer({ min: 1, max: 3 }) }), { minLength: 1, maxLength: 2 }),
  onSale: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
  kind: fc.constantFrom<OptionSpec['kind']>('plain', 'plain', 'plain', 'plain', 'simple-empty', 'simple-stocked', 'linked'),
})
const groupArb: fc.Arbitrary<GroupSpec> = fc.record({
  required: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
  options: fc.array(optionArb, { minLength: 1, maxLength: 4 }),
})
const worldArb: fc.Arbitrary<World> = fc.record({
  base: fc.constantFrom<World['base']>('none', 'none', 'shell', 'stocked'),
  groups: fc.array(groupArb, { minLength: 1, maxLength: 2 }),
  stock: fc.array(fc.option(fc.integer({ min: -2, max: 6 }), { nil: null, freq: 5 }), { minLength: 7, maxLength: 7 }),
  dishState: fc.constantFrom<World['dishState']>('on', 'on', 'auto-hidden', 'person-off', 'snoozed'),
})

const ingredientId = (group: number, index: number) => `ing-${group * 3 + index}`
const BASE_INGREDIENT = 'ing-6'
const optionId = (group: number, index: number) => `g${group}-o${index}`

interface Built {
  groups: ModifierGroup[]
  recipes: Recipe[]
  components: RecipeComponent[]
  shelf: ProducibleStock[]
  dish: Auto86Dish
}

function build(world: World): Built {
  const recipes: Recipe[] = []
  const components: RecipeComponent[] = []
  const recipe = (id: string, choice: string | null): Recipe => ({
    id, tenant_id: 't', target_type: choice ? 'modifier_option' : 'menu_item', menu_item_id: DISH,
    modifier_option_id: choice, variation_option_id: null, addon_id: null, prep_item_id: null,
  } as Recipe)
  if (world.base !== 'none') recipes.push(recipe('r-base', null))
  if (world.base === 'stocked') {
    components.push({ id: 'c-base', tenant_id: 't', recipe_id: 'r-base', inventory_item_id: BASE_INGREDIENT, quantity: 1, unit_id: 'unit-pc' } as RecipeComponent)
  }

  const groups = world.groups.map((spec, groupIndex): ModifierGroup => ({
    id: `g${groupIndex}`, name: `Group ${groupIndex}`, display_order: groupIndex,
    min_select: spec.required ? 1 : 0, max_select: 1,
    options: spec.options.map((option, index) => {
      const id = optionId(groupIndex, index)
      // A hand-counted or linked choice keeps no recipe of its own here.
      if (option.kind === 'plain' && option.hasRecipe) {
        recipes.push(recipe(`r-${id}`, id))
        option.lines.forEach((line, lineIndex) => components.push({
          id: `c-${id}-${lineIndex}`, tenant_id: 't', recipe_id: `r-${id}`,
          inventory_item_id: ingredientId(groupIndex, line.ingredient), quantity: line.quantity, unit_id: 'unit-pc',
        } as RecipeComponent))
      }
      return {
        id, name: id, price_modifier: 0, display_order: index,
        ...(option.onSale ? {} : { is_available: false }),
        ...(option.kind === 'simple-empty' ? { stock_mode: 'simple' as const, stock_qty: 0 } : {}),
        ...(option.kind === 'simple-stocked' ? { stock_mode: 'simple' as const, stock_qty: 3 } : {}),
        ...(option.kind === 'linked' ? { menu_item_id: 'other-dish' } : {}),
      }
    }),
  }))

  const shelf = world.stock.flatMap((qty, index): ProducibleStock[] =>
    qty === null ? [] : [{ id: `ing-${index}`, current_qty: qty, is_active: true, stockUnit: PIECE }])

  const dish: Auto86Dish = {
    id: DISH,
    is_available: world.dishState !== 'auto-hidden' && world.dishState !== 'person-off',
    auto_disabled_at: world.dishState === 'auto-hidden' ? '2026-12-16T00:00:00.000Z' : null,
    auto_86_snoozed_until: world.dishState === 'snoozed' ? '2026-12-18T00:00:00.000Z' : null,
    modifier_groups: groups,
  }
  return { groups, recipes, components, shelf, dish }
}

/** Groups the merchant made required that carry a stocked choice recipe. */
function stockedRequiredGroups(built: Built): ModifierGroup[] {
  const stocked = new Set(built.recipes.filter((recipe) => recipe.modifier_option_id &&
    built.components.some((component) => component.recipe_id === recipe.id)).map((recipe) => recipe.modifier_option_id))
  return built.groups.filter((group) => group.min_select > 0 && group.options.some((option) => stocked.has(option.id)))
}

/** Every on-sale configuration of the stocked required groups. */
function configurations(groups: readonly ModifierGroup[]): string[][] {
  return groups.reduce<string[][]>((acc, group) => {
    const onSale = group.options.filter(isOptionAvailable).map((option) => option.id)
    return acc.flatMap((picked) => onSale.map((id) => [...picked, id]))
  }, [[]])
}

/** Checkout's answer: is one serving of EVERY on-sale configuration refused? */
function checkoutRefusesEveryConfiguration(built: Built, configs: readonly string[][]): boolean {
  return configs.every((ids) => findCartStockShortfalls(
    [{ menuItemId: DISH, optionIds: ids, addonIds: ids, modifierOptionIds: ids, quantity: 1 }],
    built.recipes, built.components, built.shelf, UNITS,
  ).length > 0)
}

/** The pre-change `decideAuto86`, frozen: the reference for every non-per-choice dish. */
function decideAuto86Before(
  dishes: readonly Auto86Dish[], recipes: readonly Recipe[], components: readonly RecipeComponent[],
  shelf: readonly ProducibleStock[], units: readonly InventoryUnit[], nowMs: number,
) {
  const baseRecipes = recipes.filter((recipe) => recipe.target_type === 'menu_item' && Boolean(recipe.menu_item_id))
  const disable: string[] = []
  const reEnable: string[] = []
  for (const dish of dishes) {
    const cannotBeMade = resolveProducibleUnits({ menuItemId: dish.id }, baseRecipes, components, shelf, units) === 0
    const until = dish.auto_86_snoozed_until ? Date.parse(dish.auto_86_snoozed_until) : NaN
    const snoozed = Number.isFinite(until) && until > nowMs
    if (dish.is_available) {
      if (cannotBeMade && !snoozed) disable.push(dish.id)
      continue
    }
    if (dish.auto_disabled_at && !cannotBeMade) reEnable.push(dish.id)
  }
  return { disable, reEnable }
}

describe('per-choice stock rule — agrees with checkout', () => {
  it('auto-86, the dish cap and the hand switch hide a per-choice dish exactly when checkout refuses every way to order it', async () => {
    await fc.assert(fc.asyncProperty(worldArb, async (world) => {
      const built = build(world)
      const judge = createPerChoiceJudge(built.recipes, built.components)
      fc.pre(judge.groupsOf(built.dish) !== null)

      // A stocked group with nothing on sale has no opinion: it is left out,
      // and the dish is judged on the groups that still offer something.
      const groups = stockedRequiredGroups(built).filter((group) => group.options.some(isOptionAvailable))
      const hidden = checkoutRefusesEveryConfiguration(built, configurations(groups))

      // auto-86
      const decision = decideAuto86([built.dish], built.recipes, built.components, built.shelf, UNITS, NOW)
      const expected = (() => {
        if (world.dishState === 'on') return { disable: hidden ? [DISH] : [], reEnable: [] }
        if (world.dishState === 'snoozed') return { disable: [], reEnable: [] }
        if (world.dishState === 'auto-hidden') return { disable: [], reEnable: hidden ? [] : [DISH] }
        return { disable: [], reEnable: [] }
      })()
      expect(decision).toEqual(expected)

      // the storefront / register dish cap
      mockedGraph.mockResolvedValueOnce({
        recipes: built.recipes, components: built.components, shelf: built.shelf, units: UNITS,
        namesByMenuItemId: new Map([[DISH, 'Dish']]),
        catalog: [{ id: DISH, modifier_groups: built.groups }],
        dishOptions: [{ id: DISH, modifier_groups: built.groups }],
      })
      const { dishes } = await getMenuStockAvailability('t')
      expect(dishes.get(DISH)).toBe(hidden ? 0 : undefined)

      // the hand switch's question
      const rows = world.stock.map((qty, index) => ({
        id: `ing-${index}`, name: `ing-${index}`, stock_unit_id: 'unit-pc', current_qty: qty ?? 0, is_active: true,
        counted_at: qty === null ? null : '2026-12-01T00:00:00Z',
      }))
      const blockers = findPerChoiceDishBlockers(built.dish as never, built.recipes, built.components, rows, UNITS)
      expect(blockers.length > 0).toBe(hidden)
      // and it only ever names an ingredient of one of the dish's choices
      const choiceIngredients = new Set(built.components.filter((component) => component.recipe_id !== 'r-base').map((component) => component.inventory_item_id))
      for (const blocker of blockers) expect(choiceIngredients.has(blocker.ingredientId)).toBe(true)
    }), propertyParameters())
  })
})

describe('per-choice stock rule — every other dish is unchanged', () => {
  it('decideAuto86 equals the pre-change code for every dish that is not stocked per choice', () => {
    fc.assert(fc.property(worldArb, (world) => {
      const built = build(world)
      fc.pre(createPerChoiceJudge(built.recipes, built.components).groupsOf(built.dish) === null)
      expect(decideAuto86([built.dish], built.recipes, built.components, built.shelf, UNITS, NOW))
        .toEqual(decideAuto86Before([built.dish], built.recipes, built.components, built.shelf, UNITS, NOW))
    }), propertyParameters())
  })

  it('decideAuto86 equals the pre-change code for ANY dish when no option JSON is passed', () => {
    fc.assert(fc.property(worldArb, (world) => {
      const built = build(world)
      const bare: Auto86Dish = { ...built.dish, modifier_groups: undefined }
      expect(decideAuto86([bare], built.recipes, built.components, built.shelf, UNITS, NOW))
        .toEqual(decideAuto86Before([bare], built.recipes, built.components, built.shelf, UNITS, NOW))
    }), propertyParameters())
  })

  it('a dish with a base recipe keeps its base dish cap, whatever its choices say', async () => {
    await fc.assert(fc.asyncProperty(worldArb, async (world) => {
      const built = build({ ...world, base: 'stocked', dishState: 'on' })
      mockedGraph.mockResolvedValueOnce({
        recipes: built.recipes, components: built.components, shelf: built.shelf, units: UNITS,
        namesByMenuItemId: new Map([[DISH, 'Dish']]),
        catalog: [{ id: DISH, modifier_groups: built.groups }],
        dishOptions: [{ id: DISH, modifier_groups: built.groups }],
      })
      const { dishes } = await getMenuStockAvailability('t')
      const base = resolveProducibleUnits({ menuItemId: DISH }, built.recipes.filter((recipe) => recipe.target_type === 'menu_item'), built.components, built.shelf, UNITS)
      expect(dishes.get(DISH)).toBe(base === null ? undefined : base)
    }), propertyParameters())
  })
})
