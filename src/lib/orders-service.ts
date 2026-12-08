/**
 * Orders service for tenant admin operations
 */

import { withInventorySelectionSnapshot } from '@/lib/inventory-selection-snapshot'
import { cache } from 'react'
import { createClient } from '@/lib/supabase/server'
import { readCutoffScheduleForDisplay } from '@/lib/business-day/read-schedule'
import { getClosedOrderError, type StoreHoursSource } from '@/lib/store-open-status'
import { branchHoursSource, type BranchHoursFields } from '@/lib/outlets/branch-hours'
import { ORDER_OUTLET_ID_KEY } from '@/lib/outlets/order-outlet'
import { verifyTenantPermission } from '@/lib/admin-service'
import { createConvexServerClient } from '@/lib/convex/server'
import { buildLalamoveDeliveryArgs } from '@/lib/lalamove-order-details'
import { resolveOrderContact } from '@/lib/customer-identity'
import { resolveBranchScope } from '@/lib/outlets/branch-scope'
import {
  assertOrderInScope,
  scopeOrdersQuery,
} from '@/lib/outlets/branch-scope-query'
import type { OutletOrderLike } from '@/lib/outlets/order-outlet-display'
import {
  summarizeOrderStats,
  startOfTodayISO,
  type OrderStatsRow,
} from '@/lib/order-stats'
import type { Order } from '@/types/database'
import { computeOrderTotals, type OrderDiscountLine } from '@/lib/order-totals'
import { verifyPricedOrderLines } from '@/lib/order-line-invariants'
import { convexScheduledForArg } from '@/lib/advance-order-utils'
import { convexPresellItemFields } from '@/lib/presell/convex-args'
import { readPresellClaim } from '@/lib/presell/checkout-schedule'
import { loadOrderWriteChecks } from '@/lib/checkout/order-write-checks'
import { runAfterResponse } from '@/lib/checkout/after-response'
import {
  buildOrderParityColumns,
  buildOrderItemParityColumns,
  isDuplicateClientOrderId,
  type OnlineOrderSource,
} from '@/lib/order-parity'
import type { OrderDiscountPayload } from '@/lib/order-discount'
import type { OrderLineAddonDetail } from '@/lib/order-line-modifier-pricing'

export interface OrderWithItems extends Order {
  order_items: Array<{
    id: string
    menu_item_name: string
    variation: string | null
    addons: string[]
    quantity: number
    price: number
    subtotal: number
    special_instructions: string | null
    /** Per add-on {name, price, quantity}; NULL before 20261029121000. Read via `describeOrderItem`. */
    addon_details?: unknown
    /** POS register lines keep their sizes and add-ons here instead. */
    variation_selections?: unknown
  }>
}

// ============================================
// Orders Operations
// ============================================

export interface OrdersPaginationParams {
  page?: number
  limit?: number
  status?: string
  orderType?: string
  dateFrom?: string
  dateTo?: string
}

export interface PaginatedOrdersResult {
  orders: OrderWithItems[]
  totalCount: number
  currentPage: number
  totalPages: number
  hasNextPage: boolean
  hasPreviousPage: boolean
}

export async function getOrdersByTenant(
  tenantId: string,
  params?: OrdersPaginationParams
): Promise<OrderWithItems[] | PaginatedOrdersResult> {
  const { userRole } = await verifyTenantPermission(tenantId, 'orders', 'view')

  // A branch-scoped account reads only its own branch. Applied to the query
  // rather than the result so the row never leaves the database, and so the
  // paginated count below describes the store this account can actually see.
  const scope = resolveBranchScope(userRole)

  const supabase = await createClient()

  // If no pagination params provided, return all orders (legacy behavior)
  if (!params) {
    const { data, error } = await scopeOrdersQuery(
      supabase
        .from('orders')
        .select(`
          *,
          order_items(*)
        `)
        .eq('tenant_id', tenantId),
      scope
    ).order('created_at', { ascending: false })

    if (error) throw error
    return data as unknown as OrderWithItems[]
  }

  // Pagination logic
  const page = params.page || 1
  const limit = params.limit || 20
  const offset = (page - 1) * limit

  // Build query with filters
  let query = scopeOrdersQuery(
    supabase
      .from('orders')
      .select(`
        *,
        order_items(*)
      `, { count: 'exact' })
      .eq('tenant_id', tenantId),
    scope
  )

  // Apply filters
  if (params.status && params.status !== 'all') {
    query = query.eq('status', params.status)
  }

  if (params.orderType && params.orderType !== 'all') {
    query = query.eq('order_type', params.orderType)
  }

  if (params.dateFrom) {
    query = query.gte('created_at', params.dateFrom)
  }

  if (params.dateTo) {
    query = query.lte('created_at', params.dateTo)
  }

  // Apply pagination and ordering
  query = query
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  const { data, error, count } = await query

  if (error) throw error

  const totalCount = count || 0
  const totalPages = Math.ceil(totalCount / limit)

  return {
    orders: data as unknown as OrderWithItems[],
    totalCount,
    currentPage: page,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  }
}

