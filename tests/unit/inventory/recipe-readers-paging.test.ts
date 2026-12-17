/**
 * Both "does this dish have a recipe?" readers page past PostgREST's 1000-row
 * cap. Per-size recipes multiply component rows (a coffee with 2 sizes × 5
 * ingredients is 10 rows), so a store with a full menu crosses 1000 quickly,
 * and a cut-off read reported finished dishes as "No recipe yet" / "Not linked".
 */

import { fakeSupabaseTables } from '../../fixtures/fake-supabase-tables'

const TENANT = 't1'
let client: unknown
jest.mock('@/lib/supabase/server', () => ({ createClient: async () => client }))

import { getRecipeCoverage } from '@/lib/inventory/recipe-coverage-read'
import { getLinkedMenuItemIds } from '@/lib/inventory/recipe-link-read'

const sizeGroup = (dish: number) => ({
  id: `g-${dish}`, name: 'Size', min_select: 1, max_select: 1, display_order: 0,
  options: [{ id: `o-${dish}`, name: '16 oz', price_modifier: 0, display_order: 0 }],
})

/** 300 dishes stocked per size, 5 ingredient lines each: 1500 component rows. */
function store() {
  const dishes = Array.from({ length: 300 }, (_, i) => ({
    id: `m-${String(i).padStart(3, '0')}`, tenant_id: TENANT, name: `Drink ${i}`, modifier_groups: [sizeGroup(i)],
  }))
  const recipes = dishes.map((dish, i) => ({
    id: `r-${String(i).padStart(3, '0')}`, tenant_id: TENANT, target_type: 'modifier_option',
    menu_item_id: dish.id, modifier_option_id: `o-${i}`, variation_option_id: null, addon_id: null,
  }))
  const components = recipes.flatMap((recipe) => Array.from({ length: 5 }, (_, n) => ({
    id: `${recipe.id}-c${n}`, tenant_id: TENANT, recipe_id: recipe.id, inventory_item_id: `ing-${n}`,
  })))
  return { dishes, recipes, components }
}

describe('recipe coverage reader', () => {
  it('reads every component row, so the last dishes are not reported as "No recipe yet"', async () => {
    const { dishes, recipes, components } = store()
    const fake = fakeSupabaseTables({ menu_items: dishes, recipes, recipe_components: components })
    client = fake.client

    const result = await getRecipeCoverage(TENANT)

    expect(result.loadFailed).toBe(false)
    expect(result.recipeComponents).toHaveLength(1500)
    expect(result.coverageRows.filter((row) => row.hasRecipe)).toHaveLength(300)
    // Two pages of components: the cap really was crossed.
    expect(fake.requests.filter((request) => request.table === 'recipe_components').length).toBeGreaterThan(1)
  })
})

describe('menu badge reader', () => {
  /**
   * A stand-in for the one embedded select (the shared fake cannot embed):
   * it answers like PostgREST, at most 1000 rows per request.
   */
  function embeddingClient() {
    const { dishes, recipes, components } = store()
    const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]))
    const joined = components.map((component) => ({ id: component.id, recipes: byId.get(component.recipe_id) }))
    const inRequests: number[] = []
    const query = (table: string) => {
      let rows: { id: string }[] = table === 'recipe_components' ? joined : dishes
      let window = [0, Infinity]
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => { rows = [...rows].sort((a, b) => a.id.localeCompare(b.id)); return builder },
        in: (_column: string, ids: string[]) => { inRequests.push(ids.length); rows = rows.filter((row) => ids.includes(row.id)); return builder },
        range: (from: number, to: number) => { window = [from, to]; return builder },
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: rows.slice(window[0], Math.min(window[1] + 1, window[0] + 1000)), error: null }),
      }
      return builder
    }
    return { client: { from: query }, inRequests }
  }

  it('reads every component row and asks for dishes in small batches', async () => {
    const fake = embeddingClient()
    client = fake.client

    const { linkedMenuItemIds } = await getLinkedMenuItemIds(TENANT)

    expect(linkedMenuItemIds).toHaveLength(300)
    expect(Math.max(...fake.inRequests)).toBeLessThanOrEqual(100)
  })
})
