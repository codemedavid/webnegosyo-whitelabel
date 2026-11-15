/**
 * POST /api/push/notify-order — rings merchant devices for a new platform order.
 *
 * Called by a database trigger on `public.orders` (via pg_net) for every
 * INSERT, so every write path — web checkout, the app's POS register,
 * QR-handoff accepts — notifies without each caller having to remember to.
 * This is the platform equivalent of the Convex deployment's
 * `notifications:sendOrderNotification`.
 *
 * The caller is unauthenticated (pg_net cannot hold a secret a migration
 * would not leak), so nothing in the payload is trusted: the order is re-read
 * by id with the service role, the tenant must match, and only then does a
 * once-only claim row per order make replays silent no-ops. Claiming first let
 * a wrong tenant_id burn the real order's push.
 *
 * What Expo says back is read, not assumed. This route used to count an HTTP
 * 200 as "sent" — and an HTTP 200 is what Expo returns while refusing every
 * single device. A whole platform's Android notifications were dropped for
 * months behind that 200 (mismatched FCM project between the build and the
 * EAS credential), reported here as a clean send. See `expo-delivery.ts`.
 *
 * The work lives in `src/lib/push/new-order-ring.ts`, shared with the
 * Messenger Confirm: an order staff saved for a chat customer to confirm is
 * HELD here (no push, no claim spent) and rings when the customer confirms.
 */
import { NextRequest, NextResponse } from 'next/server'
import { parseNotifyOrderPayload } from '@/lib/push/order-push'
import { ringNewOrder } from '@/lib/push/new-order-ring'
import { PG_NET_IP_LIMIT, PG_NET_WITHOUT_ADDRESS } from '@/lib/push/push-route-helpers'
import { refuseOverIpLimit } from '@/lib/http/rate-limit-guard'

export async function POST(request: NextRequest) {
  const overLimit = await refuseOverIpLimit(request, 'notify-order', PG_NET_IP_LIMIT, PG_NET_WITHOUT_ADDRESS)
  if (overLimit) return overLimit

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const payload = parseNotifyOrderPayload(body)
  if (!payload) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const result = await ringNewOrder({ orderId: payload.order_id, tenantId: payload.tenant_id, holdChatOrders: true })
  switch (result.outcome) {
    case 'read_failed':
      console.error('[notify-order] order read failed:', result.message)
      return NextResponse.json({ error: 'Order read failed' }, { status: 500 })
    case 'not_found':
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    case 'held':
      return NextResponse.json({ sent: 0, held: true })
    case 'claim_failed':
      console.error('[notify-order] claim failed:', result.message)
      return NextResponse.json({ error: 'Claim failed' }, { status: 500 })
    case 'duplicate':
      return NextResponse.json({ sent: 0, duplicate: true })
    case 'tokens_failed':
      console.error('[notify-order] token read failed:', result.message)
      return NextResponse.json({ error: 'Token read failed' }, { status: 500 })
    case 'sent':
      // "Accepted", not "delivered": a receipt may still refuse these. Devices
      // Expo refused outright are excluded, so a total failure reads as 0.
      return result.sent === 0 && result.refused === 0
        ? NextResponse.json({ sent: 0 })
        : NextResponse.json({ sent: result.sent, refused: result.refused })
  }
}
