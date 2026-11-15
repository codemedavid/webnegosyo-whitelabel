/**
 * Ring the store's phones for a new platform order: the "New Order!" push on
 * the Android `orders` channel (the ringtone).
 *
 * Two callers:
 *   - `POST /api/push/notify-order`, called by the `orders` INSERT trigger for
 *     every write path (web checkout, the register, QR-handoff accepts);
 *   - a Messenger chat order the moment its customer taps Confirm
 *     (`src/lib/messenger/chat-order-deps.ts`). Staff save such an order
 *     `pending` for the customer to confirm; it is not an order yet, so the
 *     INSERT call holds it (`isHeldChatOrder`) without spending its claim, and
 *     the Confirm rings exactly once through the same claim.
 *
 * Nothing the caller says is trusted: the order is re-read by id with the
 * service role, the tenant must match, and `order_push_notifications` is the
 * once-only claim (a replay is a silent no-op). What Expo answers is READ
 * (tickets now, receipts after the response), see `expo-delivery.ts`.
 */
import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { chaseExpoReceipts, describePushFailures, sendExpoPushMessages } from './expo-delivery'
import {
  buildExpoPushMessages,
  isHeldChatOrder,
  resolveOrderOutletId,
  selectPushRecipients,
  type PushTokenRow,
} from './order-push'
import { afterResponse, pruneStaleTokens } from './push-route-helpers'

interface NotifiableOrderRow {
  id: string
  tenant_id: string
  outlet_id: string | null
  customer_name: string | null
  total: number | null
  item_count: number | null
  status: string | null
  customer_data: unknown
}

export type RingResult =
  | { outcome: 'read_failed' | 'claim_failed' | 'tokens_failed'; message: string }
  | { outcome: 'not_found' | 'duplicate' | 'held' }
  | { outcome: 'sent'; sent: number; refused: number }

export async function ringNewOrder(input: {
  orderId: string
  tenantId: string
  /** The INSERT call: hold a chat order still waiting for its customer (no claim spent). */
  holdChatOrders?: boolean
  /** Shown after the usual body ("· Messenger") so staff know where it came from. */
  via?: 'messenger'
}): Promise<RingResult> {
  const admin = createAdminClient()
  const { data: order, error: orderError } = await admin
    .from('orders')
    .select('id, tenant_id, outlet_id, customer_name, total, item_count, status, customer_data')
    .eq('id', input.orderId)
    .maybeSingle<NotifiableOrderRow>()
  if (orderError) return { outcome: 'read_failed', message: orderError.message }
  if (!order || order.tenant_id !== input.tenantId) return { outcome: 'not_found' }
  if (input.holdChatOrders && isHeldChatOrder(order)) return { outcome: 'held' }

  // Validated, so claim: exactly one send per order, however many times the
  // trigger (or the customer's Confirm) replays.
  const { data: claim, error: claimError } = await admin
    .from('order_push_notifications')
    .upsert({ order_id: input.orderId, tenant_id: input.tenantId }, { onConflict: 'order_id', ignoreDuplicates: true })
    .select('order_id')
  if (claimError) return { outcome: 'claim_failed', message: claimError.message }
  if (!claim || claim.length === 0) return { outcome: 'duplicate' }

  const { data: tokens, error: tokensError } = await admin
    .from('push_tokens')
    .select('token, outlet_id')
    .eq('tenant_id', order.tenant_id)
  if (tokensError) return { outcome: 'tokens_failed', message: tokensError.message }

  const recipients = selectPushRecipients((tokens ?? []) as PushTokenRow[], resolveOrderOutletId(order))
  if (recipients.length === 0) return { outcome: 'sent', sent: 0, refused: 0 }

  const messages = buildExpoPushMessages(recipients, {
    id: order.id,
    customerName: order.customer_name?.trim() || 'Customer',
    total: order.total ?? 0,
    itemCount: order.item_count ?? 1,
    ...(input.via ? { via: input.via } : {}),
  })

  const { accepted, failures, failedChunks } = await sendExpoPushMessages(messages)
  const ticketRefusals = describePushFailures(failures)
  if (ticketRefusals) console.error(`[notify-order] tenant ${order.tenant_id} ticket refusals: ${ticketRefusals}`)
  if (failedChunks > 0) console.error(`[notify-order] ${failedChunks} chunk(s) never reached Expo`)

  // The receipts settle seconds later and are the ONLY place a provider-side
  // refusal (MismatchSenderId, and every other Android-wide failure) appears.
  // Chased after the response so the caller is not kept waiting for them.
  await afterResponse(async () => {
    const receipts = await chaseExpoReceipts(accepted)
    const refusals = describePushFailures(receipts.failures)
    if (refusals) console.error(`[notify-order] tenant ${order.tenant_id} receipt refusals: ${refusals}`)
    await pruneStaleTokens(admin, [...failures, ...receipts.failures], 'notify-order')
  })

  // "Accepted", not "delivered": a receipt may still refuse these.
  return { outcome: 'sent', sent: accepted.length, refused: failures.length }
}
