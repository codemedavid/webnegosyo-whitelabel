import { LearnChip } from '@/components/admin/learn/learn-chip'
import { notFound } from 'next/navigation'
import { ClipboardList, Clock, Receipt, Users, Wallet } from 'lucide-react'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { StaffDirectory } from '@/components/admin/staff/staff-directory'
import { PeriodPicker } from '@/components/admin/date-range-picker/period-picker'
import { StaffStat, StaffStatStrip } from '@/components/admin/staff/staff-stat'
import { getCachedTenantBySlug, getCachedCurrentUserRole } from '@/lib/cache'
import { createClient } from '@/lib/supabase/server'
import { listStaffAction } from '@/app/actions/staff'
import { loadStaffSeatLimit } from '@/lib/billing/staff-seat-limit'
import { canManageStaff } from '@/lib/staff-permissions'
import { canManageBranchStaff } from '@/lib/outlets/branch-scope'
import { formatPeso } from '@/lib/outlets/branch-format'
import { parsePickerQuery, resolvePickerPeriod, withPickerQuery, queryOf } from '@/lib/date-picker/picker-period'
import { readCutoffScheduleForDisplay } from '@/lib/business-day/read-schedule'
import { loadOrderStatusEvents, loadStaffShifts } from '@/lib/staff-activity/staff-activity-service'
import { buildStaffDirectory, summarizeTeam } from '@/lib/staff-activity/staff-profile'
import { formatShiftLength } from '@/lib/staff-activity/shift-summary'
import type { StaffRecord } from '@/lib/staff-service'

interface StaffPageProps {
  params: Promise<{ tenant: string }>
  searchParams: Promise<{ period?: string; from?: string; to?: string }>
}

/**
 * The team.
 *
 * One page answering three questions in order: who works here, who is on the
 * floor right now, and what did each of them do. The roster and the activity
 * log used to be two stacked cards that never referred to each other — a
 * table of names above a table of events — so nobody could get from "Ana" to
 * "Ana's Tuesday" without reading both. Now the roster IS the report: every
 * person is a card carrying their own figures, and their profile behind it
 * holds the day-by-day history and everything that can be changed about them.
 *
 * Read with the same authority as before: the owner sees the store, a branch
 * admin holding `branch_staff` sees their own branch.
 */
