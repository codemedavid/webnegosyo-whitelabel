/**
 * @jest-environment node
 *
 * The menu lists' profit read (dish-list-profit-read.ts) over the 1000-row
 * fake (tests/fixtures/fake-supabase-tables.ts): it pages every table, prices
 * each dish's smallest size from the WHOLE recipe set, takes typed costs where
 * there is no recipe, and fails CLOSED for an account without `costs` — the
 * ₱0-cost graph such an account would otherwise build reads as 100% margins.
 */

import { fakeSupabaseTables } from '../../fixtures/fake-supabase-tables'

jest.mock('server-only', () => ({}))

const mockRpc = jest.fn()
let mockFake: ReturnType<typeof fakeSupabaseTables>

jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: (table: string) => mockFake.client.from(table), rpc: mockRpc }),
}))

const TENANT = 't1'
const stamp = { created_at: '', updated_at: '' }

const GRAM = { id: 'u_g', tenant_id: TENANT, name: 'Gram', abbreviation: 'g', dimension: 'weight', to_base_factor: 1, is_base: true, is_active: true, ...stamp }
const SUGAR = { id: 'sugar', tenant_id: TENANT, name: 'Sugar', sku: null, category: null, stock_unit_id: 'u_g', is_prep: false, image_url: null, current_qty: 0, reorder_level: 0, is_active: true, counted_at: null, ...stamp }

function recipe(id: string, menuItemId: string, extra: Record<string, unknown> = {}) {
  return {
    id, tenant_id: TENANT, target_type: 'menu_item', menu_item_id: menuItemId, variation_option_id: null, addon_id: null,
    modifier_option_id: null, prep_item_id: null, yield_quantity: null, yield_unit_id: null, notes: null, ...stamp, ...extra,
  }
}

/** `grams` of sugar on `recipeId`, split into one-gram lines so the table passes the 1000-row cap. */
function sugarLines(recipeId: string, grams: number) {
  return Array.from({ length: grams }, (_, index) => ({
    id: `${recipeId}-c${String(index).padStart(5, '0')}`, tenant_id: TENANT, recipe_id: recipeId,
    inventory_item_id: 'sugar', quantity: 1, unit_id: 'u_g', sort_order: index, ...stamp,
  }))
}

function dish(id: string, price: number, extra: Record<string, unknown> = {}) {
  return { id, tenant_id: TENANT, price, discounted_price: null, modifier_groups: null, variation_types: null, variations: null, addons: null, ...extra }
}

const LATTE_SIZES = [
  {
    id: 'size', name: 'Size', display_order: 0, min_select: 1, max_select: 1,
    options: [
      { id: 'opt-16', name: '16 oz', price_modifier: 20, display_order: 1 },
      { id: 'opt-12', name: '12 oz', price_modifier: 0, display_order: 0 },
    ],
  },
]

function seed() {
  mockFake = fakeSupabaseTables({
    inventory_units: [GRAM],
    inventory_items: [SUGAR],
    recipes: [
      recipe('r-cake', 'cake'),
      recipe('r-latte', 'latte'),
      recipe('r-latte-12', 'latte', { target_type: 'modifier_option', modifier_option_id: 'opt-12' }),
    ],
    // 1,150 lines on one recipe: an unpaged read would cost the cake at 1,000 g.
    recipe_components: [...sugarLines('r-cake', 1150), ...sugarLines('r-latte', 40), ...sugarLines('r-latte-12', 10)],
    menu_items: [
      dish('cake', 300),
      dish('latte', 110, { modifier_groups: LATTE_SIZES }),
      dish('typed-only', 80),
      dish('nothing-known', 50),
    ],
    product_costs: [
      { id: 'pc1', tenant_id: TENANT, menu_item_id: 'typed-only', cost_price: '20.00' },
      // The recipe wins over a typed cost, as in order_items_cost_snapshot.
      { id: 'pc2', tenant_id: TENANT, menu_item_id: 'cake', cost_price: '1.00' },
    ],
  })
}

const read = () => import('@/lib/inventory/dish-list-profit-read')

beforeEach(() => {
  jest.resetModules()
  mockRpc.mockReset()
  seed()
})

describe('readDishListProfits', () => {
  it('prices every dish from the whole recipe set, smallest size first', async () => {
    // ₱0.10 a gram.
    mockRpc.mockResolvedValue({ data: [{ inventory_item_id: 'sugar', unit_cost: 0.1 }], error: null })

    const profits = await (await read()).readDishListProfits({ id: TENANT, inventory_enabled: true })

    // 1,150 g × ₱0.10 = ₱115: every page of recipe_components was read.
    expect(profits?.cake).toMatchObject({ price: 300, cost: 115, profit: 185, source: 'recipe', isFrom: false })
    // 12 oz = the dish recipe (40 g) + what 12 oz adds (10 g) = ₱5, at ₱110.
    expect(profits?.latte).toMatchObject({ price: 110, cost: 5, profit: 105, isFrom: true, source: 'recipe' })
    expect(profits?.['typed-only']).toMatchObject({ price: 80, cost: 20, profit: 60, source: 'typed' })
    expect(profits).not.toHaveProperty('nothing-known')
    expect(mockFake.requests.filter((request) => request.table === 'recipe_components').length).toBeGreaterThan(1)
  })

  it('answers null — no figures at all — when the database refuses the caller costs', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied' } })

    expect(await (await read()).readDishListProfits({ id: TENANT, inventory_enabled: true })).toBeNull()
  })

  it('reads no recipes for a store without inventory, typed costs only', async () => {
    const profits = await (await read()).readDishListProfits({ id: TENANT, inventory_enabled: false })

    expect(profits).toEqual({ 'typed-only': expect.objectContaining({ cost: 20 }), cake: expect.objectContaining({ cost: 1, source: 'typed' }) })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFake.requests.some((request) => request.table === 'recipes')).toBe(false)
  })

  it('throws a failed read rather than price from part of the menu', async () => {
    mockRpc.mockResolvedValue({ data: [{ inventory_item_id: 'sugar', unit_cost: 0.1 }], error: null })
    mockFake = fakeSupabaseTables({ menu_items: [dish('cake', 300)] }, { recipes: 'statement timeout' })

    await expect((await read()).readDishListProfits({ id: TENANT, inventory_enabled: true })).rejects.toBeTruthy()
  })
})
