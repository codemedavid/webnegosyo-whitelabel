import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { resolveBranchScope } from '@/lib/outlets/branch-scope'
import { canAccessStoreAdmin } from '@/lib/platform-staff/permissions'
import { asAppUserQueryClient, fetchAppUserScope } from '@/lib/queries/fetch-app-user-scope'

/**
 * POST /api/customers/hub-overview
 *
 * The merchant app's Customer Hub: repeat rate over 7/30/90 days, new versus
 * returning, at-risk, identified-order coverage, and the store's top items.
 *
 * Served as a route rather than computed in the app because the app cannot
 * import `src/`, and the repeat-rate definition must not exist twice. The app
 * renders numbers; every one of them is computed here, from whichever backend
 * holds that tenant's identified orders.
 *
 * Read-only, and authenticated with the caller's own access token like its
 * siblings. The tenant is the CALLER's tenant, never the body's claim alone:
 * this returns customer intelligence, and a caller able to name any tenant here
 * could read another store's retention.
 *
 * Gated by `isCustomerHubOn`: always on for a platform store (its figures come
 * straight from its own orders), and on `customer_hub_enabled` for a store
 * whose orders live elsewhere — that flag defaults FALSE, so a store whose
 * ledger coverage has not been checked gets a clean refusal rather than a
 * confident repeat rate computed from a half-filled ledger.
 *
 * The response also carries the Reports dashboard (`overview.dashboard`), with
 * saved names put on the best customers. Names are looked up for those few ids
 * only, inside this tenant.
 */
/**
 * Run beside the platform database (Supabase ap-southeast-2 = Vercel syd1),
 * not in the project's default iad1: this route reads a store's whole order
 * history in dozens of PostgREST pages, and every page crossed the Pacific
 * twice. The busiest store took 11–14 s even from Manila (2026-11-24), past the
 * app's old 15 s deadline. Everything this route touches is that database.
 */
export const preferredRegion = 'syd1'
export const maxDuration = 60

export async function POST(request: NextRequest): Promise<NextResponse> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null

  const tenantId = typeof body?.tenantId === 'string' ? body.tenantId.trim() : ''
  if (!tenantId) {
    return NextResponse.json({ error: 'tenantId is required.' }, { status: 400 })
  }

  const days = Number(body?.days)
  // One read covers every window the Hub shows, so it must span the widest.
  const windowDays = Number.isFinite(days) && days > 0 ? Math.min(days, 400) : 90
  const outletId = typeof body?.outletId === 'string' && body.outletId.trim() ? body.outletId.trim() : null

  const authHeader = request.headers.get('authorization')
  if (!authHeader) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: authHeader } } },
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { appUser } = await fetchAppUserScope(asAppUserQueryClient(supabase), user.id)

  if (!appUser || !canAccessStoreAdmin(appUser, tenantId, 'view')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // Customer history is PII. The same `customers` key that gates the directory
  // gates its summary — a repeat rate is derived from exactly the same rows.
  const { hasPermission } = await import('@/lib/staff-permissions')
  const permitted = hasPermission(
    {
      role: appUser.role,
      is_owner: appUser.is_owner ?? false,
      permissions: appUser.permissions ?? null,
    },
    'customers',
  )
  if (!permitted) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const scope = resolveBranchScope({
    outlet_id: appUser.outlet_id,
    is_owner: appUser.is_owner,
    role: appUser.role,
  })

  const { loadCustomerHubOverview } = await import('@/lib/customers/load-hub-overview')
  const result = await loadCustomerHubOverview(tenantId, {
    windowDays,
    outletId: scope.kind === 'branch' ? scope.outletId : outletId,
  })
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json({ success: true, overview: result.overview })
}
