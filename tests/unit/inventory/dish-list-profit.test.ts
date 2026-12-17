/**
 * The menu list's profit figure (dish-list-profit.ts): smallest size, recipe
 * cost else typed cost (the order cost snapshot's order), the price the
 * customer pays, and NO figure — never ₱0 — when nothing is known.
 */

import { dishListProfit, marginTone, type DishListProfitInput } from '@/lib/inventory/dish-list-profit'
import type { ModifierGroup, ModifierOption } from '@/types/database'

function option(id: string, priceModifier: number, extra: Partial<ModifierOption> = {}): ModifierOption {
  return { id, name: id, price_modifier: priceModifier, display_order: 0, ...extra }
}

function sizes(options: ModifierOption[], extra: Partial<ModifierGroup> = {}): ModifierGroup {
  return { id: 'size', name: 'Size', display_order: 0, min_select: 1, max_select: 1, options, ...extra }
}

function input(overrides: Partial<DishListProfitInput> = {}): DishListProfitInput {
  return {
    price: 120,
    discountedPrice: null,
    groups: [],
    baseRecipeCost: null,
    optionRecipeCosts: {},
    typedCost: null,
    ...overrides,
  }
}

describe('dishListProfit', () => {
  it('prices a plain dish from its recipe', () => {
    expect(dishListProfit(input({ baseRecipeCost: 42 }))).toEqual({
      price: 120,
      cost: 42,
      profit: 78,
      marginPercent: 65,
      isFrom: false,
      source: 'recipe',
    })
  })

  it('falls back to the typed cost when the dish has no recipe', () => {
    expect(dishListProfit(input({ typedCost: 30 }))).toMatchObject({ cost: 30, profit: 90, source: 'typed' })
  })

  it('takes the recipe over the typed cost, like order_items_cost_snapshot', () => {
    expect(dishListProfit(input({ baseRecipeCost: 42, typedCost: 30 }))).toMatchObject({ cost: 42, source: 'recipe' })
  })

  it('takes the typed cost when the recipe costs ₱0 (unpriced ingredients), like the snapshot', () => {
    expect(dishListProfit(input({ baseRecipeCost: 0, typedCost: 30 }))).toMatchObject({ cost: 30, source: 'typed' })
  })

  it('shows nothing when no cost is known — never a 100% margin', () => {
    expect(dishListProfit(input())).toBeNull()
    expect(dishListProfit(input({ baseRecipeCost: 0, typedCost: 0 }))).toBeNull()
  })

  it('shows nothing for a dish that sells for ₱0', () => {
    expect(dishListProfit(input({ price: 0, baseRecipeCost: 10 }))).toBeNull()
  })

  it('uses the sale price when it is below the price', () => {
    expect(dishListProfit(input({ discountedPrice: 100, baseRecipeCost: 40 }))).toMatchObject({ price: 100, profit: 60 })
    // A "sale" at or above the price is not a sale (the editor reads it the same way).
    expect(dishListProfit(input({ discountedPrice: 150, baseRecipeCost: 40 }))).toMatchObject({ price: 120 })
  })

  it('keeps a loss visible', () => {
    expect(dishListProfit(input({ baseRecipeCost: 150 }))).toMatchObject({ profit: -30, marginPercent: -25 })
  })

  describe('sizes: the smallest version', () => {
    const groups = [sizes([option('large', 40), option('small', 0), option('medium', 20)])]

    it('prices the cheapest size, adding its own recipe cost, and says "from"', () => {
      const profit = dishListProfit(
        input({ groups, baseRecipeCost: 30, optionRecipeCosts: { small: 5, medium: 12, large: 20 } }),
      )
      expect(profit).toMatchObject({ price: 120, cost: 35, profit: 85, isFrom: true, source: 'recipe' })
    })

    it('adds the smallest size price when the dish price is a starting point of ₱0', () => {
      const profit = dishListProfit(
        input({ price: 0, groups: [sizes([option('12oz', 95), option('16oz', 115)])], optionRecipeCosts: { '12oz': 30 } }),
      )
      expect(profit).toMatchObject({ price: 95, cost: 30, profit: 65, isFrom: true, source: 'recipe' })
    })

    it('skips a sold-out size while another is open', () => {
      const profit = dishListProfit(
        input({ groups: [sizes([option('small', 0, { is_available: false }), option('medium', 20)])], baseRecipeCost: 30 }),
      )
      expect(profit).toMatchObject({ price: 140 })
    })

    it('honours a size priced by hand (simple cost mode) over its recipe', () => {
      const profit = dishListProfit(
        input({
          groups: [sizes([option('small', 0, { cost_mode: 'simple', manual_cost: 8 }), option('large', 30)])],
          baseRecipeCost: 30,
          optionRecipeCosts: { small: 50 },
        }),
      )
      expect(profit).toMatchObject({ cost: 38 })
    })

    it('ignores optional groups and add-ons: the plain order has none', () => {
      const extras: ModifierGroup = {
        id: 'extras',
        name: 'Extras',
        display_order: 1,
        min_select: 0,
        max_select: null,
        selection_mode: 'quantity',
        options: [option('cheese', 15)],
      }
      expect(dishListProfit(input({ groups: [extras], baseRecipeCost: 40 }))).toMatchObject({ price: 120, isFrom: false })
    })

    it('is not "from" when the required group has a single option', () => {
      expect(dishListProfit(input({ groups: [sizes([option('regular', 0)])], baseRecipeCost: 40 }))).toMatchObject({
        isFrom: false,
      })
    })
  })
})

describe('marginTone', () => {
  it('uses the editor thresholds: 60% good, 30% fair', () => {
    expect(marginTone(60)).toBe('good')
    expect(marginTone(59.9)).toBe('ok')
    expect(marginTone(30)).toBe('ok')
    expect(marginTone(29.9)).toBe('low')
    expect(marginTone(-5)).toBe('low')
  })
})
