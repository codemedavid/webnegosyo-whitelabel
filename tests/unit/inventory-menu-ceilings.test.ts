/**
 * Every dish's producible ceiling, in one read, for the storefront.
 *
 * The stepper cap needs a ceiling per dish, not per cart. This is that read —
 * and it is deliberately the SAME read the checkout guard runs
 * (`stock-graph-read.ts`), so the number a customer is shown and the number
 * they are refused by cannot drift apart.
 *
 * Untracked dishes are ABSENT from the result rather than present with some
 * sentinel. A ceiling map that answers "no entry" for both "unlimited" and
 * "unknown" is the only shape that cannot be misread as zero by a caller that
 * forgets to check.
 */

import { getMenuStockAvailability, getMenuStockCeilings } from '@/lib/inventory/menu-ceilings'

const from = jest.fn()
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: (...a: unknown[]) => from(...a) }),
}))

function table(data: unknown, error: unknown = null) {
  const chain: Record<string, unknown> = {
    then: (resolve: (v: unknown) => void) => resolve({ data, error }),
    maybeSingle: () => Promise.resolve({ data: Array.isArray(data) ? data[0] : data, error }),
  }
  for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit', 'range']) {
    chain[method] = () => chain
  }
  return chain
}

const GRAM = { id: 'unit-gram', name: 'Gram', abbreviation: 'g', dimension: 'weight', to_base_factor: 1 }
const PIZZA_RECIPE = { id: 'r-pizza', target_type: 'menu_item', menu_item_id: 'm-pizza' }
const PIZZA_COMPONENT = {
  recipe_id: 'r-pizza', inventory_item_id: 'ing-flour', quantity: 200, unit_id: 'unit-gram',
}
const FLOUR = {
  id: 'ing-flour', name: 'Flour', stock_unit_id: 'unit-gram', current_qty: 1000, is_active: true, counted_at: '2026-10-01T00:00:00Z',
}

interface WireOptions {
  tenant?: unknown
  recipes?: unknown[]
  components?: unknown[]
  items?: unknown[]
  branchStock?: unknown[]
  menuItems?: unknown[]
  error?: unknown
}

function wire(options: WireOptions = {}) {
  const tables: Record<string, unknown> = {
    tenants: table(options.tenant ?? { inventory_enabled: true }, options.error),
    recipes: table(options.recipes ?? [PIZZA_RECIPE], options.error),
    recipe_components: table(options.components ?? [PIZZA_COMPONENT], options.error),
    inventory_items: table(options.items ?? [FLOUR], options.error),
    inventory_units: table([GRAM], options.error),
    inventory_stock: table(options.branchStock ?? [], options.error),
    menu_items: table(options.menuItems ?? [{ id: 'm-pizza', name: 'Margherita' }], options.error),
  }
  from.mockImplementation((name: string) => tables[name] ?? table([]))
}

beforeEach(() => jest.clearAllMocks())

describe('getMenuStockCeilings', () => {
  it('reports how many of each tracked dish the shelf can make', async () => {
    wire() // 1000 g of flour, 200 g per pizza.

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.get('m-pizza')).toBe(5)
  })

  it('leaves an untracked dish out of the map entirely', async () => {
    wire()

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.has('m-uncosted')).toBe(false)
  })

  it('reports zero for a dish whose ingredient is exhausted', async () => {
    wire({ items: [{ ...FLOUR, current_qty: 0 }] })

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.get('m-pizza')).toBe(0)
  })

  it('is empty when the tenant has not turned inventory on', async () => {
    wire({ tenant: { inventory_enabled: false } })

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.size).toBe(0)
    expect(from).not.toHaveBeenCalledWith('recipes')
  })

  it('is empty when the read fails — no ceiling beats a wrong ceiling', async () => {
    wire({ error: { message: 'boom' } })

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.size).toBe(0)
  })

  it('does not let an addon or prep recipe put a ceiling on a dish', async () => {
    // Only a base recipe constrains, matching auto-86: an ingredient used
    // solely by an addon leaves the dish sellable in its other configurations.
    wire({
      recipes: [{ id: 'r-addon', target_type: 'addon', menu_item_id: 'm-pizza' }],
      components: [{ ...PIZZA_COMPONENT, recipe_id: 'r-addon' }],
    })

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.has('m-pizza')).toBe(false)
  })

  it('ignores a base recipe attached to no dish', async () => {
    wire({ recipes: [{ id: 'r-orphan', target_type: 'menu_item', menu_item_id: null }] })

    const ceilings = await getMenuStockCeilings('t1')

    expect(ceilings.size).toBe(0)
  })

  it('uses the branch’s own shelf when a branch is named', async () => {
    wire({
      branchStock: [
        { inventory_item_id: 'ing-flour', outlet_id: 'branch-1', current_qty: 400, counted_at: '2026-10-01T00:00:00Z' },
      ],
    })

    const ceilings = await getMenuStockCeilings('t1', 'branch-1')

    expect(ceilings.get('m-pizza')).toBe(2)
  })
})

