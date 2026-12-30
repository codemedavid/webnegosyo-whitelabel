/**
 * Server-side service for the stock movement ledger.
 *
 * The ledger is append-only and `inventory_items.current_qty` is a running
 * total maintained by a database trigger (migration 20260726120000). Nothing
 * here writes `current_qty` directly — the trigger applies the delta inside the
 * insert, so two concurrent movements serialize on the item row instead of
 * racing through a read-modify-write here.
 *
 * The client sends a magnitude and a reason; the *signed* delta is resolved
 * here against the quantity read in this request, never a figure the client
 * happened to be holding.
 */

import type { StockLevelInput } from '@/lib/inventory/low-stock'
import { invalidateStockCeilings } from '@/lib/inventory/ceilings-cache'
import { createClient } from '@/lib/supabase/server'
import { reportStockFailure } from '@/lib/inventory/stock-failure-report'
import { auditManualMovement, type ManualMovementAudit } from '@/lib/inventory/stock-audit-service'
import type { StockAuditSource } from '@/lib/inventory/stock-audit'
import { verifyTenantPermission } from '@/lib/admin-service'
import { INVENTORY_ITEM_COLUMNS, STOCK_MOVEMENT_COLUMNS } from '@/lib/inventory/cost-columns'
import { withItemCosts, withMovementCosts } from '@/lib/inventory/item-costs'
import { PERMISSION_REFUSALS, requireGrant } from '@/lib/inventory/permission-gate'
import {
  canSeeCosts,
  withoutUnitCost,
  movementInputForCaller,
  movementResultForCaller,
} from '@/lib/inventory/cost-visibility'
import type { InventoryItem, InventoryUnitRow, StockMovement } from '@/types/database'
import {
  stockMovementInputSchema,
  type StockMovementInput,
} from '@/lib/inventory/schemas'
import { resolveMovementDelta } from '@/lib/inventory/stock-ledger'
import {
  convertQuantity,
  convertUnitCost,
  type InventoryUnit,
} from '@/lib/inventory/unit-conversion'
import { resolveMovementBranch } from '@/lib/inventory/branch-stock-view'
import {
  resolveBranchScope,
  type BranchScope,
  type BranchScopedUser,
} from '@/lib/outlets/branch-scope'

export { stockMovementInputSchema, type StockMovementInput }

function toUnit(row: InventoryUnitRow): InventoryUnit {
  return {
    id: row.id,
    name: row.name,
    abbreviation: row.abbreviation,
    dimension: row.dimension,
    to_base_factor: row.to_base_factor,
  }
}

/** Alerting must never unwind a movement the merchant already recorded. */
export async function notifyStockLevelChanges(
  tenantId: string,
  items: readonly StockLevelInput[],
  deltas: ReadonlyMap<string, number>,
  outletId?: string | null,
): Promise<void> {
  try {
    const { processStockLevelChanges } = await import('@/lib/inventory/stock-alerts-service')
    await processStockLevelChanges(tenantId, items, deltas, outletId)
  } catch (error) {
    reportStockFailure({ tenantId, operation: 'stock_level_alerting' }, error)
  }
}

/**
 * Any Supabase client already scoped to the caller — the cookie-bound server
 * client on the web, a Bearer-token client for the merchant app.
 */
type StockMovementClient = Awaited<ReturnType<typeof createClient>>

export interface StockMovementResult {
  movement: StockMovement
  /** The item as it stands after the movement, for the caller to display. */
  item: InventoryItem
  /**
   * True when this request was a retry of one already written (same
   * `client_request_id`): nothing new was recorded, and `movement` is the
   * original. The merchant sees success either way — the delivery IS recorded.
   */
  alreadyRecorded?: boolean
}

/**
 * Recent movements for one ingredient, newest first. Stock history is
 * `inventory`; the delivery price on each line is `costs`, left out without it.
 */
