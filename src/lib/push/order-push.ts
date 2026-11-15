/**
 * New-order push notifications for the platform Supabase order backend.
 *
 * Pure core mirroring the tested Convex rules in
 * `convex-template/convex/pushRecipients.ts` and `notifications.ts`, so a
 * tenant moved from Convex to the platform hears exactly the same alerts.
 * Every rule fails toward noise rather than silence: an extra buzz is an
 * annoyance; a notification that reaches nobody loses the order.
 */
import { z } from 'zod'

/** A registered device, as far as the recipient rule is concerned. */
export interface PushTokenRow {
  token: string
  /**
   * The branch this device is bound to. Null means store-wide: an owner's
   * device, or one registered before branch-aware registration. Both must
   * keep hearing everything.
   */
  outlet_id: string | null
}

/** The slice of an order row that decides who gets rung and what they read. */
export interface PushableOrder {
  id: string
  customerName: string
  total: number
  itemCount: number
  /** Where it came from, after the usual body: a Messenger chat order rings when its customer confirms. */
  via?: 'messenger'
}

export interface ExpoPushMessage {
  to: string
  sound: 'default'
  /**
   * Routes Android notifications to the high-importance "orders" channel so
   * they ring with the custom ringtone; the default channel never plays it.
   * Ignored on iOS.
   */
  channelId: 'orders'
  /**
   * A new order is the one thing this app exists to announce, so it is sent at
   * FCM high priority: Android may hold a normal-priority message until the
   * device next leaves Doze, which is exactly when a counter phone is sitting
   * face-down and nobody is watching the screen. On iOS this maps to an
   * immediate-delivery APNs priority, which is what a pushed order already had.
   */
  priority: 'high'
  title: string
  body: string
  data: { orderId: string }
}

const notifyOrderPayloadSchema = z.object({
  order_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
})

export type NotifyOrderPayload = z.infer<typeof notifyOrderPayloadSchema>

/** The trigger payload, or null when the caller sent something else. */
export function parseNotifyOrderPayload(body: unknown): NotifyOrderPayload | null {
  const parsed = notifyOrderPayloadSchema.safeParse(body)
  return parsed.success ? parsed.data : null
}

function normalizeOutletId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The branch an order belongs to: the column when set, else the branch the
 * storefront/register stamped into `customer_data`. Orders written before the
 * column existed carry the branch only in the blob, so the fallback is
 * load-bearing, not defensive padding.
 */
export function resolveOrderOutletId(order: {
  outlet_id?: string | null
  customer_data?: unknown
}): string | null {
  const fromColumn = normalizeOutletId(order.outlet_id)
  if (fromColumn !== null) return fromColumn

  if (typeof order.customer_data !== 'object' || order.customer_data === null) {
    return null
  }
  return normalizeOutletId((order.customer_data as Record<string, unknown>).outlet_id)
}

/**
 * The devices to ring for an order from `orderOutletId`. Two openings, both
 * intentional (same as Convex `recipientsForOutlet`):
 * - a device with no branch hears every branch (owners, older builds)
 * - an order with no branch rings every device (single-location stores)
 */
export function selectPushRecipients<T extends PushTokenRow>(
  tokens: readonly T[],
  orderOutletId: string | null | undefined
): T[] {
  const orderOutlet = normalizeOutletId(orderOutletId)
  if (orderOutlet === null) return [...tokens]

  return tokens.filter((row) => {
    const deviceOutlet = normalizeOutletId(row.outlet_id)
    return deviceOutlet === null || deviceOutlet === orderOutlet
  })
}

/** One Expo message per recipient, byte-identical to the Convex payload. */
export function buildExpoPushMessages(
  tokens: readonly PushTokenRow[],
  order: PushableOrder
): ExpoPushMessage[] {
  const itemNoun = order.itemCount === 1 ? 'item' : 'items'
  const via = order.via === 'messenger' ? ' · confirmed on Messenger' : ''
  const body = `${order.customerName} — ₱${order.total.toFixed(2)} (${order.itemCount} ${itemNoun})${via}`

  return tokens.map((row) => ({
    to: row.token,
    sound: 'default',
    channelId: 'orders',
    priority: 'high',
    title: 'New Order!',
    body,
    data: { orderId: order.id },
  }))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * An order staff rang up for a Messenger chat that still waits for the
 * customer's Confirm (`customer_data.messenger_session_id`, status pending;
 * the web checkout strips that key, `customer-data-guard.ts`). Not an order
 * yet: the INSERT push holds it and the Confirm rings instead.
 */
export function isHeldChatOrder(order: { status?: string | null; customer_data?: unknown }): boolean {
  if (order.status !== 'pending') return false
  if (typeof order.customer_data !== 'object' || order.customer_data === null) return false
  const named = (order.customer_data as Record<string, unknown>).messenger_session_id
  return typeof named === 'string' && UUID.test(named.trim())
}

/**
 * Chunking, and the reading of what Expo says back, live in
 * `./expo-delivery.ts` — shared with the announcement path. Re-exported so
 * existing callers keep one import.
 */
export { chunkExpoPushMessages, EXPO_PUSH_CHUNK_SIZE } from './expo-delivery'
