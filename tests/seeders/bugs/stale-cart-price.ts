/**
 * Seed: a cafe menu as it stands TODAY, and carts saved before three changes.
 *
 * Reproduces "the customer is charged an old, higher price": the server used
 * to accept any submitted line price at or above its own, so a cart saved
 * before a price drop kept the old price at checkout.
 *
 *  1. Burger Meal's linked "Add a Coke" option: Coke dropped from ₱60 to ₱45.
 *  2. Burger Meal's "Cheese +₱20" add-on was removed from the dish.
 *  3. Iced Latte went on sale: ₱150 list, ₱120 sale.
 *
 * Plain rows with fixed ids, no database: tests price them directly.
 */
import type { LinkedModifierItem } from '@/lib/order-line-modifier-pricing'
import type { PriceableOrderLine, PriceOrderLinesContext, StoreMenuItemRow } from '@/lib/checkout/price-order-lines'

export const BURGER_MEAL_ID = 'seed-item-burger-meal'
export const COKE_ID = 'seed-item-coke'
export const ICED_LATTE_ID = 'seed-item-iced-latte'

/** Burger Meal today: ₱199, add-ons "Add a Coke" (linked) and Fries +₱35. Cheese is gone. */
const burgerMeal: StoreMenuItemRow = {
  id: BURGER_MEAL_ID,
  name: 'Burger Meal',
  price: 199,
  discounted_price: null,
  is_available: true,
  modifier_groups: [
    {
      id: 'seed-g-extras',
      name: 'Extras',
      selection_mode: 'quantity',
      display_order: 0,
      min_select: 0,
      max_select: null,
      options: [
        { id: 'seed-a-coke', name: '', price_modifier: 0, display_order: 0, menu_item_id: COKE_ID },
        { id: 'seed-a-fries', name: 'Fries', price_modifier: 35, display_order: 1 },
      ],
    },
  ],
} as StoreMenuItemRow

const icedLatte: StoreMenuItemRow = {
  id: ICED_LATTE_ID,
  name: 'Iced Latte',
  price: 150,
  discounted_price: 120,
  is_available: true,
} as StoreMenuItemRow

const coke: LinkedModifierItem = { id: COKE_ID, name: 'Coke', price: 45, discounted_price: null }

export function seedStaleCartMenu(): PriceOrderLinesContext {
  return {
    storeItems: new Map([
      [BURGER_MEAL_ID, burgerMeal],
      [ICED_LATTE_ID, icedLatte],
    ]),
    branchOverrides: new Map(),
    outletId: null,
    linkedItems: new Map([[COKE_ID, coke]]),
  }
}

/** Carts saved before the changes, each with the price the browser still holds. */
export const STALE_CART_LINES = {
  /** ₱199 + Coke at the old ₱60. Today: ₱199 + ₱45 = ₱244. */
  burgerWithOldCoke: {
    menu_item_id: BURGER_MEAL_ID,
    menu_item_name: 'Burger Meal',
    price: 259,
    quantity: 1,
    subtotal: 259,
    addon_ids: ['seed-a-coke'],
    addons: ['Coke'],
  },
  /** ₱199 + Cheese ₱20 (removed) + Fries ₱35, two of them. Today: ₱234 each. */
  burgerWithRemovedCheese: {
    menu_item_id: BURGER_MEAL_ID,
    menu_item_name: 'Burger Meal',
    price: 254,
    quantity: 2,
    subtotal: 508,
    addon_ids: ['seed-a-cheese', 'seed-a-fries'],
    addons: ['Cheese', 'Fries'],
  },
  /** Saved at list price ₱150 before the sale. Today: ₱120. */
  latteBeforeSale: {
    menu_item_id: ICED_LATTE_ID,
    menu_item_name: 'Iced Latte',
    price: 150,
    quantity: 3,
    subtotal: 450,
  },
} satisfies Record<string, PriceableOrderLine>
