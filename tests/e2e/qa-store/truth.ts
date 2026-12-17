/**
 * "What the database says" for a QA store, read the way the product reads it:
 * sales through `report_sales_summary` AS THE OWNER (RLS + the `reports` key
 * apply) and AS THE BRANCH-LOCKED ACCOUNT, everything else with the service
 * role scoped to the store. The scenario pass compares every screen against
 * this, and the before/after difference is the "what happens if…" answer.
 *
 * Node-only (no Playwright), so `npm run qa:truth` can print it too.
 */
import { isCompletedSale, toSaleChannel } from '../../../src/lib/dashboard/sale-record'
import { summarizeOrderStats } from '../../../src/lib/order-stats'
import { readManifest, serviceClient, signedInClient, type AdminClient, type QaManifest } from '../../../scripts/qa-store/lib'

export interface SalesFigures {
  orders: number
  netCents: number
  discountCents: number
  refundCents: number
  deliveryCents: number
  collectedCents: number
  unpaidCents: number
  voidOrders: number
}

export interface Truth {
  at: string
  window: { from: string; to: string }
  /** Whole store, today (Manila), read as the owner. */
  today: SalesFigures
  /** Today per branch, read as the owner with p_outlet. */
  todayByBranch: { a: SalesFigures; b: SalesFigures }
  /** Today as the Branch B account sees it (must equal todayByBranch.b). */
  branchAccountToday: SalesFigures | { error: string }
  /** Last 14 days, whole store. */
  fortnight: SalesFigures
  ordersByStatus: Record<string, number>
  /**
   * Each dashboard number by ITS OWN definition, computed from today's rows with the
   * product's own functions — so a screen is checked against what it claims to show:
   *  - completed: Dashboard "Sales"/"Orders" tiles = completed sales only
   *    (online order handed over, counter sale paid; `isCompletedSale`), order totals
   *  - liveStrip: "N placed today · ₱X" = every order not cancelled (`summarizeOrderStats`)
   */
  dashboard: { completedOrders: number; completedCents: number; liveOrders: number; liveCents: number }
  /** Ingredient name → shelf qty per branch. */
  stock: Record<string, { a: number; b: number }>
  /** Dish name → is_available. */
  availability: Record<string, boolean>
  customers: number
  loyaltyMembers: number
  loyaltyStamps: number
}

const MANILA_MS = 8 * 3_600_000

export function manilaDayWindow(now = new Date(), daysBack = 0): { from: string; to: string } {
  const manila = new Date(now.getTime() + MANILA_MS)
  const start = Date.UTC(manila.getUTCFullYear(), manila.getUTCMonth(), manila.getUTCDate()) - MANILA_MS
  return { from: new Date(start - daysBack * 86_400_000).toISOString(), to: new Date(start + 86_400_000).toISOString() }
}

function toFigures(row: Record<string, unknown> | undefined): SalesFigures {
  const n = (key: string) => Number(row?.[key] ?? 0)
  return {
    orders: n('orders'),
    netCents: n('net_cents'),
    discountCents: n('discount_cents'),
    refundCents: n('refund_cents'),
    deliveryCents: n('delivery_cents'),
    collectedCents: n('collected_cents'),
    unpaidCents: n('unpaid_cents'),
    voidOrders: n('void_orders'),
  }
}

async function summary(client: AdminClient, tenantId: string, window: { from: string; to: string }, outlet: string | null = null): Promise<SalesFigures> {
  const { data, error } = await client.rpc('report_sales_summary' as never, { p_tenant: tenantId, p_from: window.from, p_to: window.to, p_outlet: outlet } as never)
  if (error) throw new Error(`report_sales_summary: ${error.message}`)
  return toFigures((data as unknown as Record<string, unknown>[])?.[0])
}

const clients = new Map<string, Promise<AdminClient>>()
function as(manifest: QaManifest, key: string): Promise<AdminClient> {
  const account = manifest.accounts.find((entry) => entry.key === key)
  if (!account) throw new Error(`no ${key} account`)
  const cacheKey = `${manifest.slug}:${key}`
  if (!clients.has(cacheKey)) clients.set(cacheKey, signedInClient(account.email, account.password))
  return clients.get(cacheKey)!
}