describe('getMenuStockAvailability — per-option ceilings', () => {
  // Pizza 200 g flour; "Extra cheese" option 100 g cheese; "Truffle" simple-stock option with a leftover recipe.
  const CHEESE = { id: 'ing-cheese', name: 'Cheese', stock_unit_id: 'unit-gram', current_qty: 250, is_active: true, counted_at: '2026-10-01T00:00:00Z' }
  const OPTION_RECIPES = [
    PIZZA_RECIPE,
    { id: 'r-cheese', target_type: 'modifier_option', menu_item_id: 'm-pizza', modifier_option_id: 'opt-cheese' },
    { id: 'r-truffle', target_type: 'modifier_option', menu_item_id: 'm-pizza', modifier_option_id: 'opt-truffle' },
  ]
  const OPTION_COMPONENTS = [
    PIZZA_COMPONENT,
    { recipe_id: 'r-cheese', inventory_item_id: 'ing-cheese', quantity: 100, unit_id: 'unit-gram' },
    { recipe_id: 'r-truffle', inventory_item_id: 'ing-cheese', quantity: 999, unit_id: 'unit-gram' },
  ]
  const PIZZA_WITH_OPTIONS = {
    id: 'm-pizza', name: 'Margherita',
    modifier_groups: [{ id: 'g', name: 'Extras', min_select: 0, max_select: null, display_order: 0, options: [
      { id: 'opt-cheese', name: 'Extra cheese', price_modifier: 30, display_order: 0 },
      { id: 'opt-truffle', name: 'Truffle', price_modifier: 90, display_order: 1, stock_mode: 'simple', stock_qty: 3 },
    ] }],
  }
  const wireOptions = (cheese: number, branchStock: unknown[] = []) => wire({
    recipes: OPTION_RECIPES,
    components: OPTION_COMPONENTS,
    items: [FLOUR, { ...CHEESE, current_qty: cheese }],
    menuItems: [PIZZA_WITH_OPTIONS],
    branchStock,
  })

  it('reports how many of the dish the shelf can make with each recipe option', async () => {
    wireOptions(250) // cheese for 2 extra-cheese pizzas, flour for 5

    const { dishes, options } = await getMenuStockAvailability('t1')

    expect(dishes.get('m-pizza')).toBe(5)
    expect(options.get('m-pizza')?.get('opt-cheese')).toBe(2)
  })

  it('reads zero for an option whose ingredient is exhausted while the dish stays on sale', async () => {
    wireOptions(0)

    const { dishes, options } = await getMenuStockAvailability('t1')

    expect(dishes.get('m-pizza')).toBe(5)
    expect(options.get('m-pizza')?.get('opt-cheese')).toBe(0)
  })

  it('leaves out an option counted with simple stock — its own counter decides', async () => {
    wireOptions(0)

    const { options } = await getMenuStockAvailability('t1')

    expect(options.get('m-pizza')?.has('opt-truffle')).toBe(false)
  })

  it('treats a branch with no row for the option ingredient as unknown, not sold out', async () => {
    wireOptions(0, [{ inventory_item_id: 'ing-flour', outlet_id: 'branch-1', current_qty: 400, counted_at: '2026-10-01T00:00:00Z' }])

    const { options } = await getMenuStockAvailability('t1', 'branch-1')

    expect(options.get('m-pizza')?.has('opt-cheese') ?? false).toBe(false)
  })

  it('is empty when the tenant has not turned inventory on', async () => {
    wire({ tenant: { inventory_enabled: false } })

    const { dishes, options } = await getMenuStockAvailability('t1')

    expect(dishes.size).toBe(0)
    expect(options.size).toBe(0)
  })
})

