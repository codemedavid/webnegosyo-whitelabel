/**
 * Server-side pricing of every line in a checkout, in one pass.
 *
 * Each line is held to the price the storefront showed for it: the dish's
 * effective (sale-aware) price at the chosen branch, plus what its options and
 * add-ons are worth according to the dish's OWN JSON. That is the charge: the
 * browser's price never sets it; its subtotal is never used; the dish name stored is the
 * menu's, so a cheap dish cannot be sent to the kitchen under a dear name.
 *
 * Pure: the caller loads the rows. Returns new line objects, never mutates.
 */

import { resolveOrderLinePrice, type StoreMenuItemPricing } from '@/lib/order-line-price-floor'
import {
  priceLineModifiers,
  unavailablePickMessage,
  withTextSelectionIds,
  type LinkedModifierItem,
  type ModifierCatalogSource,
  type ModifierSelectionLine,
  type OrderLineAddonDetail,
} from '@/lib/order-line-modifier-pricing'
import {
  findOutletMenuOverride,
  resolveItemForOutlet,
  type OutletMenuIndex,
} from '@/lib/outlets/outlet-menu-overrides'
import { priceBundleOrderLines, type CheckoutBundle } from './price-bundle-lines'

/** Every `menu_items` column line pricing reads. */
export const MENU_ITEM_PRICING_SELECT =
  'id, name, category_id, price, discounted_price, is_available, modifier_groups, variation_types, variations, addons'

export type StoreMenuItemRow = StoreMenuItemPricing & ModifierCatalogSource & { name?: string | null; category_id?: string | null }

export interface PriceableOrderLine extends ModifierSelectionLine {
  menu_item_id: string
  menu_item_name: string
  price: number
  quantity: number
  subtotal: number
  isBundleItem?: boolean
  bundleId?: string
  bundleName?: string
  slotName?: string
  bundleCartId?: string
  bundleSlotId?: string
  bundleQuantity?: number
  /** Set by the server from the dish's JSON; any value the browser sent is replaced. */
  addon_details?: OrderLineAddonDetail[]
}

export interface PriceOrderLinesContext {
  /** The cart's dishes, with any category default add-ons already merged in (see load-line-pricing). */
  storeItems: ReadonlyMap<string, StoreMenuItemRow>
  /** Overrides for the cart's dishes AND the dishes their linked options point at. */
  branchOverrides: OutletMenuIndex
  outletId: string | null
  /** Store-wide rows of the linked dishes; priced here at the branch's price. */
  linkedItems: ReadonlyMap<string, LinkedModifierItem>
  bundles?: ReadonlyMap<string, CheckoutBundle>
}

export type PriceOrderLinesResult<T> =
  | { ok: true; lines: T[]; itemsSubtotal: number }
  | { ok: false; error: string }

const round = (value: number): number => Math.round(value * 100) / 100

function reportSelectionGaps(line: PriceableOrderLine, unknownIds: string[], unpricedLabels: string[]): void {
  if (unknownIds.length === 0 && unpricedLabels.length === 0) return
  // Not a refusal: a stale cart after a menu edit produces exactly this. The
  // log is how a merchant dispute ("I was charged for X") gets answered.
  console.warn('[createOrderAction] Line selections not on the dish', {
    menuItemId: line.menu_item_id,
    unknownIds,
    unpricedLabels,
  })
}

/**
 * The linked dishes as the chosen branch sells them, resolved by the same
 * override rule the app catalog's `linkedItemsAtBranch` uses. An UNLISTED
 * linked dish keeps its (branch-resolved) price instead of vanishing: the
 * catalog shows its option as unavailable, so only a forged claim can name it,
 * and a forged claim must pay rather than get it free.
 */
function linkedItemsAtOutlet(context: PriceOrderLinesContext): ReadonlyMap<string, LinkedModifierItem> {
  if (!context.outletId) return context.linkedItems
  return new Map(
    [...context.linkedItems].map(([id, item]) => [
      id,
      resolveItemForOutlet(item, findOutletMenuOverride(context.branchOverrides, context.outletId, id)),
    ])
  )
}

export function priceOrderLines<T extends PriceableOrderLine>(
  lines: readonly T[],
  storeContext: PriceOrderLinesContext
): PriceOrderLinesResult<T> {
  const context: PriceOrderLinesContext = { ...storeContext, linkedItems: linkedItemsAtOutlet(storeContext) }
  const priced: T[] = []

  for (const line of lines) {
    if (line.isBundleItem) continue
    const storeItem = context.storeItems.get(line.menu_item_id)
    const modifiers = storeItem ? priceLineModifiers(line, storeItem, context.linkedItems) : null

    const result = resolveOrderLinePrice(
      line,
      storeItem,
      findOutletMenuOverride(context.branchOverrides, context.outletId, line.menu_item_id),
      modifiers?.delta ?? 0
    )
    if (!result.ok) return { ok: false, error: result.error }

    const menuName = typeof storeItem?.name === 'string' && storeItem.name.trim() !== '' ? storeItem.name : line.menu_item_name
    if (!modifiers) return { ok: false, error: `Menu item not found: ${line.menu_item_name}` }
    // Hidden in the storefront, but nothing stops a stale tab or a direct call.
    if (modifiers.unavailableNames.length > 0) {
      return { ok: false, error: unavailablePickMessage(menuName, modifiers.unavailableNames) }
    }

    reportSelectionGaps(line, modifiers.unknownIds, modifiers.unpricedLabels)

    // The browser never supplies the breakdown: it is rebuilt here or dropped.
    // The ids the text was charged for join the line's own, so stock agrees.
    const { addon_details: _untrusted, ...rest } = withTextSelectionIds(line, modifiers)
    void _untrusted
    priced.push({
      ...rest,
      menu_item_name: menuName,
      price: result.price,
      subtotal: result.subtotal,
      ...(modifiers.addons.length > 0 ? { addon_details: modifiers.addons } : {}),
    } as T)
  }

  const bundleResult = priceBundleOrderLines(lines.filter(line => line.isBundleItem), context)
  if (!bundleResult.ok) return bundleResult
  priced.push(...bundleResult.lines)
  // Centavo allocation can split a quantity row; refuse before a backend's
  // line cap would otherwise turn a recoverable cart into a lost order.
  if (priced.length > 50) return { ok: false, error: 'Please split this cart into two orders.' }

  return {
    ok: true,
    lines: priced,
    itemsSubtotal: round(priced.reduce((sum, line) => sum + line.subtotal, 0)),
  }
}
