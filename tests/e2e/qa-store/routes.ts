/**
 * The screen inventory the QA sweep visits, GENERATED from the app router:
 * every `src/app/[tenant]/**\/page.tsx` becomes a route. A page with a dynamic
 * segment needs an entry in PARAM_FILL (or a stated reason to skip), and
 * `tests/unit/qa-store/route-inventory.test.ts` fails when one is missing — so
 * a new screen joins the sweep the day it is added.
 *
 * Pure (fs + data only): Jest tests it, Playwright consumes it.
 */
import { readdirSync, statSync } from 'fs'
import { join, relative, sep } from 'path'

import { isStoreWideAdminPath } from '@/lib/outlets/branch-scope'
import { hasPermission, permissionForAdminPath, type StaffPermissionKey } from '@/lib/staff-permissions'

/** The bits of a QA store manifest the inventory needs (scripts/qa-store/lib.ts QaManifest). */
export interface RouteManifest {
  items: Record<string, string>
  outlets: { a: string; b: string }
  orderTypes: Record<string, string>
  bundleId: string | null
  historyOrderIds: string[]
  accounts: Array<{ key: string; userId: string; permissions: string[] | null; outletId: string | null }>
}

export type Surface = 'storefront' | 'admin'

export interface RouteEntry {
  /** The page as the router names it, e.g. `/admin/menu/[id]`. */
  pattern: string
  /** What the browser opens (tenant-relative), or null when skipped. */
  path: string | null
  surface: Surface
  /** Why the sweep does not open this page directly. */
  skip?: string
  /** Where the app is EXPECTED to send you (a page that redirects by design). */
  redirectsTo?: RegExp
}

type Fill = (manifest: RouteManifest) => { path: string; redirectsTo?: RegExp } | { skip: string }

/** One entry per DYNAMIC page (and per static page that redirects by design). */
export const PARAM_FILL: Readonly<Record<string, Fill>> = {
  '/admin/bundles': () => ({ path: '/admin/bundles', redirectsTo: /\/admin\/(bundles|boost-sales)/ }),
  '/admin/bundles/new': () => ({ path: '/admin/bundles/new', redirectsTo: /\/admin\/boost-sales/ }),
  '/admin/bundles/[id]': (m) => (m.bundleId ? { path: `/admin/bundles/${m.bundleId}`, redirectsTo: /\/admin\/boost-sales/ } : { skip: 'store has no combo' }),
  '/admin/cash/day/[id]': () => ({ skip: 'print view of a CLOSED business day; a QA store has none until a day is closed in the app' }),
  '/admin/learn/[course]/[lesson]': () => ({ skip: 'lesson ids come from University content; reached by the click pass from /admin/learn' }),
  '/admin/menu/[id]': (m) => ({ path: `/admin/menu/${m.items['Chicken Inasal']}` }),
  '/admin/order-types/[id]': (m) => ({ path: `/admin/order-types/${m.orderTypes.dine_in}` }),
  '/admin/outlets/[outletId]': (m) => ({ path: `/admin/outlets/${m.outlets.a}` }),
  '/admin/page-designer/[page]': () => ({ path: '/admin/page-designer/checkout' }),
  '/admin/reports/[dim]': () => ({ path: '/admin/reports/items' }),
  '/admin/staff/[userId]': (m) => {
    const cashier = m.accounts.find((account) => account.key === 'cashier')
    return cashier ? { path: `/admin/staff/${cashier.userId}` } : { skip: 'no cashier account' }
  },
  '/b/[outletSlug]': () => ({ path: '/b/main' }),
  '/menu/item/[itemId]': (m) => ({ path: `/menu/item/${m.items['Chicken Inasal']}` }),
  '/order/[orderId]': () => ({ skip: 'needs a tracking token; covered by the scenario pass (it opens tracking for the order it placed)' }),
  '/order/qr/[clientOrderId]': () => ({ skip: 'QR hand-off session id, created only by a live hand-off' }),
  '/pin/[orderId]': () => ({ skip: 'needs a signed 24-hour pin-link token (verify-webnegosyo admin-delivery-card covers it)' }),
}

