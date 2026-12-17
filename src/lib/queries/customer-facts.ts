/**
 * I/O shell for the Customer Hub: ask "who ordered, when, and what" of whichever
 * database a tenant's orders and identities actually live in.
 *
 * Routing is decided by `resolveOrderBackend`, the same function checkout uses
 * to decide where to WRITE an order, so this read can never drift to a different
 * database than the one the tenant is filling.
 *
 * One asymmetry worth understanding. Unlike `menu-performance.ts`, this reader
 * never opens a tenant's own Convex or Supabase project. Customer IDENTITY is
 * resolved on the platform at capture time and recorded in
 * `customer_external_orders`; a foreign backend holds orders but has no notion
 * of which guest they belong to. So the ledger IS the projection for those
 * tenants, and the only routing decision is which platform table to read.
 *
 * A read that fails returns EMPTY plus a coverage note saying so. It never falls
 * back to another source: answering authoritatively from the wrong place is how
 * the superadmin dashboard came to report zeros for every Convex restaurant.
 *
 * All arithmetic lives in the pure `customer-order-facts.ts`.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ledgerRowToFact,
  platformOrderToFact,
  type CustomerOrderFact,
  type ExternalLedgerFactRow,
  type PlatformOrderFactRow,
  type PlatformOrderItemFactRow,
} from '@/lib/customer-order-facts'
import { resolveOrderBackend, type OrderBackendTenantFields } from '@/lib/order-backend'
import { readPagesConcurrently } from '@/lib/dashboard/paged-read'

const DAY_MS = 24 * 60 * 60 * 1000
/** PostgREST's `max-rows` on the platform project; a larger page would end the read early. */
const PAGE_SIZE = 1000
/** Bound a request's memory; disclose partial history for larger stores. */
const ROW_LIMIT = 100_000
/**
 * The Reports tab reads a store's whole history, and the merchant app gives up
 * after a deadline. Read one page after another, a 10,000-order store took
 * ~22 s (2026-10-22), so pages are read side by side.
 */
const ORDER_PAGE_CONCURRENCY = 6

const ORDERS_SELECT =
  'id, customer_id, customer_contact, status, payment_status, outlet_id, total, created_at, updated_at, source'
/**
 * Line items ride along with their order page (a PostgREST embed over the
 * `order_items.order_id` foreign key). They used to be a second pass of
 * `.in('order_id', <150 ids>)` reads: 17,800 orders meant 119 more round trips,
 * and that pass alone took ~8 s of Gungjeon's ~14 s dashboard (2026-11-24),
 * past the app's deadline. Embedded rows are not subject to `max-rows`, so an
 * order with more than 1000 lines still comes back whole.
 */
const ORDERS_WITH_ITEMS_SELECT = `${ORDERS_SELECT}, order_items(menu_item_id, menu_item_name, quantity, price)`
const LEDGER_SELECT =
  'backend, external_order_id, customer_id, source, status, payment_status, outlet_id, total, ordered_at, completed_at, updated_at, items'

/** Tenant columns needed to decide where this tenant's orders are. */
export type CustomerFactsTenant = OrderBackendTenantFields & { id: string }

export interface CustomerFactsCoverage {
  complete: boolean
  note?: string
}

export interface CustomerFactsResult {
  facts: CustomerOrderFact[]
  coverage: CustomerFactsCoverage
}

export interface FetchCustomerOrderFactsOptions {
  days: number
  /** Required for retention and cadence: a reporting window is not a history limit. */
  includeLifetime?: boolean
  /** Narrow to a single branch; omitted means the whole business. */
  outletId?: string | null
  /** Service-role client for the shared platform project. */
  platformClient?: SupabaseClient
  now?: Date
}

/** An empty result that explains itself instead of looking like "no customers". */
function unavailable(note: string): CustomerFactsResult {
  return { facts: [], coverage: { complete: false, note } }
}

function windowStartISO(days: number, now: Date): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString()
}

function truncationNote(count: number): CustomerFactsCoverage {
  return count >= ROW_LIMIT
    ? {
        complete: false,
        note: `Only the most recent ${ROW_LIMIT} orders were read, so older orders in this window are not counted.`,
      }
    : { complete: true }
}

async function readPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const data: T[] = []
  for (let from = 0; from < ROW_LIMIT; from += PAGE_SIZE) {
    const result = await page(from, from + PAGE_SIZE - 1)
    if (result.error) return { data: [], error: result.error }
    data.push(...(result.data ?? []))
    if ((result.data?.length ?? 0) < PAGE_SIZE) break
  }
  return { data, error: null }
}

type PlatformOrderWithItemsRow = PlatformOrderFactRow & { order_items?: PlatformOrderItemFactRow[] | null }

interface PlatformOrdersRead {
  orders: PlatformOrderWithItemsRow[]
  error: string | null
  truncated: boolean
}

