/**
 * The reads `createOrder` (platform backend) guards its INSERT with, issued in
 * one parallel batch.
 *
 * They used to run one after another — store hours, the dishes, the order type
 * (IDOR), the payment method (IDOR), and then the order type a second time for
 * its display name, without a tenant filter. None needs another's answer, so
 * they now leave together, and the name comes from the tenant-scoped IDOR row.
 *
 * Only the reads happen here. `createOrder` still judges the answers in the
 * original order (hours, dishes, order type, payment method), so the error a
 * caller hears is unchanged.
 */

import { branchHoursSource, type BranchHoursFields } from '@/lib/outlets/branch-hours'
import type { StoreHoursSource } from '@/lib/store-open-status'

interface QueryResult<T> {
  data: T | null
  error: unknown
}

/** The slice of a Supabase client these reads use. */
export interface OrderWriteChecksClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any
}

export interface OrderWriteChecksInput {
  tenantId: string
  menuItemIds: string[]
  orderTypeId?: string
  paymentMethodId?: string
  /**
   * The branch fulfilling the order, already validated by the caller. Its own
   * hours (when it has them) replace the store's in `hoursRow`.
   */
  outletId?: string | null
}

export interface OrderWriteChecks {
  hoursRow: unknown
  menuItems: QueryResult<Array<{ id: string; name?: string }>>
  /** Null when no order type was chosen. */
  orderType: QueryResult<{ id: string; name?: string | null }> | null
  /** Null when no payment method was chosen. */
  paymentMethod: QueryResult<{ id: string }> | null
}

async function readStoreHours(client: OrderWriteChecksClient, tenantId: string): Promise<unknown> {
  const { data } = await client
    .from('tenants')
    .select('operating_hours, timezone, enforce_operating_hours, is_prelaunch')
    .eq('id', tenantId)
    .maybeSingle()
  return data
}

async function readBranchHours(
  client: OrderWriteChecksClient,
  tenantId: string,
  outletId: string | null | undefined,
): Promise<BranchHoursFields | null> {
  if (!outletId) return null
  const { data } = await client
    .from('outlets')
    .select('operating_hours, timezone')
    .eq('id', outletId)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  return (data as BranchHoursFields | null) ?? null
}

/**
 * The store's row with the branch's own week in place of the store's, when it
 * has one. Still `null` when the store row is missing, exactly as before.
 */
async function readHours(
  client: OrderWriteChecksClient,
  tenantId: string,
  outletId: string | null | undefined,
): Promise<unknown> {
  const [store, branch] = await Promise.all([
    readStoreHours(client, tenantId),
    readBranchHours(client, tenantId, outletId),
  ])
  if (!store || !branch) return store
  return branchHoursSource(store as StoreHoursSource, branch)
}

async function readMenuItems(
  client: OrderWriteChecksClient,
  tenantId: string,
  menuItemIds: string[],
): Promise<QueryResult<Array<{ id: string; name?: string }>>> {
  return client.from('menu_items').select('id, name').eq('tenant_id', tenantId).in('id', menuItemIds)
}

async function readTenantRow<T>(
  client: OrderWriteChecksClient,
  table: string,
  columns: string,
  id: string | undefined,
  tenantId: string,
): Promise<QueryResult<T> | null> {
  if (!id) return null
  return client.from(table).select(columns).eq('id', id).eq('tenant_id', tenantId).maybeSingle()
}

export async function loadOrderWriteChecks(
  client: OrderWriteChecksClient,
  input: OrderWriteChecksInput,
): Promise<OrderWriteChecks> {
  // Every read is its own async call, so a synchronous throw inside one
  // becomes a rejection Promise.all owns — never an orphaned, unhandled one.
  const [hoursRow, menuItems, orderType, paymentMethod] = await Promise.all([
    readHours(client, input.tenantId, input.outletId),
    readMenuItems(client, input.tenantId, input.menuItemIds),
    readTenantRow<{ id: string; name?: string | null }>(client, 'order_types', 'id, name', input.orderTypeId, input.tenantId),
    readTenantRow<{ id: string }>(client, 'payment_methods', 'id', input.paymentMethodId, input.tenantId),
  ])
  return {
    hoursRow,
    menuItems: { data: menuItems.data ?? null, error: menuItems.error ?? null },
    orderType: orderType ? { data: orderType.data ?? null, error: orderType.error ?? null } : null,
    paymentMethod: paymentMethod ? { data: paymentMethod.data ?? null, error: paymentMethod.error ?? null } : null,
  }
}
