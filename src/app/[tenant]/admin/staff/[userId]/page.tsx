import { notFound } from 'next/navigation'
import { Clock, Receipt, ShoppingBag, Wallet, XCircle } from 'lucide-react'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StaffAccessCard } from '@/components/admin/staff/staff-access-card'
import { StaffDayHistory } from '@/components/admin/staff/staff-day-history'
import { PeriodPicker } from '@/components/admin/date-range-picker/period-picker'
import { DrawerReportView } from '@/components/admin/staff/drawer-report-view'
import { StaffDrawerList } from '@/components/admin/staff/staff-drawer-list'
import { StaffProfileTabs, parseProfileTab } from '@/components/admin/staff/staff-profile-tabs'
import { StaffProfileHeader } from '@/components/admin/staff/staff-profile-header'
import { StaffStat, StaffStatStrip } from '@/components/admin/staff/staff-stat'
import { listStaffAction } from '@/app/actions/staff'
import { getCachedTenantBySlug, getCachedCurrentUserRole } from '@/lib/cache'
import { createClient } from '@/lib/supabase/server'
import { canManageStaff } from '@/lib/staff-permissions'
import { canManageBranchStaff } from '@/lib/outlets/branch-scope'
import { formatPeso } from '@/lib/outlets/branch-format'
import { parsePickerQuery, queryOf, resolvePickerPeriod, withPickerQuery } from '@/lib/date-picker/picker-period'
import { readCutoffScheduleForDisplay } from '@/lib/business-day/read-schedule'
import { asCashRpcClient } from '@/lib/cash/cash-rpc'
import {
  buildDrawerReport,
  buildWholeDayReport,
  groupDrawersByDay,
  type DrawerReport,
} from '@/lib/staff-activity/drawer-report'
import { drawerSalesTotal, readDrawerSales } from '@/lib/staff-activity/drawer-sales'
import { loadOrderStatusEvents, loadStaffShifts } from '@/lib/staff-activity/staff-activity-service'
import { buildStaffDirectory, groupActivityByDay } from '@/lib/staff-activity/staff-profile'
import { formatShiftLength, summarizeShifts } from '@/lib/staff-activity/shift-summary'
import type { StaffRecord } from '@/lib/staff-service'

interface StaffProfilePageProps {
  params: Promise<{ tenant: string; userId: string }>
  searchParams: Promise<{ period?: string; from?: string; to?: string; tab?: string; drawer?: string; wd?: string }>
}

/**
 * One person.
 *
 * Everything the store knows about a colleague on a single page: who they
 * are, whether they are on the counter right now, what they rang up and
 * handled day by day, every drawer they held and how it reconciled — and,
 * last, the controls that change any of it.
 *
 * Order is the argument. Management sits below the record because the
 * question that brings an owner here ("what happened on Tuesday?") almost
 * never ends in a permission change, and putting the Remove button at the
 * top of someone's history is a UI that makes firing them the default act.
 *
 * Someone who has left the roster still has a page: their events and shifts
 * are attributed history, not orphans. They get the record, without the
 * controls — there is no account left to change.
 */
