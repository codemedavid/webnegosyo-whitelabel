/**
 * Finds orders whose stock write never happened or whose lifecycle status
 * drifted from their claims, and runs the same claimed ledger operations.
 *
 * Checkout deducts best-effort on the request, and a failed write is never
 * retried: the order is already paid for, so it reports and moves on. POS
 * registers have a durable outbox, but older app builds, killed background
 * tasks, or silent network drops can still strand a counter sale. Without a
 * sweeper that drift is permanent. Idempotency is the existing claim
 * (`apply_order_stock_claim` refuses a second sale for the same order), so a
 * sweep racing a late original write cannot spend twice.
 *
 * Timing guards:
 * - Web and customer-app orders wait `SWEEP_MIN_AGE_MS` (5 min) after
 *   `created_at`.
 * - POS orders (`source = 'pos'`) wait `POS_SWEEP_MIN_AGE_MS` (15 min) after
 *   `max(created_at, updated_at)` so both live counter sales and offline-synced
 *   outbox replays have time to deliver their own option-aware payload first.
 * - Lifecycle drift (cancelled orders still holding an un-reversed sale, or
 *   re-opened orders whose cancellation void was never re-depleted) also waits
 *   `POS_SWEEP_MIN_AGE_MS` (15 min) after `updated_at`.
 * - Orders older than 24 hours, or from before the store's first recorded sale
 *   deduction (inventory switched on after them), are left alone.
 * - Edited orders (`revision_number` above 0) are skipped for initial sale
 *   recovery: the edit's difference is already booked, so spending today's
 *   lines at revision 0 would double-count.
 * - Stores that keep no stock at all (`storeTracksStock`): their orders are
 *   no longer audited, and nothing could be deducted for them anyway.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveOrderBackend, type OrderBackendTenantFields } from '@/lib/order-backend'
import { buildDepletionItemsFromOrderRows } from '@/lib/inventory/customer-order-items'
import { readInventorySelectionSnapshot } from '@/lib/inventory-selection-snapshot'
import {
  applyOrderStockBestEffort,
  redepleteOrderStockBestEffort,
  reverseOrderStockBestEffort,
} from '@/lib/inventory/order-stock-service'
import {
  orderItemHasSelectionMetadata,
  resolveOrderItemSelections,
  type MenuItemOptionCatalogRow,
  type SavedOrderItemRow,
} from '@/lib/inventory/resolve-order-item-selections'
import { recordStockAudit } from '@/lib/inventory/stock-audit-service'
import { reportStockFailure } from '@/lib/inventory/stock-failure-report'
import { TERMINAL_ORDER_STATES } from '@/lib/inventory/order-stock-repair'
import { storeTracksStock } from '@/lib/inventory/store-tracks-stock'

/** Checkout deducts on the request; give it time before the sweep steps in. */
export const SWEEP_MIN_AGE_MS = 5 * 60 * 1000
/** POS outbox replays and status changes get a wider head start before the sweeper steps in. */
export const POS_SWEEP_MIN_AGE_MS = 15 * 60 * 1000
export const SWEEP_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** A permanently failing order stops being retried (and stops adding audit rows). */
export const SWEEP_MAX_FAILED_ATTEMPTS = 5
/** Per store, newest first: older unhandled orders age out of the window anyway. */
const ORDERS_PER_STORE = 200
/** Bounds one cron run. */
const MAX_ORDERS_PER_RUN = 150
/** Stop starting stores before the route's 60 s limit cuts the run off mid-store. */
const SWEEP_TIME_BUDGET_MS = 50_000
/** The cron's cadence: each run starts one store further along. */
const SWEEP_INTERVAL_MS = 10 * 60 * 1000

const SETTLED_AUDIT_OUTCOMES: ReadonlySet<string> = new Set(['applied', 'duplicate', 'cancelled_first', 'nothing_to_deduct'])

function normalizedState(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? ''
}

