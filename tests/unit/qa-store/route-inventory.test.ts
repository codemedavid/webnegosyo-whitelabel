/**
 * The QA sweep's screen list is generated from the app router. This guard
 * fails when a new page has a dynamic segment the sweep can't fill, so every
 * new screen is either visited by `npm run qa:sweep` or skipped for a stated
 * reason — never silently missing.
 */
import { buildRouteInventory, expectedAccess, isDynamic, listTenantPages, PARAM_FILL, type RouteManifest } from '../../e2e/qa-store/routes'

const MANIFEST: RouteManifest = {
  items: { 'Chicken Inasal': 'item-1' },
  outlets: { a: 'outlet-a', b: 'outlet-b' },
  orderTypes: { dine_in: 'ot-1', pickup: 'ot-2', delivery: 'ot-3' },
  bundleId: 'bundle-1',
  historyOrderIds: ['order-1'],
  accounts: [{ key: 'cashier', userId: 'user-cashier', permissions: ['pos'], outletId: null }],
}

describe('QA sweep route inventory', () => {
  const pages = listTenantPages()

  it('finds the tenant pages (storefront + admin)', () => {
    expect(pages).toContain('/menu')
    expect(pages).toContain('/admin')
    expect(pages).toContain('/admin/reports/[dim]')
    expect(pages.length).toBeGreaterThan(60)
  })

  it('every dynamic page has a PARAM_FILL entry (fill it or give a skip reason)', () => {
    const missing = pages.filter((page) => isDynamic(page) && !PARAM_FILL[page])
    expect(missing).toEqual([])
  })

  it('every PARAM_FILL entry names a page that still exists', () => {
    const stale = Object.keys(PARAM_FILL).filter((pattern) => !pages.includes(pattern))
    expect(stale).toEqual([])
  })

  it('builds a visitable path or a skip reason for every page', () => {
    const inventory = buildRouteInventory(pages, MANIFEST)
    for (const entry of inventory) {
      if (entry.path === null) expect(entry.skip).toBeTruthy()
      else expect(entry.path).not.toMatch(/\[|\]/)
    }
    expect(inventory.find((entry) => entry.pattern === '/admin/menu/[id]')?.path).toBe('/admin/menu/item-1')
  })

  it('skips at most a handful of pages (a growing skip list is a coverage leak)', () => {
    const skipped = buildRouteInventory(pages, MANIFEST).filter((entry) => entry.skip)
    expect(skipped.length).toBeLessThanOrEqual(6)
  })
})

describe('expectedAccess mirrors the middleware registry', () => {
  const cashier = { key: 'cashier', permissions: ['pos', 'orders'], outletId: null, isOwner: false }
  const owner = { key: 'owner', permissions: null, outletId: null, isOwner: true }
  const branch = { key: 'branch', permissions: ['orders', 'reports', 'menu'], outletId: 'outlet-b', isOwner: false }

  it('lets the owner into everything', () => {
    expect(expectedAccess('/admin/reports', 'admin', owner)).toEqual({ kind: 'ok' })
    expect(expectedAccess('/admin/settings/team', 'admin', owner)).toEqual({ kind: 'ok' })
  })

  it('refuses a cashier the sales reports', () => {
    expect(expectedAccess('/admin/reports?period=today', 'admin', cashier)).toEqual({ kind: 'denied', reason: 'reports' })
    expect(expectedAccess('/admin/orders', 'admin', cashier)).toEqual({ kind: 'ok' })
  })

  it('refuses a branch-locked account the store-wide branch directory', () => {
    expect(expectedAccess('/admin/outlets', 'admin', branch).kind).toBe('denied')
  })

  it('never gates the storefront', () => {
    expect(expectedAccess('/menu', 'storefront', cashier)).toEqual({ kind: 'ok' })
  })
})
