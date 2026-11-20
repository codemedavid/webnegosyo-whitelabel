/**
 * Which order type the Messenger handoff should follow.
 *
 * Placing an order calls `clearCart()`, which also empties the cart's order
 * type. Read live after that, the selection is null, so every Messenger gate
 * on the thank-you screen (the "Go to Messenger" card, the auto-open countdown,
 * the tracking redirect) saw "Messenger off" and the customer was never sent
 * to the store's Page. Once an order is placed, the type it was placed with
 * decides; before that, the live selection does.
 */
export interface PlacedOrderTypeInput<T extends { id: string }> {
  isCheckoutComplete: boolean
  /** The order type id captured when the order was placed. */
  placedOrderTypeId: string | null
  /** The cart's current selection (null right after `clearCart()`). */
  selectedOrderType: T | undefined
  orderTypes: readonly T[]
}

export function resolveHandoffOrderType<T extends { id: string }>({
  isCheckoutComplete,
  placedOrderTypeId,
  selectedOrderType,
  orderTypes,
}: PlacedOrderTypeInput<T>): T | undefined {
  if (!isCheckoutComplete || !placedOrderTypeId) return selectedOrderType
  return orderTypes.find((orderType) => orderType.id === placedOrderTypeId) ?? selectedOrderType
}