export async function getStockMovements(
  tenantId: string,
  inventoryItemId: string,
  limit = 20,
): Promise<StockMovement[]> {
  const { userRole } = await requireGrant(tenantId, 'inventory', 'view', PERMISSION_REFUSALS.stockHistory)
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('stock_movements')
    .select(STOCK_MOVEMENT_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('inventory_item_id', inventoryItemId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  const rows = (data ?? []) as unknown as Array<Omit<StockMovement, 'unit_cost'>>
  // The delivery price is `costs`: read only for a holder, through the gated reader.
  if (canSeeCosts(userRole)) return withMovementCosts(supabase, tenantId, rows)
  // Not selected, and stripped anyway: a price must never reach an account without `costs`.
  return withoutUnitCost(rows as Array<Partial<StockMovement>>) as unknown as StockMovement[]
}

/**
 * Append one movement to the ledger. Returns the movement and the item as it
 * stands afterwards, so the caller displays the server's figure rather than
 * guessing at the new total.
 */
export async function recordStockMovement(
  tenantId: string,
  input: StockMovementInput,
): Promise<StockMovementResult> {
  const { userRole } = await requireGrant(tenantId, 'inventory', 'create', PERMISSION_REFUSALS.recordStock)
  const supabase = await createClient()
  const result = await recordStockMovementWith(supabase, tenantId, movementInputForCaller(input, userRole))
  if (!canSeeCosts(userRole)) return movementResultForCaller(result, userRole)

  // A `costs` holder sees the prices: the ledger's own figure for the movement
  // and the ingredient's blended cost, through the gated readers.
  const [movement] = await withMovementCosts(supabase, tenantId, [result.movement])
  const [item] = await withItemCosts(supabase, tenantId, [result.item])
  return movementResultForCaller({ ...result, movement, item }, userRole)
}

/**
 * The movement itself, against a caller-supplied client.
 *
 * Split out for the merchant app, which arrives with a Bearer token and no
 * cookies, so it can neither use the cookie-bound server client nor
 * `verifyTenantPermission` — it authorizes itself at the route and hands the
 * resulting client in here.
 *
 * Sharing this body is the point. RLS would let the app insert into
 * `stock_movements` directly, but the signed delta, the moving-average cost and
 * the alert/auto-86 pass all live here; a direct insert would skip two of them
 * and resolve the third from a figure the phone happened to be holding.
 *
 * Authorization is the caller's responsibility and must already have happened.
 */
/**
 * Who is entering this movement, or `null` if nobody can be named.
 *
 * The daily report can say ₱500 of beef went missing on Tuesday; without this
 * nothing says who counted the shelf that day, and shrinkage is only
 * actionable against a person and a time.
 *
 * Never throws. Attribution is secondary to the count itself: refusing to
 * record a stocktake because the identity lookup failed would leave a wrong
 * quantity on the shelf, which is worse than an unattributed row. A service
 * client — the order pipeline's — legitimately has no user, and a `sale` is
 * deducted by the system rather than by a person, so anonymous is the correct
 * answer there rather than a fallback.
 */
/**
 * Who is recording a movement, when the caller already knows.
 *
 * A route that authorized the call has ALREADY verified the JWT and read the
 * `app_users` row that decides the branch. Without this the service repeats
 * both: `auth.getUser()` is a round trip to the auth server rather than a local
 * token decode, and a stocktake from the phone made three of them in sequence
 * before writing anything. That was most of the spinner the merchant watched.
 *
 * Passing it changes nothing about who may write what. The scope still comes
 * from `app_users` server-side; it is simply read once instead of twice.
 */
export interface MovementActor {
  /** `null` for a system write with no person behind it. */
  userId: string | null
  scope: BranchScope
  /** Which surface recorded it, for the audit log. Absent = the web admin. */
  source?: StockAuditSource
}

async function resolveActingUserId(supabase: StockMovementClient): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.getUser()
    if (error) return null
    return data.user?.id ?? null
  } catch {
    return null
  }
}

/**
 * The branch scope of whoever is recording this movement.
 *
 * Resolved from `app_users` rather than taken from the caller, for the same
 * reason the POS route resolves it server-side: a client-named branch on a
 * write path would let one shop move another's stock.
 *
 * Falls back to store-wide when no user can be named. That is the order
 * pipeline's service client — a `sale` is deducted by the system, not by a
 * person — and it is the behaviour every tenant has today.
 */