/**
 * Oldest first, so an order placed while the pages are being read lands AFTER
 * every page instead of shifting the rows under them: newest-first offsets let
 * one new order push a row into a page that was already read (counted twice)
 * or out of one that was not yet (lost). An order synced late with an old
 * timestamp can still shift a row, so ids are de-duplicated as a backstop.
 */
async function readPlatformOrders(
  client: SupabaseClient,
  tenantId: string,
  options: Required<Pick<FetchCustomerOrderFactsOptions, 'days' | 'now'>> & { outletId?: string | null; includeLifetime?: boolean },
  withItems: boolean,
): Promise<PlatformOrdersRead> {
  // A fresh builder per page: a builder's range is mutable, so pages read side
  // by side must not share one.
  const page = (from: number, to: number) => {
    let query = client
      .from('orders')
      .select(withItems ? ORDERS_WITH_ITEMS_SELECT : ORDERS_SELECT)
      .eq('tenant_id', tenantId)
    if (!options.includeLifetime) query = query.gte('created_at', windowStartISO(options.days, options.now))
    if (options.outletId) query = query.eq('outlet_id', options.outletId)
    return query.order('created_at', { ascending: true }).order('id').range(from, to)
  }
  const { rows, error, truncated } = await readPagesConcurrently<PlatformOrderWithItemsRow>(
    page as never,
    { pageSize: PAGE_SIZE, maxRows: ROW_LIMIT, concurrency: ORDER_PAGE_CONCURRENCY },
  )
  const seen = new Set<string>()
  const unique = rows.filter((order) => !seen.has(order.id) && Boolean(seen.add(order.id)))
  return { orders: unique.reverse(), error, truncated }
}

/** Orders and their line items from the platform database. */
async function fetchPlatformFacts(
  client: SupabaseClient,
  tenantId: string,
  options: Required<Pick<FetchCustomerOrderFactsOptions, 'days' | 'now'>> & { outletId?: string | null; includeLifetime?: boolean },
): Promise<CustomerFactsResult> {
  const withItems = await readPlatformOrders(client, tenantId, options, true)

  if (!withItems.error) {
    return {
      facts: withItems.orders.map((order) => platformOrderToFact(order, order.order_items ?? [])),
      coverage: withItems.truncated
        ? { complete: false, note: `Only the first ${ROW_LIMIT} orders were read, so the newest orders are not counted.` }
        : { complete: true },
    }
  }

  // Totals and visit dates are still true without line items; only the
  // favourite-item ranking degrades, so say so rather than losing the window.
  const plain = await readPlatformOrders(client, tenantId, options, false)
  if (plain.error) {
    return unavailable(`Order database could not be reached: ${plain.error}`)
  }
  return {
    facts: plain.orders.map((order) => platformOrderToFact(order, [])),
    coverage: {
      complete: false,
      note: `Order items could not be read, so favourite items are unavailable: ${withItems.error}`,
    },
  }
}

/** The platform-side ledger rows for a tenant whose orders live elsewhere. */
async function fetchLedgerFacts(
  client: SupabaseClient,
  tenantId: string,
  backend: 'convex' | 'tenant_supabase',
  options: Required<Pick<FetchCustomerOrderFactsOptions, 'days' | 'now'>> & { outletId?: string | null; includeLifetime?: boolean },
): Promise<CustomerFactsResult> {
  let query = client
    .from('customer_external_orders')
    .select(LEDGER_SELECT)
    .eq('tenant_id', tenantId)
    .eq('backend', backend)

  if (!options.includeLifetime) query = query.gte('ordered_at', windowStartISO(options.days, options.now))

  if (options.outletId) query = query.eq('outlet_id', options.outletId)

  query = query.order('ordered_at', { ascending: false }).order('external_order_id')
  const { data, error } = await readPages((from, to) => query.range(from, to))

  if (error) {
    return unavailable(`Customer ledger could not be reached: ${error.message}`)
  }

  const rows = (data ?? []) as unknown as ExternalLedgerFactRow[]
  return {
    facts: rows.map((row) => ledgerRowToFact({ ...row, backend })),
    coverage: {
      complete: false,
      note: [truncationNote(rows.length).note,
        'External history contains identified customers only; anonymous-order coverage cannot be measured.']
        .filter(Boolean).join(' '),
    },
  }
}

/**
 * Customer order facts for a tenant over the trailing `days`, read from whichever
 * source holds that tenant's identified orders.
 */
export async function fetchCustomerOrderFacts(
  tenant: CustomerFactsTenant,
  options: FetchCustomerOrderFactsOptions,
): Promise<CustomerFactsResult> {
  const { platformClient, outletId = null, days, now = new Date() } = options

  if (!platformClient) {
    return unavailable('No platform database client was provided for this read.')
  }

  const backend = resolveOrderBackend(tenant)
  const window = { days, now, outletId, includeLifetime: options.includeLifetime }

  if (backend === 'convex') {
    return fetchLedgerFacts(platformClient, tenant.id, 'convex', window)
  }
  return fetchPlatformFacts(platformClient, tenant.id, window)
}