export default async function AdminStaffPage({ params, searchParams }: StaffPageProps) {
  const { tenant: tenantSlug } = await params
  const query = await searchParams

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) return <div>Tenant not found</div>

  const caller = await getCachedCurrentUserRole()
  if (!caller) notFound()

  // The owner, or a branch admin for their own branch. Middleware gates the
  // route on `branch_staff`; this is the layer that does not depend on which
  // request path reached the render.
  const isOwner = canManageStaff(caller)
  const branchOutletId = caller.outlet_id ?? null
  const isBranchAdmin = !isOwner && canManageBranchStaff(caller, branchOutletId)
  if (!isOwner && !isBranchAdmin) notFound()

  const supabase = await createClient()
  const nowMs = Date.now()
  // Business days, the same as Sales and Cash: "Today" starts at the store's
  // cutoff, not 24 hours ago.
  const { schedule } = await readCutoffScheduleForDisplay(supabase, tenant.id)
  const { period, error: periodError } = resolvePickerPeriod(parsePickerQuery(query, 'today'), nowMs, {
    schedule,
    defaultPreset: 'today',
  })
  const window = { startMs: period.start, endMs: period.end }
  const sinceIso = new Date(window.startMs).toISOString()
  const untilIso = new Date(window.endMs - 1).toISOString()
  const linkQuery = withPickerQuery(new URLSearchParams(), queryOf(period), 'today').toString()

  // A branch admin's drawers are read for their branch only, so other branches can't crowd them out.
  const shiftOutlet = isBranchAdmin ? (branchOutletId ?? undefined) : undefined
  const [staffResult, outletRows, seatLimit, activity, shifts, openShifts] = await Promise.all([
    listStaffAction(tenant.id),
    supabase
      .from('outlets')
      .select('id, name')
      .eq('tenant_id', tenant.id)
      .order('sort_order', { ascending: true }),
    loadStaffSeatLimit(tenant.id),
    loadOrderStatusEvents(tenant.id, {
      sinceIso,
      untilIso,
      // A branch admin reads their branch's events only; the owner reads all.
      outletId: isBranchAdmin ? branchOutletId : undefined,
    }).catch((error: unknown) => {
      console.error('[staff] activity unavailable', error)
      return null
    }),
    loadStaffShifts(tenant.id, { sinceIso, fromDay: period.from, toDay: period.to, outletId: shiftOutlet }).catch((error: unknown) => {
      console.error('[staff] shifts unavailable', error)
      return [] as Awaited<ReturnType<typeof loadStaffShifts>>
    }),
    loadStaffShifts(tenant.id, { sinceIso, openOnly: true, outletId: shiftOutlet }).catch((error: unknown) => {
      console.error('[staff] open drawers unavailable', error)
      return [] as Awaited<ReturnType<typeof loadStaffShifts>>
    }),
  ])

  const allStaff: StaffRecord[] = staffResult.success ? staffResult.data : []
  // A branch admin manages their own branch's people, plus the store-wide
  // accounts that also work there. Anyone else's account is not theirs to see.
  const staff = isBranchAdmin
    ? allStaff.filter((member) => (member.outlet_id ?? null) === branchOutletId)
    : allStaff
  const outlets = (outletRows.data as { id: string; name: string }[] | null) ?? []
  const visibleShifts = isBranchAdmin
    ? shifts.filter((shift) => shift.outletId === branchOutletId)
    : shifts

  const visibleOpenShifts = isBranchAdmin
    ? openShifts.filter((shift) => shift.outletId === branchOutletId)
    : openShifts

  const entries = buildStaffDirectory({
    members: staff,
    events: activity?.events ?? [],
    shifts: visibleShifts,
    window,
    nowMs,
    openShifts: visibleOpenShifts,
  })
  const stats = summarizeTeam(entries)

  const seatsUsed = entries.filter((entry) => !entry.isFormer && !entry.isOwner).length
  const basePath = `/${tenantSlug}/admin/staff`

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: 'Dashboard', href: `/${tenantSlug}/admin` }, { label: 'Staff management' }]} />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Staff management</h1>
          <p className="text-muted-foreground">
            Your team, what each person can do, and the orders and shifts they handled.
          </p>
          <div className="mt-3">
            <LearnChip tenantSlug={tenantSlug} lessonSlug="creating-accounts-para-sa-staffs-mo" />
          </div>
        </div>
        <PeriodPicker period={period} defaultPreset="today" testId="staff-period" />
      </div>

      {periodError && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {periodError}
        </p>
      )}

      <StaffStatStrip>
        <StaffStat
          testId="staff-stat-headcount"
          label="Team"
          value={String(stats.headcount)}
          icon={<Users className="h-4 w-4" />}
          hint={`${seatsUsed} of ${seatLimit} seats used`}
        />
        <StaffStat
          testId="staff-stat-on-shift"
          label="On shift now"
          value={String(stats.onShift)}
          icon={<Clock className="h-4 w-4" />}
          tone={stats.onShift > 0 ? 'positive' : 'default'}
          hint={stats.onShift === 0 ? 'No drawer open' : 'Drawer open on the register'}
        />
        <StaffStat
          testId="staff-stat-rang-up"
          label="Rang up"
          value={formatPeso(stats.posSalesTotal)}
          icon={<Receipt className="h-4 w-4" />}
          hint={`${stats.posSales} counter sales · ${period.presetLabel ? period.presetLabel.toLowerCase() : period.rangeLabel}`}
        />
        <StaffStat
          testId="staff-stat-handled"
          label="Orders handled"
          value={String(stats.ordersHandled)}
          icon={<ClipboardList className="h-4 w-4" />}
          hint={stats.cancelled === 0 ? 'None cancelled' : `${stats.cancelled} cancelled`}
          tone={stats.cancelled > 0 ? 'warning' : 'default'}
        />
        <StaffStat
          testId="staff-stat-variance"
          label="Drawer variance"
          value={stats.netVariance === null ? '—' : formatPeso(stats.netVariance)}
          icon={<Wallet className="h-4 w-4" />}
          tone={stats.netVariance !== null && stats.netVariance !== 0 ? 'warning' : 'default'}
          hint={
            stats.netVariance === null
              ? 'No drawer counted yet'
              : `${formatShiftLength(stats.workedMs)} on the floor`
          }
        />
      </StaffStatStrip>

      {activity === null && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <p className="font-medium">We couldn&apos;t load staff activity.</p>
          <p className="mt-1 text-muted-foreground">
            The roster below is still accurate; the order figures may be missing. Please refresh, and
            contact support if it keeps happening.
          </p>
        </div>
      )}

      <StaffDirectory
        basePath={basePath}
        tenantId={tenant.id}
        tenantSlug={tenantSlug}
        entries={entries}
        outlets={outlets}
        seatLimit={seatLimit}
        seatsRemaining={Math.max(0, seatLimit - seatsUsed)}
        nowMs={nowMs}
        linkQuery={linkQuery}
      />
    </div>
  )
}