async function resolveActingBranchScope(
  supabase: StockMovementClient,
  tenantId: string,
): Promise<BranchScope> {
  try {
    const { data } = await supabase.auth.getUser()
    const userId = data.user?.id
    if (!userId) return { kind: 'all' }

    const { data: appUser } = await supabase
      .from('app_users')
      .select('role, is_owner, outlet_id')
      .eq('user_id', userId)
      .eq('tenant_id', tenantId)
      .single()
    if (!appUser) return { kind: 'all' }

    return resolveBranchScope(appUser as unknown as BranchScopedUser)
  } catch {
    return { kind: 'all' }
  }
}

/**
 * What ONE branch is holding of this ingredient, in stock units.
 *
 * A stocktake is a statement about a single shelf, so the figure it is
 * reconciled against has to be that shelf's. `inventory_items.current_qty` is
 * the roll-up — the sum of every branch — and resolving against it turns a
 * North manager counting 10 in a 100-unit chain into a delta of -90.
 *
 * Missing row means zero, the rule the whole stock layer shares (see
 * `stock-location.ts`) and the one the trigger's COALESCE applies: a branch
 * that has never held an ingredient holds none of it, and counting 10 there is
 * a gain of 10.
 *
 * A failed read throws rather than falling back. Every other read in this
 * function throws too, and the alternative — reconciling a count against a
 * guess — writes a wrong quantity to the shelf under the one reason whose
 * entire purpose is to be authoritative.
 */
async function readBranchOnHand(
  supabase: StockMovementClient,
  tenantId: string,
  inventoryItemId: string,
  outletId: string | null,
): Promise<number> {
  const query = supabase
    .from('inventory_stock')
    .select('current_qty')
    .eq('tenant_id', tenantId)
    .eq('inventory_item_id', inventoryItemId)

  // `.is` rather than `.eq` for the store pool: `outlet_id = NULL` matches
  // nothing in SQL, so `.eq` would silently report an empty shelf.
  const { data, error } = await (outletId === null
    ? query.is('outlet_id', null)
    : query.eq('outlet_id', outletId)
  ).maybeSingle()

  if (error) throw error
  return (data as { current_qty: number } | null)?.current_qty ?? 0
}

/**
 * Refuses an explicitly named outlet that is not this tenant's.
 *
 * `resolveMovementBranch` stops a MANAGER naming somebody else's shop, but a
 * store-wide account may name any branch — and `stock_movements.outlet_id`
 * references `outlets(id)` with no tenant scoping, so another tenant's outlet
 * id would otherwise be written straight into this tenant's ledger. Only an
 * explicitly requested outlet pays for the read: a branch resolved from the
 * actor's own `app_users` row is already tenant-bound.
 */
