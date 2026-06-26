/**
 * Resolve the Convex `orders` delivery columns from a web order's free-form
 * `customerData`.
 *
 * Web checkout stores the delivery address inside `customerData.delivery_address`
 * (plus `delivery_lat`/`delivery_lng`), but the Convex order has first-class
 * `deliveryAddress`/`deliveryLatitude`/`deliveryLongitude` columns that the
 * Lalamove booking action reads. Without this projection, `bookLalamove` rejects
 * the order with "missing delivery details". This bridges the two.
 */

export interface ConvexDeliveryFields {
  deliveryAddress?: string
  deliveryLatitude?: number
  deliveryLongitude?: number
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

export function resolveConvexDeliveryFields(
  customerData?: Record<string, unknown> | null
): ConvexDeliveryFields {
  if (!customerData || typeof customerData !== 'object') return {}

  const rawAddress = customerData.delivery_address
  const address = typeof rawAddress === 'string' && rawAddress.trim() !== '' ? rawAddress.trim() : undefined

  // Coordinates are only meaningful alongside an address.
  if (!address) return {}

  const fields: ConvexDeliveryFields = { deliveryAddress: address }

  const lat = toFiniteNumber(customerData.delivery_lat)
  const lng = toFiniteNumber(customerData.delivery_lng)
  if (lat !== undefined) fields.deliveryLatitude = lat
  if (lng !== undefined) fields.deliveryLongitude = lng

  return fields
}