describe('getMenuStockAvailability — a dish stocked per size (no base recipe)', () => {
  const SIZE_GROUP = (minSelect = 1) => ({
    id: 'g-size', name: 'Size', display_order: 0, min_select: minSelect, max_select: 1,
    options: [{ id: 'o-16', name: '16 oz', price_modifier: 0, display_order: 0 }, { id: 'o-22', name: '22 oz', price_modifier: 0, display_order: 1 }],
  })
  const recipes = [
    { id: 'r-16', target_type: 'modifier_option', menu_item_id: 'm-brown', modifier_option_id: 'o-16' },
    { id: 'r-22', target_type: 'modifier_option', menu_item_id: 'm-brown', modifier_option_id: 'o-22' },
  ]
  const components = [
    { recipe_id: 'r-16', inventory_item_id: 'ing-flour', quantity: 120, unit_id: 'unit-gram' },
    { recipe_id: 'r-22', inventory_item_id: 'ing-flour', quantity: 165, unit_id: 'unit-gram' },
  ]
  const brown = (minSelect = 1) => [{ id: 'm-brown', name: 'Brown Coffee', modifier_groups: [SIZE_GROUP(minSelect)] }]

  it('is sold out (0) when no size can be made, each size 0 too', async () => {
    wire({ recipes, components, items: [{ ...FLOUR, current_qty: 100 }], menuItems: brown() })

    const { dishes, options } = await getMenuStockAvailability('t1')

    expect(dishes.get('m-brown')).toBe(0)
    expect(Object.fromEntries(options.get('m-brown') ?? [])).toEqual({ 'o-16': 0, 'o-22': 0 })
  })

  it('has no dish number while a size can be made: each size keeps its own count', async () => {
    wire({ recipes, components, items: [{ ...FLOUR, current_qty: 130 }], menuItems: brown() })

    const { dishes, options } = await getMenuStockAvailability('t1')

    expect(dishes.has('m-brown')).toBe(false)
    expect(Object.fromEntries(options.get('m-brown') ?? [])).toEqual({ 'o-16': 1, 'o-22': 0 })
  })

  it('puts no cap on a dish whose size recipes sit in an optional group', async () => {
    wire({ recipes, components, items: [{ ...FLOUR, current_qty: 0 }], menuItems: brown(0) })

    const { dishes } = await getMenuStockAvailability('t1')

    expect(dishes.has('m-brown')).toBe(false)
  })

  it('puts no cap on a snoozed ("sell anyway") dish', async () => {
    wire({
      recipes, components, items: [{ ...FLOUR, current_qty: 0 }],
      menuItems: [{ ...brown()[0], auto_86_snoozed_until: '2999-01-01T00:00:00Z' }],
    })

    const { dishes } = await getMenuStockAvailability('t1')

    expect(dishes.has('m-brown')).toBe(false)
  })

  it('sees a dish set up with legacy grouped variations the same way', async () => {
    const legacy = [{
      id: 'm-brown', name: 'Brown Coffee', modifier_groups: null,
      variation_types: [{ id: 'vt-size', name: 'Size', is_required: true, display_order: 0, options: [
        { id: 'o-16', name: '16 oz', price_modifier: 0, is_default: true, display_order: 0 },
        { id: 'o-22', name: '22 oz', price_modifier: 0, is_default: false, display_order: 1 },
      ] }],
    }]
    wire({ recipes, components, items: [{ ...FLOUR, current_qty: 0 }], menuItems: legacy })

    const { dishes } = await getMenuStockAvailability('t1')

    expect(dishes.get('m-brown')).toBe(0)
  })
})
