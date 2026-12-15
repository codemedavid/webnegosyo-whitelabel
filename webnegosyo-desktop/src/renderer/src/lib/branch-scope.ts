/**
 * Which branch's orders this desktop session may see.
 *
 * Mirror of `webnegosyo-app/lib/branch-scope.ts` (and, through it, the web's
 * `src/lib/outlets/branch-scope.ts`). The packages share no build, so the rule
 * is duplicated; **keep the three in sync**. Before this existed the desktop
 * read no branch at all, so a branch-only account saw, chimed for and
 * auto-printed every branch's orders.
 *
 * Orders come from Convex, where the branch is the `outletId` column or the
 * `outlet_id` key inside `customerData`.
 */

/** Key the branch travels under inside `customerData` (same as the merchant app). */
export const ORDER_OUTLET_ID_KEY = 'outlet_id'

export interface BranchScopedSession {
  /** Branch this account is confined to; null = the whole store. */
  outletId?: string | null
  role?: string | null
  isOwner?: boolean | null
}

export type BranchScope = { kind: 'all' } | { kind: 'branch'; outletId: string }

export interface ScopedOrderLike {
  outlet_id?: string | null
  outletId?: string | null
  customerData?: unknown
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Owners and superadmins are never confined; any other account with a branch is. */
export function resolveBranchScope(session: BranchScopedSession): BranchScope {
  if (session.role === 'superadmin' || session.isOwner) return { kind: 'all' }
  const outletId = trimmed(session.outletId)
  return outletId === '' ? { kind: 'all' } : { kind: 'branch', outletId }
}

/** The branch that took this order, or null when none was recorded. */
export function getOrderOutletId(order: ScopedOrderLike | null | undefined): string | null {
  if (!order) return null
  const fromColumn = trimmed(order.outlet_id) || trimmed(order.outletId)
  if (fromColumn !== '') return fromColumn
  const blob = order.customerData
  if (typeof blob !== 'object' || blob === null || Array.isArray(blob)) return null
  const fromBlob = trimmed((blob as Record<string, unknown>)[ORDER_OUTLET_ID_KEY])
  return fromBlob === '' ? null : fromBlob
}

/** An unattributed order is hidden from a branch account: that branch did not take it. */
export function isOrderInScope(scope: BranchScope, order: object | null | undefined): boolean {
  if (scope.kind === 'all') return true
  return getOrderOutletId(order as ScopedOrderLike) === scope.outletId
}

/**
 * The live queue narrowed to the scope. `undefined` (still loading) stays
 * `undefined` so the screen keeps its loading state; an all-branch scope gets
 * the same object back.
 */
export function scopeQueue<K extends string, T extends object>(
  scope: BranchScope,
  queue: Record<K, T[]> | undefined
): Record<K, T[]> | undefined {
  if (!queue || scope.kind === 'all') return queue
  const scoped = {} as Record<K, T[]>
  for (const key of Object.keys(queue) as K[]) {
    const orders = queue[key]
    scoped[key] = Array.isArray(orders) ? orders.filter((order) => isOrderInScope(scope, order)) : orders
  }
  return scoped
}