async function assertOutletBelongsToTenant(
  supabase: StockMovementClient,
  tenantId: string,
  outletId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from('outlets')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('id', outletId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('That branch does not belong to this store')
}

export async function recordStockMovementWith(
  supabase: StockMovementClient,
  tenantId: string,
  input: StockMovementInput,
  actor?: MovementActor,
): Promise<StockMovementResult> {
  const result = await writeStockMovement(supabase, tenantId, input, actor)
  // The shelf changed: diners' cached ceilings (`ceilings-cache.ts`) are dropped. Never throws.
  await invalidateStockCeilings(tenantId)
  return result
}

async function writeStockMovement(
  supabase: StockMovementClient,
  tenantId: string,
  input: StockMovementInput,
  actor?: MovementActor,
): Promise<StockMovementResult> {
  const validated = stockMovementInputSchema.parse(input)

  // Throws for a manager naming somebody else's shop, before anything is read
  // or written — a refused movement must leave no trace.
  //
  // The scope is the SERVER's answer either way: supplied by a route that read
  // `app_users` itself, or read here. What it must never be is the phone's.
  const outletId = resolveMovementBranch(
    validated.outlet_id,
    actor?.scope ?? (await resolveActingBranchScope(supabase, tenantId)),
  )

  // An explicit branch choice is honored, but only after it is proven to be
  // one of this tenant's shelves — and before anything is read or written.
  const wasOutletRequested =
    typeof validated.outlet_id === 'string' && validated.outlet_id.trim() !== ''
  if (wasOutletRequested && outletId !== null) {
    await assertOutletBelongsToTenant(supabase, tenantId, outletId)
  }

  const { data: itemRow, error: itemError } = await supabase
    .from('inventory_items')
    .select(INVENTORY_ITEM_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', validated.inventory_item_id)
    .single()
  if (itemError) throw itemError
  // Nothing on this path reads the price (the ledger blends it under the row
  // lock), so the item is carried without it; results that reach a caller get it
  // back through `itemForResult`.
  const item = { ...(itemRow as unknown as Omit<InventoryItem, 'unit_cost'>), unit_cost: 0 } as InventoryItem

  const { data: unitRows, error: unitError } = await supabase
    .from('inventory_units')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('id', [validated.unit_id, item.stock_unit_id])
  if (unitError) throw unitError

  const units = (unitRows ?? []) as unknown as InventoryUnitRow[]
  const enteredUnit = units.find((u) => u.id === validated.unit_id)
  const stockUnit = units.find((u) => u.id === item.stock_unit_id)
  if (!enteredUnit || !stockUnit) {
    throw new Error('The movement unit could not be resolved for this ingredient')
  }

  // Only a stocktake reconciles against a standing quantity, and it reconciles
  // against ONE SHELF's — `item.current_qty` is the roll-up across every
  // branch. So only a stocktake pays for the extra read.
  const reconcileAgainst =
    validated.reason === 'stocktake'
      ? await readBranchOnHand(supabase, tenantId, validated.inventory_item_id, outletId)
      : item.current_qty

  // Throws on a unit that cannot convert (pieces against weight or volume).
  const quantityDelta = resolveMovementDelta({
    reason: validated.reason,
    quantity: validated.quantity,
    unit: toUnit(enteredUnit),
    stockUnit: toUnit(stockUnit),
    currentQty: reconcileAgainst,
  })

  // The count itself, converted to the stock unit — an absolute, so unlike
  // `quantityDelta` it does not depend on when it was read.
  const countedInStockUnit = convertQuantity(
    validated.quantity,
    toUnit(enteredUnit),
    toUnit(stockUnit),
  )

  // The merchant prices a delivery in the unit they buy in (P120 per kg) but
  // `unit_cost` is per STOCK unit, because every figure that consumes it — the
  // moving average, recipe cost, and the report's COGS — pairs it with a
  // quantity already converted to stock units. Storing the typed price verbatim
  // was the 1000x defect: it looks correct on the receiving screen and only
  // surfaces three screens away as an impossible food cost.
  const unitCostInStockUnit =
    validated.unit_cost === undefined
      ? undefined
      : convertUnitCost(validated.unit_cost, toUnit(enteredUnit), toUnit(stockUnit))

  const actingUserId = actor ? actor.userId : await resolveActingUserId(supabase)

  const { data: movementRow, error: movementError } = await supabase
    .from('stock_movements')
    .insert({
      created_by: actingUserId,
      tenant_id: tenantId,
      inventory_item_id: validated.inventory_item_id,
      outlet_id: outletId,
      reason: validated.reason,
      quantity_delta: quantityDelta,
      // A stocktake states WHAT WAS COUNTED and lets the trigger subtract,
      // under the row lock, from the figure the update is about to change.
      // Computing the difference here uses `item.current_qty` read earlier in
      // this request, so anything landing in that gap is absorbed silently: a
      // probe counted 900, a sale of 50 arrived mid-flight, and the shelf ended
      // at 850 — the one movement whose whole purpose is to be authoritative,
      // quietly wrong. `quantity_delta` above is still sent and is what an
      // un-migrated database will use; the trigger overwrites it.
      //
      // Only a stocktake may carry a target. A delivery is a RELATIVE movement:
      // letting it state an absolute would make two deliveries in a row
      // overwrite each other instead of accumulating.
      target_qty: validated.reason === 'stocktake' ? countedInStockUnit : null,
      entered_quantity: validated.quantity,
      entered_unit_id: validated.unit_id,
      unit_cost: unitCostInStockUnit ?? null,
      note: validated.note ?? null,
      order_id: validated.order_id ?? null,
      // Which count this belonged to, when it belonged to one. Without it the
      // session has no members and reads as abandoned however thoroughly the
      // shelf was actually counted. The schema has already refused any reason
      // but `stocktake`.
      inventory_count_id: validated.inventory_count_id ?? null,
      client_request_id: validated.client_request_id ?? null,
    } as never)
    .select(STOCK_MOVEMENT_COLUMNS)
    .single()
  if (movementError) {
    // The unique index on (tenant_id, client_request_id) refused a retry of a
    // save that already landed. Answer with the original rather than an error:
    // the merchant's delivery IS recorded, and an error would invite a third try.
    if (validated.client_request_id && isUniqueViolation(movementError)) {
      return readAlreadyRecorded(supabase, tenantId, validated.client_request_id, item)
    }
    throw movementError
  }
  // Prices are not part of this result: they come back through the `costs`-gated
  // reader, added by `recordStockMovement` for a caller who holds the key.
  const movement = { ...(movementRow as unknown as Omit<StockMovement, 'unit_cost'>), unit_cost: null } as StockMovement

  // A delivery's price is blended into the average cost by the ledger trigger,
  // under the row lock, from the per-stock-unit price written above
  // (`movingAverageUnitCost` is the reference it mirrors). Blending here again
  // from `item`, read before the insert, would race a second delivery.

  // A merchant wasting the last of an ingredient crosses the same line an order
  // does, so the alert path hangs off both writers. It reads the item as it
  // stood before the movement, paired with the delta just applied.
  // The branch the movement was written to, so the alert is about the shelf
  // that actually changed rather than the chain total.
  await notifyStockLevelChanges(tenantId, [item], new Map([[item.id, quantityDelta]]), outletId)

  await auditManualMovement(supabase, {
    tenantId,
    movement: movement as unknown as ManualMovementAudit['movement'],
    ingredientName: item.name,
    context: { source: actor?.source ?? 'web_admin', actorUserId: actingUserId },
  })

  const { data: updatedRow, error: refreshError } = await supabase
    .from('inventory_items')
    .select(INVENTORY_ITEM_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', validated.inventory_item_id)
    .single()
  if (refreshError) throw refreshError

  return { movement, item: { ...(updatedRow as unknown as Omit<InventoryItem, 'unit_cost'>), unit_cost: 0 } }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505'
}

/** The movement a retried request already wrote, and the item as it stands. */
async function readAlreadyRecorded(
  supabase: StockMovementClient,
  tenantId: string,
  clientRequestId: string,
  item: InventoryItem,
): Promise<StockMovementResult> {
  const { data: original, error } = await supabase
    .from('stock_movements')
    .select(STOCK_MOVEMENT_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('client_request_id', clientRequestId)
    .single()
  if (error) throw error

  const { data: current } = await supabase
    .from('inventory_items')
    .select(INVENTORY_ITEM_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('id', item.id)
    .single()

  return {
    movement: { ...(original as unknown as Omit<StockMovement, 'unit_cost'>), unit_cost: null } as StockMovement,
    item: current ? { ...(current as unknown as Omit<InventoryItem, 'unit_cost'>), unit_cost: 0 } : item,
    alreadyRecorded: true,
  }
}

/**
 * Put a cancelled order's ingredients back on the shelf, for callers that
 * cancel an order outside `updateOrderStatus`.
 *
 * The web admin cancels a Convex-held order straight through the Convex
 * mutation (see `convex-order-sheet.tsx`), so it never reaches the platform
 * order path where stock is restored. Without this, the same cancellation
 * returned stock from the merchant app but not from the web console.
 *
 * Authorization is checked here and deliberately BEFORE the reversal: the
 * reversal writes to a tenant's ledger, so a check that ran afterwards would
 * already have leaked. The reversal itself is best-effort — a stock write must
 * never make an order un-cancellable.
 *
 * The order must already be cancelled, read from its own backend — never taken
 * on the caller's word. Reversing a LIVE order's stock would hide what left
 * the shelf and burn the void claim its real cancellation needs later.
 */
export async function restoreOrderStock(
  tenantId: string,
  orderId: string,
): Promise<void> {
  const { user } = await verifyTenantPermission(tenantId, 'orders')
  const { readStoredOrderLifecycle, isCancelledOrder } = await import('@/lib/order-lifecycle-read')
  if (!isCancelledOrder(await readStoredOrderLifecycle(tenantId, orderId))) {
    throw new Error('Stock can only be restored for a cancelled order')
  }
  const { reverseOrderStockBestEffort } = await import(
    '@/lib/inventory/order-stock-service'
  )
  await reverseOrderStockBestEffort(tenantId, orderId, {
    source: 'web_admin',
    actorUserId: user?.id ?? null,
  })
}
