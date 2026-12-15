/**
 * @jest-environment node
 *
 * Desktop POS: a branch-only account used to see, chime for and auto-print
 * every branch's orders, because the desktop never read the account's branch.
 */
import { describe, it, expect } from '@jest/globals'
import {
  getOrderOutletId,
  resolveBranchScope,
  scopeQueue,
} from '../../webnegosyo-desktop/src/renderer/src/lib/branch-scope'
import { SEED_ACCOUNTS, SEED_STORES, seedCafeQueue } from '../seeders/admin-login'

const { makati, cebu } = SEED_STORES.cafe.branches
const sessionOf = (a: { role: string; isOwner: boolean; outletId: string | null }) => ({
  role: a.role,
  isOwner: a.isOwner,
  outletId: a.outletId,
})
const ids = (q: Record<string, Array<{ _id: string }>> | undefined) =>
  Object.fromEntries(Object.entries(q ?? {}).map(([k, v]) => [k, v.map((o) => o._id)]))

describe('desktop branch scope', () => {
  it('confines a branch cashier to their branch', () => {
    expect(resolveBranchScope(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier))).toEqual({ kind: 'branch', outletId: makati.id })
  })

  it('never confines owners, superadmins or store-wide staff', () => {
    expect(resolveBranchScope(sessionOf(SEED_ACCOUNTS.cafeOwner))).toEqual({ kind: 'all' })
    expect(resolveBranchScope(sessionOf(SEED_ACCOUNTS.superadmin))).toEqual({ kind: 'all' })
    expect(resolveBranchScope(sessionOf(SEED_ACCOUNTS.cafeManager))).toEqual({ kind: 'all' })
    expect(resolveBranchScope({ role: 'admin', isOwner: true, outletId: makati.id })).toEqual({ kind: 'all' })
    expect(resolveBranchScope({ role: 'admin', outletId: '   ' })).toEqual({ kind: 'all' })
  })

  it('reads the branch from the column or from customerData', () => {
    const [m1, c1, none] = seedCafeQueue().pending
    expect(getOrderOutletId(m1)).toBe(makati.id)
    expect(getOrderOutletId(c1)).toBe(cebu.id)
    expect(getOrderOutletId(none)).toBeNull()
    expect(getOrderOutletId({ customerData: ['not', 'an', 'object'] })).toBeNull()
  })

  it('shows the Makati cashier only Makati orders in every column (none from Cebu, none unattributed)', () => {
    const scope = resolveBranchScope(sessionOf(SEED_ACCOUNTS.cafeMakatiCashier))
    expect(ids(scopeQueue(scope, seedCafeQueue()))).toEqual({
      pending: ['qa-order-makati-1'],
      confirmed: ['qa-order-makati-2'],
      preparing: [],
      ready: [],
    })
  })

  it('leaves the whole queue for the owner, and keeps "still loading" as undefined', () => {
    const queue = seedCafeQueue()
    expect(scopeQueue({ kind: 'all' }, queue)).toBe(queue)
    expect(scopeQueue({ kind: 'branch', outletId: makati.id }, undefined)).toBeUndefined()
  })
})
