import { notFound } from 'next/navigation'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { getCachedTenantBySlug, getCachedCurrentUserRole, getCachedCategoriesByTenant } from '@/lib/cache'
import { canViewBranchDirectory } from '@/lib/outlets/branch-scope'
import { isMultiBranchEnabled } from '@/lib/outlets/multi-branch-flag'
import { createSupabaseOutletRepository } from '@/lib/outlets/supabase-outlet-repository'
import { buildBranchRoster } from '@/lib/outlets/branch-roster'
import { loadBranchMenuItems, loadBranchMetrics, loadBranchStaff } from '@/lib/outlets/branch-page-data'
import { loadStaffSeatLimit } from '@/lib/billing/staff-seat-limit'
import { BranchDetail } from '@/components/admin/branch-detail'
import { createSupabaseOutletMenuRepository } from '@/lib/outlets/supabase-outlet-menu-repository'

export default async function AdminBranchPage({
  params,
}: {
  params: Promise<{ tenant: string; outletId: string }>
}) {
  const { tenant: tenantSlug, outletId } = await params

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) {
    return <div>Tenant not found</div>
  }

  if (!isMultiBranchEnabled(tenant)) {
    notFound()
  }

  // `isStoreWideAdminPath` gates the whole `outlets` section in middleware, so a
  // branch manager is bounced before this renders. Re-checked here because
  // middleware does not cover every render path — and this page carries another
  // branch's takings and its people.
  const caller = await getCachedCurrentUserRole()
  if (!caller || !canViewBranchDirectory(caller)) {
    notFound()
  }

  const [outlets, staff, metricRows, menuItems, categories, menuOverrides, seatLimit] = await Promise.all([
    createSupabaseOutletRepository().listByTenant(tenant.id),
    loadBranchStaff(tenant.id),
    loadBranchMetrics(tenant),
    loadBranchMenuItems(tenant.id),
    getCachedCategoriesByTenant(tenant.id),
    createSupabaseOutletMenuRepository().listByOutlet(tenant.id, outletId),
    loadStaffSeatLimit(tenant.id),
  ])

  const roster = buildBranchRoster({ outlets, staff, metricRows, maxStaffPerBranch: seatLimit })
  // Found through the roster rather than by a second query: the branch on
  // screen is then the same object the index counted staff and takings for.
  const entry = roster.branches.find((branch) => branch.outlet.id === outletId)
  if (!entry) {
    notFound()
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: 'Dashboard', href: `/${tenantSlug}/admin` },
          { label: 'Branches', href: `/${tenantSlug}/admin/outlets` },
          { label: entry.outlet.name },
        ]}
      />

      <BranchDetail
        tenantId={tenant.id}
        tenantSlug={tenantSlug}
        outlet={entry.outlet}
        mapboxEnabled={tenant.mapbox_enabled ?? false}
        storeHours={tenant.operating_hours ?? null}
        enforcesHours={tenant.enforce_operating_hours === true}
        outlets={outlets.map((outlet) => ({ id: outlet.id, name: outlet.name }))}
        members={entry.staff}
        storeWideMembers={roster.storeWideStaff}
        maxStaffPerBranch={seatLimit}
        metrics={entry.metrics}
        hasMetrics={roster.hasMetrics}
        menuItems={menuItems}
        categories={categories}
        menuOverrides={menuOverrides}
      />
    </div>
  )
}