export interface SweepOrderRow {
  id: string
  created_at: string
  updated_at?: string | null
  status: string
  payment_status?: string | null
  revision_number?: number | null
  source?: string | null
  outlet_id?: string | null
  customer_data?: unknown
}

export function pickOrdersToSweep(input: {
  orders: readonly SweepOrderRow[]
  now: number
  /** Orders holding ANY claim (sale or void): they have been through the ledger. */
  claimedOrderIds: ReadonlySet<string>
  /** Outcomes of the `order_sale` audit rows, per order. */
  auditsByOrder: ReadonlyMap<string, readonly string[]>
  /** When the store first recorded a sale deduction; null = never. */
  firstSaleAuditAt: string | null
}): SweepOrderRow[] {
  if (input.firstSaleAuditAt === null) return []
  const firstSaleAt = Date.parse(input.firstSaleAuditAt)

  return input.orders.filter((order) => {
    const createdAt = Date.parse(order.created_at)
    if (!Number.isFinite(createdAt)) return false

    if (order.source === 'pos') {
      const parsedUpdatedAt = order.updated_at ? Date.parse(order.updated_at) : Number.NaN
      const referenceAt = Number.isFinite(parsedUpdatedAt) ? Math.max(createdAt, parsedUpdatedAt) : createdAt
      const posAge = input.now - referenceAt
      if (posAge < POS_SWEEP_MIN_AGE_MS || posAge > SWEEP_MAX_AGE_MS) return false
    } else {
      const age = input.now - createdAt
      if (age < SWEEP_MIN_AGE_MS || age > SWEEP_MAX_AGE_MS) return false
    }

    if (createdAt < firstSaleAt) return false
    if ((order.revision_number ?? 0) > 0) return false
    if (TERMINAL_ORDER_STATES.has(normalizedState(order.status)) || TERMINAL_ORDER_STATES.has(normalizedState(order.payment_status))) {
      return false
    }
    if (input.claimedOrderIds.has(order.id)) return false

    const outcomes = input.auditsByOrder.get(order.id) ?? []
    if (outcomes.some((outcome) => SETTLED_AUDIT_OUTCOMES.has(outcome))) return false
    return outcomes.filter((outcome) => outcome === 'failed').length < SWEEP_MAX_FAILED_ATTEMPTS
  })
}

export interface LifecycleCandidateOrder {
  id: string
  status: string
  payment_status?: string | null
  updated_at: string
}

export interface LifecycleClaimRow {
  order_id: string
  reason: 'sale' | 'void'
  revision: number
  kind?: 'order' | 'edit' | null
  restored?: unknown[] | null
}

export type LifecycleAction = 'restore' | 'redeplete'

export interface LifecycleDriftCandidate {
  order: LifecycleCandidateOrder
  action: LifecycleAction
}

export interface LifecycleAuditFailures {
  restore: number
  redeplete: number
}

