import { OperatingHoursCard } from '@/components/admin/operating-hours-card'
import { BusinessDayRow } from '@/components/admin/cash/business-day-row'
import { SettingsSection } from '@/components/admin/settings/settings-section'
import { requireSettingsSection } from '@/lib/settings/load-settings-context'
import { isMultiBranchEnabled } from '@/lib/outlets/multi-branch-flag'
import { hasOwnBranchHours } from '@/lib/outlets/branch-hours'
import { createSupabaseOutletRepository } from '@/lib/outlets/supabase-outlet-repository'

/** Branches with a week of their own. A failed read shows no note, never a wrong one. */
async function countBranchesWithOwnHours(tenantId: string): Promise<number> {
  try {
    const outlets = await createSupabaseOutletRepository().listActiveByTenant(tenantId)
    return outlets.filter(hasOwnBranchHours).length
  } catch {
    return 0
  }
}

export default async function HoursSettingsPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params
  const { tenant } = await requireSettingsSection(tenantSlug, 'hours')
  const branchesWithOwnHours = isMultiBranchEnabled(tenant) ? await countBranchesWithOwnHours(tenant.id) : 0

  return (
    <SettingsSection tenantSlug={tenantSlug} section="hours">
      {/* Drives advance-order scheduling slots, and closing the shop when enforced */}
      <OperatingHoursCard
        tenantId={tenant.id}
        initialHours={tenant.operating_hours ?? null}
        initialTimezone={tenant.timezone ?? null}
        initialEnforce={tenant.enforce_operating_hours === true}
        branchesWithOwnHours={branchesWithOwnHours}
        branchesHref={`/${tenantSlug}/admin/outlets`}
      />
      {/* When a day's sales end (set on Cash & remits → Settings). */}
      <BusinessDayRow tenantId={tenant.id} tenantSlug={tenantSlug} />
    </SettingsSection>
  )
}
