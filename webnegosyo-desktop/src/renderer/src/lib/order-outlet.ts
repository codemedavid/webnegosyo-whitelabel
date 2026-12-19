/**
 * Which branch a counter sale belongs to, as the desktop till writes it.
 *
 * Mirror of `webnegosyo-app/lib/order-outlet.ts` (and, through it, the web's
 * `src/lib/outlets/order-outlet.ts`). The packages share no build, so the keys
 * are duplicated; **keep the three in sync**.
 *
 * The till must stamp the branch: since the desktop narrows a branch account's
 * Orders screen to its own branch (`branch-scope.ts`), a sale saved with no
 * branch vanished from the very cashier who rang it (no chime, no auto-print,
 * no way to move it along). Convex promotes `customerData.outlet_id` to the
 * order's `outletId` column on insert.
 */
import { ORDER_OUTLET_ID_KEY, resolveBranchScope, type BranchScopedSession } from './branch-scope'

export { ORDER_OUTLET_ID_KEY }
export const ORDER_OUTLET_NAME_KEY = 'outlet_name'

export interface OrderOutletContext {
  id: string
  name: string
}

/**
 * The branch to credit a till sale to: the account's own branch, or none for a
 * store-wide account (owners, superadmins, staff without a branch), which keeps
 * today's unattributed sale. The name is only a display snapshot, so an unknown
 * name falls back to the id rather than dropping the branch.
 */
export function tillOutletContext(
  session: BranchScopedSession & { outletName?: string | null }
): OrderOutletContext | null {
  const scope = resolveBranchScope(session)
  if (scope.kind !== 'branch') return null
  const name = typeof session.outletName === 'string' ? session.outletName.trim() : ''
  return { id: scope.outletId, name: name === '' ? scope.outletId : name }
}

/** Stamp the branch onto a sale's `customerData`; with none, strip stray branch keys. */
export function withOrderOutlet(
  customerData: Record<string, unknown> | undefined,
  outlet: OrderOutletContext | null | undefined
): Record<string, unknown> {
  if (!outlet) {
    const clean = { ...(customerData ?? {}) }
    delete clean[ORDER_OUTLET_ID_KEY]
    delete clean[ORDER_OUTLET_NAME_KEY]
    return clean
  }
  return {
    ...(customerData ?? {}),
    // Written last so a caller-supplied `outlet_id` cannot survive.
    [ORDER_OUTLET_ID_KEY]: outlet.id,
    [ORDER_OUTLET_NAME_KEY]: outlet.name,
  }
}
