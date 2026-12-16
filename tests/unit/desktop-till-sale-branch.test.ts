/**
 * @jest-environment node
 *
 * Desktop POS: a branch cashier's own till sale must stay on their Orders
 * screen. QA found (PR 178) that the till saved the sale with no branch, and
 * the branch filter then hid it from the cashier who rang it: no chime, no
 * auto-print, no way to move it along. The till now stamps the branch the way
 * the merchant app does, and Convex promotes it to the order's `outletId`.
 */
import { describe, it, expect } from '@jest/globals'
import fs from 'node:fs'
import path from 'node:path'
import { isOrderInScope, resolveBranchScope, scopeQueue } from '../../webnegosyo-desktop/src/renderer/src/lib/branch-scope'
import { tillOutletContext, withOrderOutlet } from '../../webnegosyo-desktop/src/renderer/src/lib/order-outlet'
import { withOrderOutlet as appWithOrderOutlet, posOutletContext } from '../../webnegosyo-app/lib/order-outlet'
import { SEED_ACCOUNTS, SEED_STORES } from '../seeders/admin-login'

const { makati, cebu } = SEED_STORES.cafe.branches
const sessionOf = (a: { role: string; isOwner: boolean; outletId: string | null }, outletName: string | null = null) => ({
  role: a.role,
  isOwner: a.isOwner,
  outletId: a.outletId,
  outletName,
})
const desktopSrc = (rel: string) =>
  fs.readFileSync(path.join(__dirname, '../../webnegosyo-desktop/src/renderer/src', rel), 'utf8')

/** What Convex `insertOrder` stores for a till sale: confirmed, branch promoted from customerData. */
function savedTillSale(customerData: Record<string, unknown>) {
  const outletId = typeof customerData.outlet_id === 'string' ? customerData.outlet_id : undefined
  return { _id: 'sale_1', status: 'confirmed', source: 'pos', customerData, outletId }
}

describe('desktop till sale keeps its branch', () => {
  it('credits a branch cashier\'s sale to their own branch, with its name', () => {
    expect(tillOutletContext(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier, 'Makati'))).toEqual({ id: makati.id, name: 'Makati' })
  })

  it('falls back to the branch id when the name could not be looked up, never dropping the branch', () => {
    expect(tillOutletContext(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier))).toEqual({ id: makati.id, name: makati.id })
  })

  it('leaves store-wide accounts\' sales unattributed, as before', () => {
    expect(tillOutletContext(sessionOf(SEED_ACCOUNTS.cafeOwner))).toBeNull()
    expect(tillOutletContext(sessionOf(SEED_ACCOUNTS.superadmin))).toBeNull()
  })

  it('the Makati cashier sees their own till sale in Confirmed; the Cebu cashier does not', () => {
    const outlet = tillOutletContext(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier, 'Makati'))
    const sale = savedTillSale(withOrderOutlet({ name: 'Walk-in', source: 'pos' }, outlet))
    const queue = { pending: [], confirmed: [sale], preparing: [], ready: [] }

    const makatiScope = resolveBranchScope(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier))
    const cebuScope = { kind: 'branch' as const, outletId: cebu.id }
    expect(scopeQueue(makatiScope, queue)?.confirmed.map((o) => o._id)).toEqual(['sale_1'])
    expect(isOrderInScope(cebuScope, sale)).toBe(false)
    expect(isOrderInScope({ kind: 'all' }, sale)).toBe(true)
  })

  it('stamps the same keys the merchant app stamps, so reports read one branch', () => {
    const base = { name: 'Walk-in', source: 'pos' }
    expect(withOrderOutlet(base, { id: makati.id, name: 'Makati' })).toEqual(
      appWithOrderOutlet(base, posOutletContext(makati.id, 'Makati'))
    )
    expect(withOrderOutlet({ ...base, outlet_id: 'stray' }, null)).toEqual(appWithOrderOutlet({ ...base, outlet_id: 'stray' }, null))
  })

  it('the till builds its sale with the branch stamp', () => {
    const src = desktopSrc('components/pos/CheckoutDialog.tsx')
    expect(src).toMatch(/customerData:\s*withOrderOutlet\(/)
    expect(src).toMatch(/tillOutletContext\(/)
  })
})

describe('desktop Orders screen asks Convex for the branch', () => {
  it('sends outletId to getRealtimeQueue for a branch account, so a busy store cannot crowd its orders out', () => {
    const src = desktopSrc('screens/OrdersScreen.tsx')
    expect(src).toMatch(/useQuery\(getRealtimeQueueRef,\s*queueArgs\)/)
    expect(src).toMatch(/\{\s*outletId:\s*branchScope\.outletId\s*\}/)
  })

  it('waits instead of showing every branch while an old offline cache has no branch', () => {
    const src = desktopSrc('screens/OrdersScreen.tsx')
    expect(src).toMatch(/branchUnknown\s*\n?\s*\?\s*'skip'/)
    const store = desktopSrc('stores/auth-store.ts')
    expect(store).toMatch(/branchUnknown:\s*cacheLacksBranch\(cached\)/)
    expect(store).toMatch(/addEventListener\('online'/)
  })
})
