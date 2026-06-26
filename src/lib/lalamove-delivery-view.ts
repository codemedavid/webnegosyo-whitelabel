/**
 * Pure, framework-agnostic view-state for an order's Lalamove delivery.
 *
 * Both the web admin (Convex order sheet) and the merchant mobile app read
 * Lalamove fields off the same Convex order and need to answer the same
 * questions: is there a quote to book? is a rider booked? can we still act on
 * it? Centralising that logic here keeps the two surfaces in lock-step.
 *
 * NOTE: the merchant app (`webnegosyo-app/`) is a separate package and cannot
 * import from `src/`. Its copy at `webnegosyo-app/lib/lalamove-delivery-view.ts`
 * must be kept identical to this file.
 */

export interface LalamoveOrderView {
  lalamoveQuotationId?: string | null
  lalamoveOrderId?: string | null
  lalamoveStatus?: string | null
  lalamoveDriverName?: string | null
  lalamoveDriverPhone?: string | null
  lalamoveTrackingUrl?: string | null
}

export type LalamoveStage = 'none' | 'quotation' | 'booked'

export interface LalamoveDeliveryView {
  /** Lifecycle stage of the delivery. */
  stage: LalamoveStage
  /** Human-friendly status label for display. */
  statusLabel: string
  /** Delivery has reached a terminal state (delivered/cancelled/expired). */
  isFinal: boolean
  /** Booked but no rider matched yet. */
  isSearchingDriver: boolean
  /** A rider has been assigned. */
  hasDriver: boolean
  /** Merchant may dispatch a rider from the existing quote. */
  canBook: boolean
  /** Merchant may pull the latest status from Lalamove. */
  canSync: boolean
  /** Merchant may cancel the active delivery. */
  canCancel: boolean
  /** Merchant may add a priority (tip) fee to speed up matching. */
  canAddPriorityFee: boolean
  /** UI should refresh status once on open so the merchant sees live state. */
  shouldAutoSync: boolean
}

/** Lalamove v3 statuses that mean the delivery is over — no further action. */
const FINAL_STATUSES = new Set([
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
  'CANCELED',
  'EXPIRED',
  'REJECTED',
])

const STATUS_LABELS: Record<string, string> = {
  ASSIGNING_DRIVER: 'Finding a rider…',
  ASSIGNING: 'Finding a rider…',
  ASSIGNED: 'Rider assigned',
  ON_GOING: 'Rider on the way',
  PICKED_UP: 'Order picked up',
  IN_TRANSIT: 'On the way',
  DELIVERED: 'Delivered',
  COMPLETED: 'Delivered',
  CANCELLED: 'Cancelled',
  CANCELED: 'Cancelled',
  EXPIRED: 'Expired',
  REJECTED: 'Rejected',
}

function isNonEmpty(value?: string | null): boolean {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Map a raw Lalamove status code to a merchant-friendly label. Unknown codes
 * pass through verbatim; an empty status falls back to "Booked".
 */
export function formatLalamoveStatus(status?: string | null): string {
  if (!isNonEmpty(status)) return 'Booked'
  const normalized = (status as string).trim().toUpperCase()
  return STATUS_LABELS[normalized] ?? (status as string)
}

export function getLalamoveDeliveryView(order: LalamoveOrderView): LalamoveDeliveryView {
  const hasQuotation = isNonEmpty(order.lalamoveQuotationId)
  const hasOrder = isNonEmpty(order.lalamoveOrderId)

  const status = order.lalamoveStatus ?? ''
  const isFinal = FINAL_STATUSES.has(status.trim().toUpperCase())

  const stage: LalamoveStage = hasOrder ? 'booked' : hasQuotation ? 'quotation' : 'none'

  const hasDriver = stage === 'booked' && isNonEmpty(order.lalamoveDriverName)
  const isSearchingDriver = stage === 'booked' && !isFinal && !hasDriver
  const isActiveBooking = stage === 'booked' && !isFinal

  const statusLabel =
    stage === 'quotation'
      ? 'Quote ready'
      : stage === 'booked'
        ? formatLalamoveStatus(status)
        : ''

  return {
    stage,
    statusLabel,
    isFinal,
    isSearchingDriver,
    hasDriver,
    canBook: stage === 'quotation',
    canSync: isActiveBooking,
    canCancel: isActiveBooking,
    canAddPriorityFee: isActiveBooking,
    shouldAutoSync: isActiveBooking,
  }
}
