/**
 * What one dish earns, for the menu LIST (web menu management + the app's
 * Products list). Pure: no DB, no React.
 *
 * The owner asked to see profit without opening every dish (2026-11-26):
 * inventory already knows what each recipe costs. The rules:
 *
 * - **Smallest size.** A dish with a required choice (Size, Flavour…) can't be
 *   ordered plain, so its figure is the cheapest version: every required group
 *   at its cheapest available option, marked `isFrom` when that group offers a
 *   choice. The editor still shows every size.
 * - **Cost = the dish's cost + the picked options' costs.** The dish's cost is
 *   its recipe when that costs more than ₱0, else the typed product cost — the
 *   same order `order_items_cost_snapshot` books a sale at, so the list agrees
 *   with the Profit report. An option follows its own cost mode
 *   (`resolveOptionCostForOption`), as in the editor.
 * - **Price = what the customer pays**: the sale price when it is below the
 *   price (as the editor reads it), plus the picked options' price modifiers.
 * - **No cost known = no figure (`null`), never ₱0.** ₱0 would read as a 100%
 *   margin. Same for a price of ₱0 or less: a margin of nothing is not shown.
 */

import { resolveOptionCostForOption } from '@/lib/inventory/cost-mode'
import { isOptionAvailable, normalizeModifierGroups } from '@/lib/modifier-groups'

/** A dish's groups as `normalizeModifierGroups` returns them. */
type ModifierGroup = ReturnType<typeof normalizeModifierGroups>[number]
type ModifierOption = ModifierGroup['options'][number]

export interface DishListProfit {
  /** What the customer pays for the smallest version, in pesos. */
  price: number
  /** What that version costs, in pesos (> 0). */
  cost: number
  profit: number
  marginPercent: number
  /** The dish has a required choice with more than one option: "from". */
  isFrom: boolean
  /** Where the dish's own cost came from. */
  source: 'recipe' | 'typed'
}

export interface DishListProfitInput {
  price: number
  discountedPrice: number | null | undefined
  /** `normalizeModifierGroups(item)`: unified groups or the legacy shapes. */
  groups: readonly ModifierGroup[]
  /** Cost of the dish recipe; null = no recipe or it could not be costed. */
  baseRecipeCost: number | null
  /** Recipe cost per option id (modifier and variation options alike). */
  optionRecipeCosts: Readonly<Record<string, number>>
  /** The typed product cost (`product_costs.cost_price`); null = none. */
  typedCost: number | null
}

/** Margin tones the editor uses (dish-basics-section, modifier-option-row). */
export const MARGIN_GOOD_PERCENT = 60
export const MARGIN_OK_PERCENT = 30

export type MarginTone = 'good' | 'ok' | 'low'

export function marginTone(marginPercent: number): MarginTone {
  if (marginPercent >= MARGIN_GOOD_PERCENT) return 'good'
  if (marginPercent >= MARGIN_OK_PERCENT) return 'ok'
  return 'low'
}

const round2 = (value: number): number => Math.round(value * 100) / 100

const isPositive = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** A group the customer must pick from: required, and not an add-on (quantity) group. */
function isRequiredChoice(group: ModifierGroup): boolean {
  return group.selection_mode !== 'quantity' && (group.min_select ?? 0) >= 1
}

/**
 * The cheapest option a customer can pick in a required group. Hidden or sold
 * out options are skipped unless nothing else is left (the dish then shows the
 * cheapest anyway rather than nothing). Ties keep the group's display order.
 */
function cheapestOption(group: ModifierGroup): ModifierOption | null {
  const open = group.options.filter(isOptionAvailable)
  const pool = open.length > 0 ? open : group.options
  let best: ModifierOption | null = null
  for (const option of pool) {
    const modifier = Number(option.price_modifier) || 0
    if (best === null || modifier < (Number(best.price_modifier) || 0)) best = option
  }
  return best
}

export function dishListProfit(input: DishListProfitInput): DishListProfit | null {
  const price = Number(input.price)
  const sale = input.discountedPrice === null || input.discountedPrice === undefined ? NaN : Number(input.discountedPrice)
  const basePrice = Number.isFinite(sale) && sale < price ? sale : price

  const baseSource: DishListProfit['source'] | null = isPositive(input.baseRecipeCost)
    ? 'recipe'
    : isPositive(input.typedCost)
      ? 'typed'
      : null
  const baseCost = baseSource === 'recipe' ? input.baseRecipeCost! : baseSource === 'typed' ? input.typedCost! : 0

  let totalPrice = Number.isFinite(basePrice) ? basePrice : 0
  let totalCost = baseCost
  let hasOptionRecipe = false
  let isFrom = false

  for (const group of input.groups) {
    if (!isRequiredChoice(group) || group.options.length === 0) continue
    if (group.options.length > 1) isFrom = true
    const option = cheapestOption(group)
    if (!option) continue
    // A required group with max > 1 still needs only `min_select` picks; the
    // cheapest one stands in for each (a floor, which is what "from" means).
    const picks = Math.max(1, group.min_select)
    const recipeCost = input.optionRecipeCosts[option.id]
    const optionCost = resolveOptionCostForOption(option, recipeCost)
    if (recipeCost !== undefined && optionCost === recipeCost && recipeCost > 0) hasOptionRecipe = true
    totalPrice += picks * (Number(option.price_modifier) || 0)
    totalCost += picks * (Number.isFinite(optionCost) ? optionCost : 0)
  }

  if (!(totalPrice > 0) || !(totalCost > 0)) return null

  const profit = round2(totalPrice - totalCost)
  return {
    price: round2(totalPrice),
    cost: round2(totalCost),
    profit,
    marginPercent: (profit / totalPrice) * 100,
    isFrom,
    source: baseSource ?? (hasOptionRecipe ? 'recipe' : 'typed'),
  }
}