export default async function StaffProfilePage({ params, searchParams }: StaffProfilePageProps) {
  const { tenant: tenantSlug, userId } = await params
  const query = await searchParams

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) return <div>Tenant not found</div>

  const caller = await getCachedCurrentUserRole()
  if (!caller) notFound()

  const isOwner = canManageStaff(caller)
  const branchOutletId = caller.outlet_id ?? null
  const isBranchAdmin = !isOwner && canManageBranchStaff(caller, branchOutletId)
  if (!isOwner && !isBranchAdmin) notFound()

  const supabase = await createClient()
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const { schedule } = await readCutoffScheduleForDisplay(supabase, tenant.id)
  const { period, error: periodError } = resolvePickerPeriod(parsePickerQuery(query, 'today'), nowMs, {
    schedule,
    defaultPreset: 'today',
  })
  const window = { startMs: period.start, endMs: period.end }
  const sinceIso = new Date(window.startMs).toISOString()
  const untilIso = new Date(window.endMs - 1).toISOString()
  const periodParams = withPickerQuery(new URLSearchParams(), queryOf(period), 'today')

  // A branch admin's drawers are read for their branch only, so other branches can't crowd them out.
  const shiftOutlet = isBranchAdmin ? (branchOutletId ?? undefined) : undefined
  const [staffResult, outletRows, activity, shifts, openShifts] = await Promise.all([
    listStaffAction(tenant.id),
    supabase
      .from('outlets')
      .select('id, name')
      .eq('tenant_id', tenant.id)
      .order('sort_order', { ascending: true }),
    loadOrderStatusEvents(tenant.id, {
      sinceIso,
      untilIso,
      actorUserId: userId,
      // A branch admin reads their branch's events only, here as on the list.
      outletId: isBranchAdmin ? branchOutletId : undefined,
    }).catch((error: unknown) => {
      console.error('[staff] activity unavailable', error)
      return null
    }),
    loadStaffShifts(tenant.id, { sinceIso, staffUserId: userId, fromDay: period.from, toDay: period.to, outletId: shiftOutlet }).catch(
      (error: unknown) => {
        console.error('[staff] shifts unavailable', error)
        return [] as Awaited<ReturnType<typeof loadStaffShifts>>
      },
    ),
    loadStaffShifts(tenant.id, { sinceIso, staffUserId: userId, openOnly: true, outletId: shiftOutlet }).catch((error: unknown) => {
      console.error('[staff] open drawers unavailable', error)
      return [] as Awaited<ReturnType<typeof loadStaffShifts>>
    }),
  ])

  const roster: StaffRecord[] = staffResult.success ? staffResult.data : []
  // The shift loader has no branch filter — it is a per-person read — so the
  // branch narrowing happens here rather than being silently skipped.
  const visibleShifts = isBranchAdmin
    ? shifts.filter((shift) => shift.outletId === branchOutletId)
    : shifts
  const visibleOpenShifts = isBranchAdmin
    ? openShifts.filter((shift) => shift.outletId === branchOutletId)
    : openShifts
  const member = roster.find((record) => record.user_id === userId) ?? null
  const outlets = (outletRows.data as { id: string; name: string }[] | null) ?? []

  // A branch admin reads their own branch's people. A former account has no
  // branch left to check, so it is the owner's to read.
  if (isBranchAdmin) {
    const targetOutletId = member?.outlet_id ?? visibleShifts[0]?.outletId ?? null
    if (!canManageBranchStaff(caller, targetOutletId)) notFound()
  }

  // The directory builder is what knows how to make a person out of a roster
  // row, an activity summary and a pile of shifts — including the case where
  // the roster row is gone. Reusing it here is what keeps a figure on this
  // page identical to the same figure on the card that linked to it.
  const [entry] = buildStaffDirectory({
    members: member ? [member] : [],
    events: activity?.events ?? [],
    shifts: visibleShifts,
    window,
    nowMs,
    openShifts: visibleOpenShifts,
  })

  // Neither an account nor a trace of one: this id is not a person here.
  if (!entry) notFound()

  const days = groupActivityByDay(activity?.events ?? [], visibleShifts)
  const basePath = `/${tenantSlug}/admin/staff`
  const profilePath = `${basePath}/${userId}`
  const { activity: summary, shifts: shiftTotals } = entry

  // Drawers first for anyone who held one in these dates, like the design.
  const tab = parseProfileTab(query.tab, visibleShifts.length > 0 ? 'drawers' : 'activity')
  const hrefWith = (extra: Record<string, string>) => {
    const params = new URLSearchParams(periodParams)
    for (const [key, value] of Object.entries(extra)) params.set(key, value)
    const text = params.toString()
    return `${profilePath}${text ? `?${text}` : ''}`
  }
  const tabHrefs = {
    activity: hrefWith({ tab: 'activity' }),
    drawers: hrefWith({ tab: 'drawers' }),
    access: hrefWith({ tab: 'access' }),
  }

  const drawerDays = groupDrawersByDay(visibleShifts)
  const selectedShift = query.drawer ? visibleShifts.find((shift) => shift.id === query.drawer) ?? null : null
  const selectedDay =
    !selectedShift && query.wd ? drawerDays.find((day) => day.businessDay === query.wd && day.shifts.length > 0) ?? null : null
  const drawerHref = (shiftId: string) => hrefWith({ tab: 'drawers', drawer: shiftId })
  const wholeDayHref = (day: string) => hrefWith({ tab: 'drawers', wd: day })

  // Sales by payment come through the caller's own session, so the database
  // decides who sees a drawer's money.
  const drawerSales =
    tab === 'drawers' && visibleShifts.length > 0
      ? await readDrawerSales(
          asCashRpcClient(supabase),
          [
            ...(selectedShift ? [selectedShift.id] : []),
            ...(selectedDay ? selectedDay.shifts.map((shift) => shift.id) : []),
            ...visibleShifts.map((shift) => shift.id),
          ].filter((id, index, ids) => ids.indexOf(id) === index),
        ).catch((error: unknown) => {
          console.error('[staff] drawer sales unavailable', error)
          return null
        })
      : null
  const salesCents = Object.fromEntries(
    visibleShifts.map((shift) => [shift.id, drawerSalesTotal(drawerSales?.sales.get(shift.id)) ?? null]),
  )

  let report: DrawerReport | null = null
  if (selectedShift) report = buildDrawerReport(selectedShift, drawerSales?.sales.get(selectedShift.id) ?? null)
  else if (selectedDay) report = buildWholeDayReport(selectedDay.shifts, drawerSales?.sales ?? new Map())

  // Earlier / later drawer of this person, inside the picked dates.
  const ordered = [...visibleShifts].sort((a, b) => a.openedAt.localeCompare(b.openedAt))
  const at = selectedShift ? ordered.findIndex((shift) => shift.id === selectedShift.id) : -1
  const earlierHref = at > 0 ? drawerHref(ordered[at - 1].id) : null
  const laterHref = at >= 0 && at < ordered.length - 1 ? drawerHref(ordered[at + 1].id) : null
  const partHrefs = Object.fromEntries((selectedDay?.shifts ?? []).map((shift) => [shift.id, drawerHref(shift.id)]))
  const drawerTotals = summarizeShifts(visibleShifts, nowMs)

  const backQuery = periodParams.toString()

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: 'Dashboard', href: `/${tenantSlug}/admin` },
          { label: 'Staff management', href: `${basePath}${backQuery ? `?${backQuery}` : ''}` },
          { label: entry.name },
        ]}
      />

      <StaffProfileHeader
        entry={entry}
        outlets={outlets}
        backHref={`${basePath}${backQuery ? `?${backQuery}` : ''}`}
        nowMs={nowMs}
        nowIso={nowIso}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <StaffProfileTabs active={tab} hrefs={tabHrefs} />
        {tab !== 'access' && (
          <PeriodPicker period={period} defaultPreset="today" dropParams={['drawer', 'wd']} testId="profile-period" />
        )}
      </div>

      {periodError && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {periodError}
        </p>
      )}

      {tab === 'activity' && (
        <>
          <StaffStatStrip>
            <StaffStat
              testId="profile-stat-rang-up"
              label="Rang up"
              value={formatPeso(summary.posSalesTotal)}
              icon={<Receipt className="h-4 w-4" />}
              hint={`${summary.posSales} counter sales`}
            />
            <StaffStat
              testId="profile-stat-confirmed"
              label="Confirmed"
              value={String(summary.confirmed)}
              icon={<ShoppingBag className="h-4 w-4" />}
              hint={`${formatPeso(summary.confirmedTotal)} of web orders`}
            />
            <StaffStat
              testId="profile-stat-completed"
              label="Completed"
              value={String(summary.completed)}
              icon={<ShoppingBag className="h-4 w-4" />}
              hint={summary.progressed === 0 ? 'Handed to the customer' : `${summary.progressed} moved along`}
            />
            <StaffStat
              testId="profile-stat-cancelled"
              label="Cancelled"
              value={String(summary.cancelled)}
              icon={<XCircle className="h-4 w-4" />}
              tone={summary.cancelled > 0 ? 'warning' : 'default'}
              hint={summary.cancelled === 0 ? 'None in this period' : 'Worth a look'}
            />
            <StaffStat
              testId="profile-stat-shifts"
              label="Drawers"
              value={String(shiftTotals.count)}
              icon={<Clock className="h-4 w-4" />}
              hint={
                shiftTotals.count === 0
                  ? 'No drawer opened'
                  : `${formatShiftLength(shiftTotals.workedMs)} on the floor`
              }
            />
          </StaffStatStrip>

          {activity === null && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
              <p className="font-medium">We couldn&apos;t load this person&apos;s order activity.</p>
              <p className="mt-1 text-muted-foreground">
                Drawers and account details are still accurate. Please refresh, and contact support if it
                keeps happening.
              </p>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Day by day</CardTitle>
              <CardDescription>
                Every order they rang up, confirmed, completed or cancelled, grouped by business day.
                Web orders count as work done, never as drawer cash.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <StaffDayHistory
                days={days}
                nowIso={nowIso}
                nowMs={nowMs}
                isTruncated={activity?.isTruncated ?? false}
              />
            </CardContent>
          </Card>
        </>
      )}

      {tab === 'drawers' && (
        <div className={report ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]' : 'max-w-3xl space-y-4'}>
          <div className="space-y-4">
            {!report && (
              <section data-testid="drawer-summary" className="rounded-2xl border border-wn-line bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-wn-stone">Over/short</p>
                    <p
                      className={`text-[28px] font-extrabold tabular-nums ${
                        drawerTotals.netVariance === null || drawerTotals.netVariance === 0
                          ? 'text-emerald-700'
                          : drawerTotals.netVariance < 0
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {drawerTotals.netVariance === null
                        ? '—'
                        : drawerTotals.netVariance === 0
                          ? formatPeso(0)
                          : `${drawerTotals.netVariance < 0 ? '−' : '+'}${formatPeso(Math.abs(drawerTotals.netVariance))}`}
                    </p>
                  </div>
                  <p className="text-right text-[13.5px] text-wn-stone">
                    {drawerTotals.count} {drawerTotals.count === 1 ? 'drawer' : 'drawers'}
                    <br />
                    {drawerTotals.countedCount - drawerTotals.shortCount - drawerTotals.overCount} balanced ·{' '}
                    {drawerTotals.shortCount} short
                    {drawerTotals.overCount ? ` · ${drawerTotals.overCount} over` : ''}
                    {drawerTotals.openCount ? ` · ${drawerTotals.openCount} open` : ''}
                  </p>
                </div>
              </section>
            )}
            <section className="overflow-hidden rounded-2xl border border-wn-line bg-white">
              <p className="border-b border-wn-line px-4 py-3 text-[13.5px] font-bold text-wn-stone">
                {visibleShifts.length} {visibleShifts.length === 1 ? 'drawer' : 'drawers'} in these dates
              </p>
              <StaffDrawerList
                days={drawerDays}
                salesCents={salesCents}
                selected={selectedShift ? selectedShift.id : selectedDay ? `day:${selectedDay.businessDay}` : null}
                drawerHref={drawerHref}
                wholeDayHref={wholeDayHref}
              />
            </section>
          </div>
          {report && (
            <DrawerReportView
              report={report}
              earlierHref={earlierHref}
              laterHref={laterHref}
              partHrefs={partHrefs}
              salesNote={drawerSales?.note ?? null}
            />
          )}
        </div>
      )}

      {tab === 'access' && member && !member.is_owner && (
        <Card>
          <CardHeader>
            <CardTitle>Account &amp; access</CardTitle>
            <CardDescription>
              What this person can reach on the web admin, the merchant app and the POS.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StaffAccessCard
              tenantId={tenant.id}
              tenantSlug={tenantSlug}
              userId={userId}
              name={entry.name}
              permissions={member.permissions}
              outletId={member.outlet_id ?? null}
              defaultTab={member.default_tab ?? null}
              outlets={outlets}
              afterRemoveHref={basePath}
            />
          </CardContent>
        </Card>
      )}

      {tab === 'access' && member?.is_owner && (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            <Wallet className="mb-2 h-4 w-4" />
            This is the owner account. Its password and details are changed from Settings, and its
            access cannot be limited.
          </CardContent>
        </Card>
      )}

      {tab === 'access' && !member && (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            This account has been removed from the store. Their record is kept so past orders and
            drawers stay attributable.
          </CardContent>
        </Card>
      )}
    </div>
  )
}