export async function getOrderById(orderId: string, tenantId: string) {
  const { userRole } = await verifyTenantPermission(tenantId, 'orders', 'view')

  const supabase = await createClient()

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      order_items(*)
    `)
    .eq('id', orderId)
    .eq('tenant_id', tenantId)
    .single()

  if (error) throw error

  // Checked after the fetch rather than filtered in the query so a branch
  // account gets the same "not found" for another branch's order as for one
  // that does not exist — the refusal must not confirm the id.
  assertOrderInScope(data as unknown as OutletOrderLike, resolveBranchScope(userRole))

  return data as unknown as OrderWithItems
}

/**
 * Put a cancelled order's ingredients back on the shelf.
 *
 * Reverses the sale movements the order actually recorded rather than
 * recomputing from its lines. Recomputing was a drift bug waiting to happen:
 * now that depletion accounts for an option's ingredients, a recomputed restore
 * that missed them would leave stock permanently short. Deriving the reversal
 * from the sale makes the two impossible to disagree.
 *
 * Best-effort: the cancellation is already saved, and a stock write must never
 * make an order un-cancellable. This path serves platform-backed orders; Convex
 * cancellations run through their own admin surface and do not reach here
 * (see the evidence report).
 */
async function restoreStockForCancelledOrder(
  orderId: string,
  tenantId: string,
  actorUserId: string | null,
): Promise<void> {
  const { reverseOrderStockBestEffort } = await import('@/lib/inventory/order-stock-service')
  await reverseOrderStockBestEffort(tenantId, orderId, { source: 'web_admin', actorUserId })
}

/**
 * The mirror of the restore above: an order leaving 'cancelled' for an active
 * status spends its ingredients again.
 *
 * Without this, un-cancelling lost the deduction forever — the cancel had
 * restored the stock and burned both revision-0 claims, so no later path could
 * move stock for the order. The service re-depletes at a fresh revision (see
 * `redepleteOrderStockBestEffort`), keeping a second cancellation symmetric.
 * Best-effort, like every order-driven stock write.
 */
async function redepleteStockForUncancelledOrder(
  orderId: string,
  tenantId: string,
  actorUserId: string | null,
): Promise<void> {
  const { redepleteOrderStockBestEffort } = await import('@/lib/inventory/order-stock-service')
  await redepleteOrderStockBestEffort(tenantId, orderId, { source: 'web_admin', actorUserId })
}

/**
 * A cancelled pre-order gives its per-date stock back. The claim id and lines
 * were stamped into customer_data at checkout precisely so this needs no
 * other row. Best-effort, like the ingredient restore beside it. Un-cancelling
 * does NOT re-reserve: the date may have sold out meanwhile, and a silent
 * re-claim that fails would look exactly like one that worked.
 */
async function releasePresellForCancelledOrder(
  order: unknown,
  tenantId: string,
): Promise<void> {
  const claim = readPresellClaim((order as { customer_data?: unknown } | null)?.customer_data)
  if (!claim) return
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const { releasePresellForOrder } = await import('@/lib/presell/order-claim')
  await releasePresellForOrder(createAdminClient(), tenantId, claim.claimId, claim.lines)
}

/** Platform-backed tenants earn straight off their own orders table. */
async function runLoyaltyForPlatformOrder(orderId: string, tenantId: string): Promise<void> {
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const { runLoyaltyForOrder } = await import('@/lib/loyalty/lifecycle')
  await runLoyaltyForOrder(createAdminClient(), {
    tenantId,
    backend: 'platform_supabase',
    externalOrderId: orderId,
  })
}

/** Best-effort, service-role: the order has already moved when this runs. */
async function recordWebStatusEvent(input: {
  tenantId: string
  orderId: string
  status: string
  previousStatus: string | null
  existingOrder: unknown
  actorUserId: string
  actorName: string
  reason: string | null
  note: string | null
}): Promise<void> {
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const { createSupabaseOrderEventStore, recordOrderEventBestEffort } = await import(
    '@/lib/staff-activity/record-order-event'
  )
  const order = (input.existingOrder ?? null) as { outlet_id?: string | null; source?: string; total?: number } | null
  await recordOrderEventBestEffort(createSupabaseOrderEventStore(createAdminClient()), {
    tenantId: input.tenantId,
    outletId: order?.outlet_id ?? null,
    backend: 'platform_supabase',
    externalOrderId: input.orderId,
    event: 'status_changed',
    status: input.status,
    previousStatus: input.previousStatus,
    source: order?.source === 'pos' ? 'pos' : 'online',
    orderTotal: typeof order?.total === 'number' ? order.total : null,
    actorUserId: input.actorUserId,
    actorName: input.actorName,
    reason: input.reason,
    note: input.note,
  })
}

/** Optional context for a status move. Phase 2 makes a cancel require `reason`. */
export interface OrderStatusChangeOptions {
  reason?: string | null
  note?: string | null
}

export async function updateOrderStatus(
  orderId: string,
  tenantId: string,
  status: 'pending' | 'confirmed' | 'preparing' | 'ready' | 'delivered' | 'cancelled',
  options: OrderStatusChangeOptions = {}
) {
  const { parseOrderEventReason } = await import('@/lib/staff-activity/order-event-reason')
  const why = parseOrderEventReason(options)
  if (!why.ok) throw new Error(why.error)
  // A reason explains a cancel; it is not kept for any other move.
  const reason = status === 'cancelled' ? why.value.reason : null
  const note = status === 'cancelled' ? why.value.note : null

  const { user: actor } = await verifyTenantPermission(tenantId, 'orders')

  const supabase = await createClient()

  // Get order first to check if we need to create Lalamove order
  const { data: existingOrder } = await supabase
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .eq('tenant_id', tenantId)
    .single()

  const readStatus = (existingOrder as unknown as Order | null)?.status ?? null
  let query = supabase
    .from('orders')
    // cancel_reason is sent only when present, so the update stays valid on a
    // database without 20261012150000; the store_activity trigger reads it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .update({ status, ...(reason ? { cancel_reason: reason } : {}) } as any)
    .eq('id', orderId)
    .eq('tenant_id', tenantId)
  // Compare-and-swap on the status this request read. The stock and loyalty
  // side effects below key off that read, so two requests that both saw
  // 'cancelled' (double tap, two staff) must not both flip it and both
  // re-deduct the order's ingredients.
  if (readStatus) query = query.eq('status', readStatus)

  const { data, error } = await query.select().single()

  if (error) {
    if (readStatus && error.code === 'PGRST116') {
      throw new Error('This order was just updated by someone else. Refresh and try again.')
    }
    throw error
  }

  // Leave the mover's name on the order. The permission check above already
  // identified them; until now that identity was verified and then discarded,
  // so no staff page could say who confirmed or cancelled anything.
  if (actor?.id) {
    await recordWebStatusEvent({
      tenantId,
      orderId,
      status,
      previousStatus: (existingOrder as unknown as Order | null)?.status ?? null,
      existingOrder,
      actorUserId: actor.id,
      actorName: actor.email ?? 'Staff',
      reason,
      note,
    })
  }

  // A cancelled order's ingredients go back on the shelf. Written as reversing
  // 'void' movements through the same ledger, so the history shows the sale and
  // its reversal rather than silently editing the original away.
  //
  // Guarded by the previous status: only an order that was not already
  // cancelled can restore, so re-cancelling cannot return the stock twice (the
  // service's own order+direction guard is the second line of defence).
  const previousStatus = (existingOrder as unknown as Order | null)?.status
  if (status === 'cancelled' && previousStatus !== 'cancelled') {
    // The Senior/PWD sales book takes the discount back too (append-only),
    // whoever cancelled — a cancel with nobody signed in is signed "System".
    // This function only ever writes the PLATFORM orders table, so the
    // order's ledger backend is the platform's (`LEDGER_BACKEND.platform`).
    const [{ createAdminClient }, { reverseGovGrantsBestEffort, LEDGER_BACKEND, SYSTEM_ACTOR }] = await Promise.all([
      import('@/lib/supabase/admin'),
      import('@/lib/gov-discount-ledger/reverse-on-cancel'),
    ])
    await reverseGovGrantsBestEffort(
      createAdminClient(),
      { tenantId, backend: LEDGER_BACKEND.platform, externalOrderId: orderId },
      actor?.id ? { userId: actor.id, name: actor.email ?? 'Staff' } : SYSTEM_ACTOR,
    )
    await restoreStockForCancelledOrder(orderId, tenantId, actor?.id ?? null)
    await releasePresellForCancelledOrder(existingOrder, tenantId)
  }

  // And the reverse flip: leaving 'cancelled' for any active status deducts
  // the order's ingredients again. Guarded on the KNOWN previous status — a
  // missing pre-read must not be read as "was cancelled".
  if (previousStatus === 'cancelled' && status !== 'cancelled') {
    await redepleteStockForUncancelledOrder(orderId, tenantId, actor?.id ?? null)
  }

  // The loyalty ledger follows the order: a delivery earns, a cancellation
  // reverses. Best-effort and idempotent at the database, so a repeated tap
  // cannot stamp a card twice.
  await runLoyaltyForPlatformOrder(orderId, tenantId)

  // If order is being confirmed and has Lalamove quotation but no Lalamove order yet,
  // trigger Lalamove order creation (async, don't wait)
  if (status === 'confirmed' && existingOrder && (existingOrder as unknown as Order).lalamove_quotation_id && !(existingOrder as unknown as Order).lalamove_order_id) {
    const order = existingOrder as unknown as Order

    // Extract customer info for Lalamove
    const customerName = order.customer_name || 'Customer'
    const customerContact = order.customer_contact || ''
    const customerData = (order.customer_data as Record<string, unknown>) || {}

    // Get delivery address from customer data
    const deliveryAddress = customerData.delivery_address as string

    // Sender (pickup) contact is resolved inside createLalamoveOrderAction
    // from the tenant record — the driver must call the STORE for pickup,
    // never the customer. Only the recipient details come from the order.
    // Double-check the database to ensure no other process created it while we were processing
    if (order.lalamove_quotation_id && customerContact && deliveryAddress) {
      // Check database one more time before creating (race condition prevention)
      const { data: currentOrder } = await supabase
        .from('orders')
        .select('lalamove_order_id')
        .eq('id', orderId)
        .single()

      // If order already has lalamove_order_id, skip creation
      if (currentOrder && (currentOrder as { lalamove_order_id?: string | null }).lalamove_order_id) {
        const existingId = (currentOrder as { lalamove_order_id: string }).lalamove_order_id
        if (existingId && String(existingId).trim() !== '') {
          console.log('Lalamove order already exists, skipping automatic creation')
          return data as unknown as Order
        }
      }

      // Trigger Lalamove order creation asynchronously
      import('@/app/actions/lalamove')
        .then(({ createLalamoveOrderAction }) => {
          return createLalamoveOrderAction(
            tenantId,
            orderId,
            order.lalamove_quotation_id!,
            '',
            '',
            customerName,
            customerContact,
            { orderId, tenantId }
          )
        })
        .then((result) => {
          if (!result.success) {
            console.error('Failed to create Lalamove order:', result.error)
          } else {
            console.log('Lalamove order created successfully via automatic trigger')
          }
        })
        .catch((error) => {
          console.error('Error creating Lalamove order:', error)
        })
    }
  }

  // Push the confirmed order into Loyverse as a sales receipt (async, best
  // effort — the push service itself checks the tenant's flag, the
  // on_confirm push mode, and the already-pushed idempotency guard).
  if (status === 'confirmed' && existingOrder) {
    import('@/lib/loyverse/push-service')
      .then(({ pushOrderToLoyverseBestEffort }) =>
        pushOrderToLoyverseBestEffort({
          tenantId,
          orderId,
          // Platform orders keep lines in order_items; the service loads them.
          items: [],
          trigger: 'confirm',
        })
      )
      .catch((error) => {
        console.error('Error pushing order to Loyverse:', error)
      })
  }

  return data as unknown as Order
}

export const getOrderStats = cache(async function getOrderStats(tenantId: string) {
  const { userRole } = await verifyTenantPermission(tenantId, 'orders', 'view')

  const supabase = await createClient()
  // "Today" is the store's business day (a display: midnight if the setting can't be read).
  const { schedule } = await readCutoffScheduleForDisplay(supabase, tenantId)

  // A branch account sees its own branch's day, like every other order read
  // here (ACCOUNT scope, never a client-chosen branch).
  const { data: orders, error } = await scopeOrdersQuery(
    supabase
      .from('orders')
      .select('status, total, created_at')
      .eq('tenant_id', tenantId)
      .gte('created_at', startOfTodayISO(new Date(), schedule)),
    resolveBranchScope(userRole)
  )

  if (error) throw error

  return summarizeOrderStats(orders as OrderStatsRow[] | null)
})

// ============================================
// Customer Order Creation (Public)
// ============================================

// Maximum character lengths to prevent large-payload abuse
const MAX_FIELD_LENGTH = 500
const MAX_INSTRUCTION_LENGTH = 1000
const MAX_ITEMS = 50

export async function createOrder(
  tenantId: string,
  items: Array<{
    menu_item_id: string
    option_ids?: string[]
    addon_ids?: string[]
    addon_quantities?: Record<string, number>
    menu_item_name: string
    variation?: string
    addons: string[]
    quantity: number
    price: number
    presell_date?: string
    subtotal: number
    special_instructions?: string
    isUpsellItem?: boolean
    isBundleItem?: boolean
    bundleId?: string
    bundleName?: string
    slotName?: string
    /** Server-priced breakdown from `priceOrderLines`; absent on lines without add-ons. */
    addon_details?: OrderLineAddonDetail[]
  }>,
  customerInfo?: {
    name?: string
    contact?: string
  },
  orderTypeId?: string,
  customerData?: Record<string, unknown>,
  deliveryFee?: number,
  lalamoveQuotationId?: string,
  paymentMethodId?: string,
  paymentMethodName?: string,
  paymentMethodDetails?: string,
  paymentMethodQrCodeUrl?: string,
  serviceChargeAmount?: number,
  scheduledForISO?: string,
  paymentProof?: {
    url?: string | null
    publicId?: string | null
    reference?: string | null
  },
  /**
   * The branch fulfilling this order, already validated against the tenant's
   * own outlets by the caller. Null/undefined for every single-location tenant,
   * which is every tenant that has not opted into multi-branch.
   */
  outletId?: string | null,
  /**
   * Discount lines already priced by the server from voucher CODES — see
   * `src/lib/vouchers/order-pricing.ts`. Never a client-supplied amount.
   */
  discounts?: readonly OrderDiscountLine[],
  /**
   * Convex-parity extras: the checkout-generated id a retried submit dedupes
   * on, and the discount breakdown for the reporting columns. Optional so the
   * older callers (webhooks, scripts) keep their exact behavior.
   */
  parityOptions?: {
    clientOrderId?: string | null
    discountPayload?: OrderDiscountPayload | null
    /** `orders.source`; absent = 'web'. The customer app sends 'mobile'. */
    source?: OnlineOrderSource
    /**
     * The row id, chosen by the caller BEFORE the insert — the checkout claims
     * simple-option counters under it (see simple-option-hold.ts). Absent =
     * the database default.
     */
    orderId?: string | null
  }
) {
  // Input length validation to prevent large-payload abuse and potential DoS
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Order must contain at least one item')
  }
  if (items.length > MAX_ITEMS) {
    throw new Error(`Order cannot contain more than ${MAX_ITEMS} items`)
  }

  // Truncate (never reject) over-long strings — into NEW objects, so the
  // caller's items, contact and customer data are left exactly as passed.
  const truncate = (value: string | undefined, max: number) =>
    value && value.length > max ? value.substring(0, max) : value
  const boundedItems = items.map((item) =>
    item.special_instructions && item.special_instructions.length > MAX_INSTRUCTION_LENGTH
      ? { ...item, special_instructions: truncate(item.special_instructions, MAX_INSTRUCTION_LENGTH) }
      : item
  )
  customerInfo = customerInfo
    ? {
        ...customerInfo,
        name: truncate(customerInfo.name, MAX_FIELD_LENGTH),
        contact: truncate(customerInfo.contact, MAX_FIELD_LENGTH),
      }
    : customerInfo
  customerData = customerData
    ? Object.fromEntries(
        Object.entries(customerData).map(([key, value]) => [
          key,
          typeof value === 'string' ? truncate(value, MAX_FIELD_LENGTH) : value,
        ])
      )
    : customerData

  const supabase = await createClient()

  // The guard reads (hours, dishes, order type, payment method) leave in one
  // parallel batch; their answers are judged below in the original order, so
  // the refusal a caller hears is unchanged. See order-write-checks.ts.
  const menuItemIds = [...new Set(boundedItems.map(i => i.menu_item_id))]
  const checks = await loadOrderWriteChecks(supabase, { tenantId, menuItemIds, orderTypeId, paymentMethodId, outletId })

  // SERVER-SIDE OPERATING-HOURS VALIDATION: the client already blocks the UI, but
  // that is bypassable. This is the authoritative check. Scheduled (advance) orders
  // are exempt — pre-ordering while the shop is shut is the point of that feature —
  // except in pre-launch, which refuses every order (see store-open-status.ts).
  const closedError = getClosedOrderError(
    checks.hoursRow as StoreHoursSource | null,
    new Date(),
    { isScheduled: !!scheduledForISO },
  )
  if (closedError) {
    throw new Error(closedError)
  }

  // Every dish must belong to this tenant. Prices are NOT re-derived here —
  // see the invariant check below.
  if (checks.menuItems.error) {
    throw new Error('Failed to verify item prices')
  }

  const knownMenuItemIds = new Set((checks.menuItems.data || []).map(i => i.id))

  // IDOR GUARD: Verify orderTypeId belongs to this tenant before using it. The
  // same tenant-scoped row carries the name the order stores.
  let orderTypeName: string | null = null
  if (orderTypeId) {
    if (checks.orderType?.error || !checks.orderType?.data) {
      throw new Error('Invalid order type for this restaurant')
    }
    orderTypeName = checks.orderType.data.name ?? null
  }

  // IDOR GUARD: Verify paymentMethodId belongs to this tenant before using it
  if (paymentMethodId) {
    if (checks.paymentMethod?.error || !checks.paymentMethod?.data) {
      console.warn(`[Order] paymentMethodId ${paymentMethodId} not found for tenant ${tenantId}, clearing`)
      paymentMethodId = undefined
      paymentMethodName = undefined
      paymentMethodDetails = undefined
      paymentMethodQrCodeUrl = undefined
    }
  }

  // SERVER-SIDE PRICE & QUANTITY INVARIANTS
  // The caller (createOrderAction) already priced every line at the price the
  // customer was shown: sale price, branch override, options and add-ons. This
  // used to re-floor against `menu_items.price` — the LIST price — which
  // silently raised every sale-priced and branch-cheaper line back up, and
  // waved a NaN price through. Now it only refuses nonsense and derives each
  // subtotal from price × quantity.
  const verifiedItems = verifyPricedOrderLines(boundedItems, knownMenuItemIds)
  const verifiedTotal = verifiedItems.reduce((sum, item) => sum + item.subtotal, 0)

  const total = verifiedTotal
  // The persisted amount and the amount the customer was shown come from one
  // function. `discounts` is threaded here so a voucher applied at checkout
  // reaches the row that is actually billed.
  const finalTotal = computeOrderTotals({
    subtotal: total,
    deliveryFee,
    serviceCharge: serviceChargeAmount,
    discounts,
  }).grandTotal

  // Advance order: validate the requested fulfillment time. Accept only a parseable
  // timestamp within a sane horizon (now-1h .. now+90d); otherwise treat as ASAP.
  let scheduledForValue: string | null = null
  if (scheduledForISO) {
    const when = new Date(scheduledForISO)
    const ms = when.getTime()
    if (!Number.isNaN(ms)) {
      const nowMs = Date.now()
      if (ms >= nowMs - 60 * 60 * 1000 && ms <= nowMs + 90 * 24 * 60 * 60 * 1000) {
        scheduledForValue = when.toISOString()
      }
    }
  }

  // Create order.
  //
  // Written through the SERVICE ROLE, not the visitor's cookie session. Every
  // value above is server-validated (tenant, prices, order type, payment
  // method, hours), so RLS adds nothing here — but it did subtract: the
  // `orders_insert_customer` policy is granted to `anon` only, so a visitor
  // who also held a merchant/superadmin login in the same browser (a store
  // owner testing their own shop, a branch-scoped cashier, a superadmin
  // reviewing a storefront) inserted as `authenticated` and was refused with
  // "new row violates row-level security policy" at the last step of checkout.
  const { createAdminClient } = await import('@/lib/supabase/admin')
  const orderWriter = createAdminClient()

  // The public-endpoint token rides in the INSERT itself (hash + expiry only)
  // rather than a follow-up UPDATE — one round trip fewer on every order.
  const { generateOrderTokenPair } = await import('@/lib/order-token')
  const orderTokenPair = generateOrderTokenPair()

  const { data: order, error: orderError } = await orderWriter
    .from('orders')
    .insert({
      ...(parityOptions?.orderId ? { id: parityOptions.orderId } : {}),
      tenant_id: tenantId,
      order_type_id: orderTypeId || null,
      order_type: orderTypeName,
      customer_name: customerInfo?.name,
      customer_contact: customerInfo?.contact,
      customer_data: withInventorySelectionSnapshot(customerData, verifiedItems),
      scheduled_for: scheduledForValue,
      total: finalTotal,
      delivery_fee: deliveryFee || 0,
      lalamove_quotation_id: lalamoveQuotationId || null,
      payment_method_id: paymentMethodId || null,
      payment_method_name: paymentMethodName || null,
      payment_method_details: paymentMethodDetails || null,
      payment_method_qr_code_url: paymentMethodQrCodeUrl || null,
      service_charge_amount: serviceChargeAmount || 0,
      payment_status: 'pending',
      status: 'pending',
      payment_proof_url: paymentProof?.url || null,
      payment_proof_public_id: paymentProof?.publicId || null,
      payment_proof_reference: (paymentProof?.reference || '').trim().slice(0, MAX_FIELD_LENGTH) || null,
      payment_proof_uploaded_at: (paymentProof?.url || paymentProof?.reference) ? new Date().toISOString() : null,
      order_token_hash: orderTokenPair.tokenHash,
      order_token_expires_at: orderTokenPair.expiresAt,
      // Spread rather than `outlet_id: outletId ?? null` so a single-location
      // tenant's INSERT is character-for-character the statement it is today.
      ...(outletId ? { outlet_id: outletId } : {}),
      ...buildOrderParityColumns(verifiedItems, parityOptions ?? {}),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    .select()
    .single()

  if (orderError) {
    // A retried submit that already landed: return the row the first attempt
    // wrote instead of failing (or worse, double-charging). Read through the
    // service role — checkout runs anonymous and RLS hides order rows from it.
    if (isDuplicateClientOrderId(orderError, parityOptions?.clientOrderId)) {
      const { data: existing } = await orderWriter
        .from('orders')
        .select()
        .eq('tenant_id', tenantId)
        .eq('client_order_id', parityOptions!.clientOrderId!.trim())
        .maybeSingle()
      if (existing) {
        // The first attempt may have written the row and then failed on its
        // items, or may still be writing them (a double tap). Never report that
        // as a saved order: it would be success with nothing on it, and writing
        // the items here could double them against the attempt still in flight.
        // Failing lets the durable save retry, then fall back to Messenger.
        // The real fix is an atomic order + items write.
        const { data: existingItems, error: existingItemsError } = await orderWriter
          .from('order_items')
          .select('id')
          .eq('order_id', (existing as { id: string }).id)
          .limit(1)
        if (existingItemsError) throw existingItemsError
        if (!existingItems || existingItems.length === 0) {
          throw new Error(`Order ${(existing as { id: string }).id} exists without its items`)
        }

        let dedupedToken: string | undefined
        try {
          const { createOrderToken } = await import('@/lib/order-token')
          dedupedToken = await createOrderToken((existing as { id: string }).id)
        } catch {
          // The order exists either way; the caller tolerates a missing token.
        }
        // Same as the fresh path below: the token hash and expiry never reach
        // the customer's browser.
        const {
          order_token_hash: _existingHash,
          order_token_expires_at: _existingExpiry,
          ...publicExisting
        } = existing as Record<string, unknown>
        void _existingHash
        void _existingExpiry
        return {
          order: publicExisting as unknown as Order,
          orderToken: dedupedToken,
          deduped: true as const,
        }
      }
    }
    throw orderError
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const orderData = order as any

  // Create order items
  const orderItems = verifiedItems.map(item => ({
    order_id: orderData.id,
    menu_item_id: item.menu_item_id,
    menu_item_name: item.menu_item_name,
    variation: item.variation,
    addons: item.addons,
    // Lets every order view print what each add-on cost (20261029121000).
    ...(item.addon_details ? { addon_details: item.addon_details } : {}),
    quantity: item.quantity,
    price: item.price,
    subtotal: item.subtotal,
    special_instructions: item.special_instructions,
    ...buildOrderItemParityColumns(item),
  }))

  const { error: itemsError } = await orderWriter
    .from('order_items')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .insert(orderItems as any)

  if (itemsError) throw itemsError

  // Roll this order into the tenant's customer profile (identity + Regulars list).
  // Best-effort and AFTER the response: the order is already saved, and the
  // profile recompute is several queries the customer must not wait on. Runs
  // through the service-role client because customers is PII (RLS bypass) and
  // this executes in the anon checkout path. Idempotent by construction
  // (recompute-then-save), so retries are safe.
  const profileName = customerInfo?.name ?? null
  const profileContact = customerInfo?.contact ?? null
  const profileData = customerData ?? null
  await runAfterResponse('customer profile upsert', async () => {
    try {
      const { createSupabaseCustomerStore, upsertCustomerFromOrder } = await import('@/lib/customers-service')
      const store = createSupabaseCustomerStore(createAdminClient())
      await upsertCustomerFromOrder(store, tenantId, {
        orderId: orderData.id,
        name: profileName,
        contact: profileContact,
        customerData: profileData,
      })
    } catch (customerError) {
      console.error(
        '[createOrder] customer profile upsert failed (non-blocking):',
        customerError instanceof Error ? customerError.message : customerError,
        { orderId: orderData.id, tenantId }
      )
    }
  })

  // The returned row is the one the customer's browser receives: the token's
  // hash and expiry stay server-side, exactly as before the token moved into
  // the INSERT (the row used to be read back before the token was written).
  const { order_token_hash: _tokenHash, order_token_expires_at: _tokenExpiry, ...publicOrder } = orderData
  void _tokenHash
  void _tokenExpiry
  const orderToken: string = orderTokenPair.token

  return { order: publicOrder as unknown as Order, orderToken }
}

// Helper function to get order type name
async function getOrderTypeName(orderTypeId: string): Promise<string | null> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('order_types')
    .select('name')
    .eq('id', orderTypeId)
    .single()

  if (error) return null
  return (data as { name?: string } | null)?.name ?? null
}

// ============================================
// Convex Order Creation
// ============================================

export async function createOrderConvex(
  convexUrl: string,
  convexKey: string,
  tenantId: string,
  items: Array<{
    menu_item_id: string
    option_ids?: string[]
    addon_ids?: string[]
    addon_quantities?: Record<string, number>
    menu_item_name: string
    variation?: string
    addons: string[] | { name: string; price: number; quantity?: number }[]
    quantity: number
    price: number
    presell_date?: string
    subtotal: number
    special_instructions?: string
    isUpsellItem?: boolean
    isBundleItem?: boolean
    bundleId?: string
    bundleName?: string
    slotName?: string
  }>,
  customerInfo?: { name?: string; contact?: string },
  orderTypeId?: string,
  customerData?: Record<string, unknown>,
  deliveryFee?: number,
  lalamoveQuotationId?: string,
  paymentMethodId?: string,
  paymentMethodName?: string,
  paymentMethodDetails?: string,
  paymentMethodQrCodeUrl?: string,
  serviceChargeAmount?: number,
  scheduledForISO?: string,
  /** Server-priced discount lines. See the Supabase path above. */
  discounts?: readonly OrderDiscountLine[],
  /** `orders.source`; the customer app sends 'mobile'. */
  source: OnlineOrderSource = 'web'
) {
  // Same authoritative operating-hours guard as the Supabase path — a Convex tenant
  // must not be the one storefront where a closed shop still takes ASAP orders.
  // Hours live in Supabase (the tenants table) regardless of the order backend.
  const supabase = await createClient()
  // The order type's display name is read alongside the hours (independent).
  // The branch (validated by the caller, stamped in customer_data) answers with
  // its own week when it has one — see src/lib/outlets/branch-hours.ts.
  const branchId = typeof customerData?.[ORDER_OUTLET_ID_KEY] === 'string' ? (customerData[ORDER_OUTLET_ID_KEY] as string) : null
  const [{ data: hoursRow }, orderTypeName, branchHoursRow] = await Promise.all([
    supabase
      .from('tenants')
      .select('operating_hours, timezone, enforce_operating_hours, is_prelaunch, convex_schema_version')
      .eq('id', tenantId)
      .maybeSingle(),
    orderTypeId ? getOrderTypeName(orderTypeId) : Promise.resolve(null),
    branchId
      ? supabase.from('outlets').select('operating_hours, timezone').eq('id', branchId).eq('tenant_id', tenantId).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const closedError = getClosedOrderError(
    hoursRow
      ? branchHoursSource(hoursRow as StoreHoursSource, (branchHoursRow?.data ?? null) as BranchHoursFields | null)
      : null,
    new Date(),
    { isScheduled: !!scheduledForISO },
  )
  if (closedError) {
    throw new Error(closedError)
  }

  const convex = createConvexServerClient(convexUrl, convexKey)

  // The advance-order time always rides inside customerData so every tenant
  // deployment can carry it; deployments on schema v9+ additionally get the
  // top-level `scheduledFor` arg (a pre-v9 mutation would reject the unknown
  // field and fail the checkout, so the version gates it).
  const convexCustomerData: Record<string, unknown> = {
    ...withInventorySelectionSnapshot(customerData, items),
    ...(scheduledForISO ? { scheduled_for: scheduledForISO } : {}),
  }
  const tenantConvexSchemaVersion = (
    hoursRow as { convex_schema_version?: number | null } | null
  )?.convex_schema_version

  // Build args matching Convex createOrder mutation schema exactly
  // Do NOT send fields not in the schema (tenantId, paymentMethodId, paymentMethodQrCodeUrl)
  const mutationArgs: Record<string, unknown> = {
    customerName: customerInfo?.name ?? 'Guest',
    // Prefer the caller-resolved contact, but fall back to resolving from the raw
    // form data so orders never lose their customer identity (which would
    // collapse every anonymous-looking order into one fake customer in analytics).
    customerContact:
      (customerInfo?.contact && customerInfo.contact.trim()) ||
      resolveOrderContact({ name: customerInfo?.name, contact: customerInfo?.contact, customerData }),
    customerData: convexCustomerData,
    total: computeOrderTotals({
      subtotal: items.reduce((sum, i) => sum + i.subtotal, 0),
      deliveryFee,
      serviceCharge: serviceChargeAmount,
      discounts,
    }).grandTotal,
    source,
    ...convexScheduledForArg(scheduledForISO, tenantConvexSchemaVersion),
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    items: items.map((item) => ({
      menuItemId: item.menu_item_id,
      menuItemName: item.menu_item_name,
      quantity: item.quantity,
      price: item.price,
      subtotal: item.subtotal,
      specialInstructions: item.special_instructions,
      variation: item.variation,
      addons: item.addons?.map((a) =>
        typeof a === 'string'
          ? { name: a, price: 0 }
          : { name: a.name, price: a.price, quantity: a.quantity }
      ),
      ...(item.isUpsellItem ? { isUpsellItem: true } : {}),
      ...(item.isBundleItem ? { isBundleItem: true } : {}),
      ...(item.bundleId ? { bundleId: item.bundleId } : {}),
      ...(item.bundleName ? { bundleName: item.bundleName } : {}),
      ...(item.slotName ? { slotName: item.slotName } : {}),
      // Version-guarded: a pre-v25 validator rejects the field (see convex-args).
      ...convexPresellItemFields(item.presell_date, tenantConvexSchemaVersion),
    })),
  }

  const hasUpsell = items.some((i) => i.isUpsellItem === true)
  const hasBundle = items.some((i) => i.isBundleItem === true)
  if (hasUpsell) mutationArgs.hasUpsellItems = true
  if (hasBundle) mutationArgs.hasBundleItems = true

  // Only include optional fields if they have values
  if (orderTypeId) {
    mutationArgs.orderTypeId = orderTypeId
    // Send the human-readable name (e.g. "Pickup" / "Delivery") too — the
    // merchant app displays `orderType`, and without it every order shows "N/A".
    if (orderTypeName) mutationArgs.orderType = orderTypeName
  }
  if (paymentMethodName) mutationArgs.paymentMethod = paymentMethodName
  if (paymentMethodDetails) mutationArgs.paymentMethodDetails = paymentMethodDetails
  if (deliveryFee) mutationArgs.deliveryFee = deliveryFee
  if (lalamoveQuotationId) mutationArgs.lalamoveQuotationId = lalamoveQuotationId

  // Promote delivery address + coordinates out of `customerData` into the
  // top-level Convex order fields. Without this, `lalamove.bookLalamove`
  // rejects the order with "Order missing delivery details" because it reads
  // `order.deliveryAddress` (see convex-template/convex/lalamove.ts).
  Object.assign(mutationArgs, buildLalamoveDeliveryArgs(customerData))

  // Only the trusted server may use this entry point. Public customer writes
  // on Lalamove tenants cannot prove that their delivery fee was quoted.
  const orderId = await convex.mutation<string>('orders:createOrderInternal', mutationArgs)

  // Roll this order into the tenant's customer profile. Convex orders never
  // reach `public.orders`, so without this the merchant's Regulars list would
  // never see them — the phone number would sit in Convex and nowhere else.
  // Best-effort and after the response: the order is already placed.
  const capturedAt = new Date().toISOString()
  await runAfterResponse('Convex customer capture', async () => {
    const { captureExternalOrderBestEffort } = await import('@/lib/customer-external-orders')
    const { createAdminClient } = await import('@/lib/supabase/admin')
    await captureExternalOrderBestEffort(createAdminClient(), tenantId, {
      backend: 'convex',
      externalOrderId: orderId,
      name: customerInfo?.name ?? null,
      contact: (mutationArgs.customerContact as string) ?? null,
      customerData: convexCustomerData,
      total: mutationArgs.total as number,
      createdAt: capturedAt,
      channel: (mutationArgs.orderType as string) ?? null,
      items: items.map((item) => ({ name: item.menu_item_name, quantity: item.quantity })),
    })
  })

  return { order: { id: orderId }, orderToken: undefined }
}