/** Extra pages worth opening with a query (same page, different state). */
export const EXTRA_PATHS: ReadonlyArray<{ pattern: string; path: string; surface: Surface }> = [
  { pattern: '/admin/reports/[dim]', path: '/admin/reports/categories', surface: 'admin' },
  { pattern: '/admin/reports/[dim]', path: '/admin/reports/payments', surface: 'admin' },
  { pattern: '/admin/reports/[dim]', path: '/admin/reports/channels', surface: 'admin' },
  { pattern: '/admin/reports/[dim]', path: '/admin/reports/hours', surface: 'admin' },
  { pattern: '/admin/reports/[dim]', path: '/admin/reports/branches', surface: 'admin' },
  { pattern: '/admin/page-designer/[page]', path: '/admin/page-designer/thank-you', surface: 'admin' },
  { pattern: '/admin/page-designer/[page]', path: '/admin/page-designer/tracking', surface: 'admin' },
  { pattern: '/admin/reports', path: '/admin/reports?period=today', surface: 'admin' },
]

const APP_TENANT_DIR = join(process.cwd(), 'src', 'app', '[tenant]')

/** Every page under src/app/[tenant], as router patterns (`/admin/menu/[id]`). Route groups dropped. */
export function listTenantPages(root = APP_TENANT_DIR): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name === 'page.tsx' || name === 'page.ts') {
        const rel = relative(root, dir).split(sep).filter((segment) => segment && !/^\(.*\)$/.test(segment))
        out.push(`/${rel.join('/')}`)
      }
    }
  }
  walk(root)
  return [...new Set(out)].sort()
}

export function isDynamic(pattern: string): boolean {
  return /\[[^\]]+\]/.test(pattern)
}

export function surfaceOf(pattern: string): Surface {
  return pattern === '/admin' || pattern.startsWith('/admin/') ? 'admin' : 'storefront'
}

/** Pure: the inventory for one store. Throws if a dynamic page has no PARAM_FILL entry. */
export function buildRouteInventory(pages: readonly string[], manifest: RouteManifest): RouteEntry[] {
  const entries: RouteEntry[] = []
  for (const pattern of pages) {
    const fill = PARAM_FILL[pattern]
    const surface = surfaceOf(pattern)
    if (!fill) {
      if (isDynamic(pattern)) throw new Error(`No PARAM_FILL entry for dynamic page ${pattern} (tests/e2e/qa-store/routes.ts)`)
      entries.push({ pattern, path: pattern === '/' ? '/' : pattern, surface })
      continue
    }
    const filled = fill(manifest)
    if ('skip' in filled) entries.push({ pattern, path: null, surface, skip: filled.skip })
    else entries.push({ pattern, path: filled.path, surface, redirectsTo: filled.redirectsTo })
  }
  for (const extra of EXTRA_PATHS) {
    if (pages.includes(extra.pattern)) entries.push({ pattern: extra.pattern, path: extra.path, surface: extra.surface })
  }
  return entries
}

// ── Who may open what ───────────────────────────────────────────────────────

export interface SweepAccount {
  key: string
  permissions: string[] | null
  outletId: string | null
  isOwner: boolean
}

export type Access = { kind: 'ok' } | { kind: 'denied'; reason: StaffPermissionKey | 'branches' }

/**
 * What the middleware should do for this account on this path — derived from
 * the SAME registry the middleware reads, so the sweep can't drift from it.
 */
export function expectedAccess(path: string, surface: Surface, account: SweepAccount): Access {
  if (surface === 'storefront') return { kind: 'ok' }
  const pathname = `/x${path.split('?')[0]}`
  const required = permissionForAdminPath(pathname)
  const holder = { role: 'admin', is_owner: account.isOwner, permissions: account.permissions }
  if (required && !hasPermission(holder, required)) return { kind: 'denied', reason: required }
  if (account.outletId && isStoreWideAdminPath(pathname)) return { kind: 'denied', reason: 'branches' }
  return { kind: 'ok' }
}