export function pickLifecycleDriftedOrders(input: {
  orders: readonly LifecycleCandidateOrder[]
  now: number
  claimsByOrder: ReadonlyMap<string, readonly LifecycleClaimRow[]>
  failedAuditsByOrder: ReadonlyMap<string, LifecycleAuditFailures>
}): LifecycleDriftCandidate[] {
  const result: LifecycleDriftCandidate[] = []

  for (const order of input.orders) {
    const updatedAt = Date.parse(order.updated_at)
    const age = input.now - updatedAt
    if (!Number.isFinite(age) || age < POS_SWEEP_MIN_AGE_MS || age > SWEEP_MAX_AGE_MS) continue

    const ownClaims = (input.claimsByOrder.get(order.id) ?? []).filter(
      (claim) => (claim.kind ?? 'order') === 'order',
    )
    if (ownClaims.length === 0) continue

    const sales = ownClaims.filter((claim) => claim.reason === 'sale')
    if (sales.length === 0) continue
    const maxSaleRev = Math.max(...sales.map((claim) => Number(claim.revision) || 0))

    const voids = ownClaims.filter((claim) => claim.reason === 'void')
    const latestVoid = voids.length > 0
      ? voids.reduce((a, b) => ((Number(b.revision) || 0) >= (Number(a.revision) || 0) ? b : a))
      : null
    const maxVoidRev = latestVoid ? (Number(latestVoid.revision) || 0) : null

    const isTerminal =
      TERMINAL_ORDER_STATES.has(normalizedState(order.status)) ||
      TERMINAL_ORDER_STATES.has(normalizedState(order.payment_status))
    const failures = input.failedAuditsByOrder.get(order.id)

    if (isTerminal) {
      if (maxVoidRev === null || maxSaleRev > maxVoidRev) {
        if ((failures?.restore ?? 0) < SWEEP_MAX_FAILED_ATTEMPTS) {
          result.push({ order, action: 'restore' })
        }
      }
      continue
    }

    if (
      maxVoidRev !== null &&
      maxVoidRev >= maxSaleRev &&
      Array.isArray(latestVoid?.restored) &&
      latestVoid.restored.length > 0
    ) {
      if ((failures?.redeplete ?? 0) < SWEEP_MAX_FAILED_ATTEMPTS) {
        result.push({ order, action: 'redeplete' })
      }
    }
  }

  return result
}

type Admin = Pick<SupabaseClient, 'from'>

export interface SweepSummary {
  stores: number
  swept: number
  nothingToDeduct: number
  restored: number
  redepleted: number
  failed: number
}

async function readCandidates(db: Admin, tenantId: string, now: number): Promise<SweepOrderRow[]> {
  const minIso = new Date(now - SWEEP_MAX_AGE_MS).toISOString()
  const maxCreatedIso = new Date(now - SWEEP_MIN_AGE_MS).toISOString()
  const { data, error } = await db
    .from('orders')
    .select('id, created_at, updated_at, status, payment_status, revision_number, source, outlet_id, customer_data')
    .eq('tenant_id', tenantId)
    .or(`created_at.gte.${minIso},updated_at.gte.${minIso}`)
    .lte('created_at', maxCreatedIso)
    .not('status', 'in', `(${[...TERMINAL_ORDER_STATES].join(',')})`)
    .order('created_at', { ascending: false })
    .limit(ORDERS_PER_STORE)
  if (error) throw error
  return (data ?? []) as unknown as SweepOrderRow[]
}

async function readHandledState(db: Admin, tenantId: string, orderIds: readonly string[]) {
  const [claims, audits, first] = await Promise.all([
    db.from('order_stock_applications').select('order_id').eq('tenant_id', tenantId).in('order_id', orderIds as string[]),
    db.from('inventory_audit_log').select('order_id, outcome').eq('tenant_id', tenantId).eq('event', 'order_sale').in('order_id', orderIds as string[]),
    db.from('inventory_audit_log').select('created_at').eq('tenant_id', tenantId).eq('event', 'order_sale')
      .order('created_at', { ascending: true }).limit(1),
  ])
  if (claims.error) throw claims.error
  if (audits.error) throw audits.error
  if (first.error) throw first.error

  const auditsByOrder = new Map<string, string[]>()
  for (const row of (audits.data ?? []) as Array<{ order_id: string; outcome: string }>) {
    auditsByOrder.set(row.order_id, [...(auditsByOrder.get(row.order_id) ?? []), row.outcome])
  }
  return {
    claimedOrderIds: new Set(((claims.data ?? []) as Array<{ order_id: string }>).map((row) => row.order_id)),
    auditsByOrder,
    firstSaleAuditAt: ((first.data ?? [])[0] as { created_at: string } | undefined)?.created_at ?? null,
  }
}

