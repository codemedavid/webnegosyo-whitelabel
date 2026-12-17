/**
 * Every dish's profit for the menu lists — web menu management and the app's
 * Products list (`GET /api/menu/dish-profits`). Server only; the arithmetic is
 * `dish-list-profit.ts`.
 *
 * Runs as the caller (cookie session, or the app's Bearer inside
 * `withRequestBearer`), so RLS decides what is read: an account without `costs`
 * gets no ingredient prices (42501 → `null` here) and no typed costs (the
 * `product_costs` SELECT policy needs `costs`), so it can never be shown a ₱0
 * cost as a 100% margin. Callers still check `costs` before calling.
 *
 * Typed costs come from the platform `product_costs` table, the one the order
 * cost snapshot reads (`order_items_cost_snapshot`). A Convex store's typed
 * costs live in its Convex deployment and are not read here; its recipe costs
 * (platform inventory) are.
 */

import 'server-only'

import { normalizeModifierGroups } from '@/lib/modifier-groups'
import { getTenantDishCostBreakdowns, readTenantTable, type TableReader } from '@/lib/inventory/costing-service'
import { dishListProfit, type DishListProfit } from '@/lib/inventory/dish-list-profit'
import { createClient } from '@/lib/supabase/server'

export type DishListProfits = Record<string, DishListProfit>

/** The columns read below: a price plus the choice JSON `normalizeModifierGroups` reads. */
type DishPriceRow = Parameters<typeof normalizeModifierGroups>[0] & {
  id: string
  price: number
  discounted_price: number | null
}

interface TypedCostRow {
  id: string
  menu_item_id: string
  cost_price: number | string | null
}

export interface DishListProfitTenant {
  id: string
  /** Recipes are only read for a store that tracks inventory. */
  inventory_enabled?: boolean | null
}

/**
 * Profit per menu item id; a dish with no known cost is absent. `null` when
 * the caller may not see costs. Throws on a failed read (the page decides how
 * to degrade — a list without figures, never figures from a partial read).
 */
export async function readDishListProfits(tenant: DishListProfitTenant): Promise<DishListProfits | null> {
  const client = (await createClient()) as unknown as TableReader

  const [breakdowns, dishes, typedCosts] = await Promise.all([
    tenant.inventory_enabled ? getTenantDishCostBreakdowns(tenant.id) : Promise.resolve(new Map()),
    readTenantTable<DishPriceRow>(
      client,
      'menu_items',
      'id, price, discounted_price, modifier_groups, variation_types, variations, addons',
      tenant.id,
    ),
    readTenantTable<TypedCostRow>(client, 'product_costs', 'id, menu_item_id, cost_price', tenant.id),
  ])
  if (breakdowns === null) return null

  const typedByDish = new Map<string, number>()
  for (const row of typedCosts) {
    const cost = Number(row.cost_price)
    if (Number.isFinite(cost)) typedByDish.set(row.menu_item_id, cost)
  }

  const profits: DishListProfits = {}
  for (const dish of dishes) {
    const breakdown = breakdowns.get(dish.id)
    const profit = dishListProfit({
      price: dish.price,
      discountedPrice: dish.discounted_price,
      groups: normalizeModifierGroups(dish),
      baseRecipeCost: breakdown?.baseCost ?? null,
      optionRecipeCosts: breakdown ? { ...breakdown.variationOptionCosts, ...breakdown.modifierOptionCosts } : {},
      typedCost: typedByDish.get(dish.id) ?? null,
    })
    if (profit) profits[dish.id] = profit
  }
  return profits
}