export async function readTruth(manifest: QaManifest, now = new Date()): Promise<Truth> {
  const db = serviceClient()
  const owner = await as(manifest, 'owner')
  const today = manilaDayWindow(now)
  const fortnightWindow = manilaDayWindow(now, 13)

  const [todayAll, todayA, todayB, fortnight] = await Promise.all([
    summary(owner, manifest.tenantId, today),
    summary(owner, manifest.tenantId, today, manifest.outlets.a),
    summary(owner, manifest.tenantId, today, manifest.outlets.b),
    summary(owner, manifest.tenantId, fortnightWindow),
  ])
  let branchAccountToday: Truth['branchAccountToday']
  try {
    branchAccountToday = await summary(await as(manifest, 'branch'), manifest.tenantId, today, manifest.outlets.b)
  } catch (error) {
    branchAccountToday = { error: error instanceof Error ? error.message : String(error) }
  }

  const { data: orders } = await db.from('orders').select('status, payment_status, source, total').eq('tenant_id', manifest.tenantId).gte('created_at', today.from).lt('created_at', today.to).limit(1000)
  const ordersByStatus: Record<string, number> = {}
  for (const row of orders ?? []) ordersByStatus[String(row.status)] = (ordersByStatus[String(row.status)] ?? 0) + 1

  const rows = orders ?? []
  const completed = rows.filter((row) => isCompletedSale({ status: String(row.status), paymentStatus: (row.payment_status as string | null) ?? null, channel: toSaleChannel(row.source as string | null), total: Number(row.total ?? 0) }))
  const strip = summarizeOrderStats(rows.map((row) => ({ status: String(row.status), total: Number(row.total ?? 0) })))
  const cents = (value: number) => Math.round(value * 100)
  const dashboard = {
    completedOrders: completed.length,
    completedCents: completed.reduce((sum, row) => sum + cents(Number(row.total ?? 0)), 0),
    liveOrders: strip.todayOrders,
    liveCents: cents(strip.todayRevenue),
  }

  const { data: shelves } = await db.from('inventory_stock').select('inventory_item_id, outlet_id, current_qty').eq('tenant_id', manifest.tenantId)
  const nameById = Object.fromEntries(Object.entries(manifest.ingredients).map(([name, id]) => [id, name]))
  const stock: Truth['stock'] = Object.fromEntries(Object.keys(manifest.ingredients).map((name) => [name, { a: 0, b: 0 }]))
  for (const row of shelves ?? []) {
    const name = nameById[row.inventory_item_id as string]
    if (!name) continue
    const branch = row.outlet_id === manifest.outlets.a ? 'a' : row.outlet_id === manifest.outlets.b ? 'b' : null
    if (branch) stock[name][branch] = Number(row.current_qty)
  }

  const { data: dishes } = await db.from('menu_items').select('name, is_available').eq('tenant_id', manifest.tenantId)
  const availability = Object.fromEntries((dishes ?? []).map((row) => [row.name as string, row.is_available !== false]))

  const { count: customers } = await db.from('customers').select('*', { count: 'exact', head: true }).eq('tenant_id', manifest.tenantId)
  const { data: balances } = await db.from('loyalty_balances').select('balance').eq('tenant_id', manifest.tenantId)

  return {
    at: now.toISOString(),
    window: today,
    today: todayAll,
    todayByBranch: { a: todayA, b: todayB },
    branchAccountToday,
    fortnight,
    ordersByStatus,
    dashboard,
    stock,
    availability,
    customers: customers ?? 0,
    loyaltyMembers: balances?.length ?? 0,
    loyaltyStamps: (balances ?? []).reduce((sum, row) => sum + Number(row.balance), 0),
  }
}

export const peso = (cents: number) => `₱${(cents / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

if (require.main === module) {
  const slug = process.argv[2] ?? process.env.QA_STORE
  ;(async () => {
    const { currentManifest } = await import('../../../scripts/qa-store/lib')
    const manifest = slug ? readManifest(slug) : currentManifest()
    console.log(JSON.stringify(await readTruth(manifest), null, 2))
  })().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