async function readMenuOptionCatalog(
  db: Admin,
  tenantId: string,
  rows: readonly SavedOrderItemRow[],
): Promise<ReadonlyMap<string, MenuItemOptionCatalogRow>> {
  const dishIds = [...new Set(
    rows
      .map((row) => row.menu_item_id)
      .filter((id): id is string => typeof id === 'string' && id !== ''),
  )]
  if (dishIds.length === 0) return new Map()

  const { data, error } = await db
    .from('menu_items')
    .select('id, modifier_groups, variation_types, variations, addons')
    .eq('tenant_id', tenantId)
    .in('id', dishIds)
  if (error) throw error

  return new Map(
    ((data ?? []) as MenuItemOptionCatalogRow[]).map((row) => [row.id, row]),
  )
}

async function sweepOrder(db: Admin, tenantId: string, order: SweepOrderRow): Promise<'swept' | 'nothing' | 'failed'> {
  const { data: lines, error } = await db
    .from('order_items')
    .select('menu_item_id, quantity, variation, variation_selections, addons, addon_details')
    .eq('order_id', order.id)
  if (error) throw error

  const savedRows = (lines ?? []) as SavedOrderItemRow[]
  const saved = buildDepletionItemsFromOrderRows(savedRows)
  // Checkout's own option choices ride in customer_data; when absent (POS orders),
  // resolve any saved variation/addon metadata against the dish's menu catalog.
  let items = readInventorySelectionSnapshot(order.customer_data, saved)
  if (!items && savedRows.some(orderItemHasSelectionMetadata)) {
    const catalogByMenuItemId = await readMenuOptionCatalog(db, tenantId, savedRows)
    items = resolveOrderItemSelections(savedRows, catalogByMenuItemId)
  }
  const resolvedItems = items ?? saved
  const outletId = order.outlet_id ?? null

  if (resolvedItems.length === 0) {
    await recordStockAudit(db, {
      tenantId, event: 'order_sale', outcome: 'nothing_to_deduct',
      context: { source: 'system' }, orderId: order.id, revision: 0, outletId,
      detail: 'Sweep: the order has no deductible lines.',
    })
    return 'nothing'
  }
  const outcome = await applyOrderStockBestEffort(tenantId, order.id, resolvedItems, 'sale', 0, outletId, { context: { source: 'system' } })
  return outcome === 'failed' ? 'failed' : 'swept'
}

async function readLifecycleCandidates(db: Admin, tenantId: string, now: number): Promise<LifecycleCandidateOrder[]> {
  const { data, error } = await db
    .from('orders')
    .select('id, status, payment_status, updated_at')
    .eq('tenant_id', tenantId)
    .gte('updated_at', new Date(now - SWEEP_MAX_AGE_MS).toISOString())
    .lte('updated_at', new Date(now - POS_SWEEP_MIN_AGE_MS).toISOString())
    .order('updated_at', { ascending: false })
    .limit(ORDERS_PER_STORE)
  if (error) throw error
  return (data ?? []) as unknown as LifecycleCandidateOrder[]
}

async function readLifecycleState(db: Admin, tenantId: string, orderIds: readonly string[]) {
  const [claims, audits] = await Promise.all([
    db.from('order_stock_applications').select('order_id, reason, revision, kind, restored').eq('tenant_id', tenantId).in('order_id', orderIds as string[]),
    db.from('inventory_audit_log').select('order_id, event, outcome').eq('tenant_id', tenantId).in('event', ['order_restore', 'order_redeplete']).in('order_id', orderIds as string[]),
  ])
  if (claims.error) throw claims.error
  if (audits.error) throw audits.error

  const claimsByOrder = new Map<string, LifecycleClaimRow[]>()
  for (const row of (claims.data ?? []) as LifecycleClaimRow[]) {
    const list = claimsByOrder.get(row.order_id) ?? []
    list.push(row)
    claimsByOrder.set(row.order_id, list)
  }

  const failedAuditsByOrder = new Map<string, LifecycleAuditFailures>()
  for (const row of (audits.data ?? []) as Array<{ order_id: string; event: string; outcome: string }>) {
    if (row.outcome !== 'failed') continue
    const current = failedAuditsByOrder.get(row.order_id) ?? { restore: 0, redeplete: 0 }
    if (row.event === 'order_restore') current.restore += 1
    else if (row.event === 'order_redeplete') current.redeplete += 1
    failedAuditsByOrder.set(row.order_id, current)
  }

  return { claimsByOrder, failedAuditsByOrder }
}

async function sweepLifecycleOrder(
  tenantId: string,
  candidate: LifecycleDriftCandidate,
): Promise<'restored' | 'redepleted' | 'failed'> {
  if (candidate.action === 'restore') {
    const outcome = await reverseOrderStockBestEffort(tenantId, candidate.order.id, { source: 'system' })
    return outcome === 'failed' ? 'failed' : 'restored'
  }
  const outcome = await redepleteOrderStockBestEffort(tenantId, candidate.order.id, { source: 'system' })
  return outcome === 'failed' ? 'failed' : 'redepleted'
}

/**
 * Every store takes a turn at the front, with no state to keep. Without this
 * the per-run budget and time limit always favour the same stores.
 */
export function rotateStores<T extends { id: string }>(stores: readonly T[], now: number): T[] {
  if (stores.length === 0) return []
  const sorted = [...stores].sort((a, b) => a.id.localeCompare(b.id))
  const start = Math.floor(now / SWEEP_INTERVAL_MS) % sorted.length
  return [...sorted.slice(start), ...sorted.slice(0, start)]
}

export async function runOrderStockSweep(
  db: Admin,
  now: number = Date.now(),
  clock: () => number = Date.now,
): Promise<SweepSummary> {
  const startedAt = clock()
  const summary: SweepSummary = { stores: 0, swept: 0, nothingToDeduct: 0, restored: 0, redepleted: 0, failed: 0 }
  const { data: tenants, error } = await db
    .from('tenants')
    .select('id, order_backend, convex_deployment_url')
    .eq('inventory_enabled', true)
  if (error) throw error

  let budget = MAX_ORDERS_PER_RUN
  for (const tenant of rotateStores((tenants ?? []) as Array<OrderBackendTenantFields & { id: string }>, now)) {
    if (budget <= 0 || clock() - startedAt > SWEEP_TIME_BUDGET_MS) break
    // Only the platform backend keeps orders where this reads; never route on the URL alone.
    if (resolveOrderBackend(tenant) !== 'platform') continue
    try {
      // No stock to move, and (since 2026-11-16) no audit row to mark its orders
      // handled: reading them would only find the same orders again every run.
      if (!(await storeTracksStock(db, tenant.id))) continue
      summary.stores += 1
      const candidates = await readCandidates(db, tenant.id, now)
      if (candidates.length > 0) {
        const state = await readHandledState(db, tenant.id, candidates.map((order) => order.id))
        for (const order of pickOrdersToSweep({ orders: candidates, now, ...state }).slice(0, budget)) {
          budget -= 1
          const result = await sweepOrder(db, tenant.id, order)
          if (result === 'swept') summary.swept += 1
          else if (result === 'nothing') summary.nothingToDeduct += 1
          else summary.failed += 1
        }
      }

      if (budget > 0 && clock() - startedAt <= SWEEP_TIME_BUDGET_MS) {
        const lifecycleCandidates = await readLifecycleCandidates(db, tenant.id, now)
        if (lifecycleCandidates.length > 0) {
          const lifecycleState = await readLifecycleState(db, tenant.id, lifecycleCandidates.map((order) => order.id))
          for (const candidate of pickLifecycleDriftedOrders({ orders: lifecycleCandidates, now, ...lifecycleState }).slice(0, budget)) {
            budget -= 1
            const outcome = await sweepLifecycleOrder(tenant.id, candidate)
            if (outcome === 'restored') summary.restored += 1
            else if (outcome === 'redepleted') summary.redepleted += 1
            else summary.failed += 1
          }
        }
      }
    } catch (sweepError) {
      reportStockFailure({ tenantId: tenant.id, operation: 'sweep_order_stock' }, sweepError)
      summary.failed += 1
    }
  }
  return summary
}
