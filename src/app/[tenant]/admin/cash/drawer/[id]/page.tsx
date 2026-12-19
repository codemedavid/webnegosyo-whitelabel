import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getRequestCaller } from '@/lib/auth/request-caller'
import { readCutoffScheduleForDisplay } from '@/lib/business-day/read-schedule'
import { getCachedTenantBySlug } from '@/lib/cache'
import { cashAccessFor, cashHref } from '@/lib/cash/cash-page'
import { asCashRpcClient } from '@/lib/cash/cash-rpc'
import { reasonLabel } from '@/lib/cash/reasons'
import { listRemittances, REMITTANCE_STATUSES, type Remittance } from '@/lib/cash/remittances'
import { readShiftSales } from '@/lib/cash/shift-sales'
import { addDays, parsePickerQuery, resolvePickerPeriod, withPickerQuery, queryOf } from '@/lib/date-picker/picker-period'
import { buildDrawerReport, drawerDayOf } from '@/lib/staff-activity/drawer-report'
import { toDrawerSales, DRAWER_SALES_SCOPE, DRAWER_SALES_UNAVAILABLE_NOTE } from '@/lib/staff-activity/drawer-sales'
import { readStaffShiftsAs } from '@/lib/staff-activity/staff-activity-service'
import { createClient } from '@/lib/supabase/server'
import { formatMoney } from '@/components/admin/cash/cash-format'
import { CashLoadFailed, CashLocked } from '@/components/admin/cash/cash-states'
import { PrintButton } from '@/components/admin/cash/print-button'
import { ShiftSalesReportView } from '@/components/admin/cash/shift-sales-report'
import { remitStatus } from '@/components/admin/cash/shifts-model'
import { DrawerReportView } from '@/components/admin/staff/drawer-report-view'

interface DrawerPageProps {
  params: Promise<{ tenant: string; id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Print only the report, not the admin shell around it. Static CSS, no user input. */
const PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  #drawer-print, #drawer-print * { visibility: visible !important; }
  #drawer-print { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 0; }
  .drawer-print-hide { display: none !important; }
}`

/** A shift's hand-over, if it made one. Advisory: the report opens without it. */
async function readRemittance(db: SupabaseClient, tenantId: string, day: string, shiftId: string): Promise<Remittance | null> {
  try {
    const list = await listRemittances(db, { tenantId, statuses: REMITTANCE_STATUSES, businessDay: day, outletId: null })
    return list.find((row) => row.kind === 'shift' && row.shiftId === shiftId) ?? null
  } catch (error) {
    console.error('[cash] remittance unavailable', error instanceof Error ? error.message : error)
    return null
  }
}

/**
 * `/[tenant]/admin/cash/drawer/[id]`: one cashier's drawer report, opened from
 * a row of Cash > Shifts. Same gate as the Cash page (`cash_manage`), and
 * every read goes through the caller's own session, so RLS decides which
 * drawers and which sales come back; another store's drawer is "not found".
 */
export default async function CashDrawerPage({ params, searchParams }: DrawerPageProps) {
  const [{ tenant: tenantSlug, id }, query] = await Promise.all([params, searchParams])
  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) notFound()

  const { appUser, roleError } = await getRequestCaller()
  const access = cashAccessFor(roleError ? null : appUser, tenant.id)
  if (!access.ok) {
    return (
      <div className="mx-auto w-full max-w-5xl">
        <CashLocked reason={access.reason} />
      </div>
    )
  }
  if (!UUID.test(id)) notFound()

  const db = (await createClient()) as unknown as SupabaseClient
  const branchOnly = access.scope.kind === 'branch' ? access.scope.outletId : undefined
  let shift
  try {
    ;[shift] = await readStaffShiftsAs(db, tenant.id, { sinceIso: '', shiftIds: [id], outletId: branchOnly })
  } catch (error) {
    console.error('[cash] drawer unavailable', error instanceof Error ? error.message : error)
    return (
      <div className="mx-auto w-full max-w-5xl">
        <CashLoadFailed what="this drawer" />
      </div>
    )
  }
  if (!shift) notFound()

  const day = drawerDayOf(shift)
  const { schedule } = await readCutoffScheduleForDisplay(db, tenant.id)
  const { period } = resolvePickerPeriod(parsePickerQuery(query, 'today'), Date.now(), { schedule, defaultPreset: 'today' })

  // The same cashier's drawers a month either side, for "earlier / later drawer".
  const [neighbours, salesResult, remittance] = await Promise.all([
    shift.staffUserId
      ? readStaffShiftsAs(db, tenant.id, {
          sinceIso: '',
          staffUserId: shift.staffUserId,
          fromDay: addDays(day, -31),
          toDay: addDays(day, 31),
          outletId: branchOnly,
        }).catch(() => [shift])
      : Promise.resolve([shift]),
    readShiftSales(asCashRpcClient(db), shift.id, DRAWER_SALES_SCOPE),
    readRemittance(db, tenant.id, day, shift.id),
  ])

  const backParams = withPickerQuery(new URLSearchParams(), queryOf(period), 'today')
  const branch = typeof query.branch === 'string' ? query.branch : null
  if (branch) backParams.set('branch', branch)
  const keep = backParams.toString() ? `?${backParams.toString()}` : ''
  const drawerHref = (shiftId: string) => `/${encodeURIComponent(tenantSlug)}/admin/cash/drawer/${shiftId}${keep}`
  const backHref = `${cashHref(tenantSlug, {})}${keep}`

  const ordered = [...neighbours].sort((a, b) => a.openedAt.localeCompare(b.openedAt))
  const at = ordered.findIndex((row) => row.id === shift.id)

  const sales = salesResult.ok ? toDrawerSales(salesResult.data) : null
  const salesNote = salesResult.ok
    ? salesResult.data.source === 'unavailable'
      ? DRAWER_SALES_UNAVAILABLE_NOTE
      : salesResult.data.hidden
        ? 'The money on a blind count stays hidden until the drawer is closed.'
        : null
    : salesResult.error.message
  const report = buildDrawerReport(shift, sales)
  const remit = remitStatus(remittance, shift.status === 'open')

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <style>{PRINT_CSS}</style>
      <div className="drawer-print-hide flex flex-wrap items-center justify-between gap-3">
        <Link href={backHref} className="inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-bold text-wn-stone hover:text-wn-ink">
          <ArrowLeft className="size-4" aria-hidden />
          Shifts
        </Link>
        <PrintButton label="Print drawer report" />
      </div>

      <article id="drawer-print" className="flex flex-col gap-5">
        <header>
          <p className="text-[12px] font-bold uppercase tracking-[0.16em] text-wn-stone">Drawer report</p>
          <h1 className="text-[26px] font-extrabold tracking-[-0.01em] text-wn-ink">{shift.staffName}</h1>
        </header>

        <DrawerReportView
          report={report}
          earlierHref={at > 0 ? drawerHref(ordered[at - 1].id) : null}
          laterHref={at >= 0 && at < ordered.length - 1 ? drawerHref(ordered[at + 1].id) : null}
          salesNote={salesNote}
        />

        <section data-testid="drawer-remit" className="flex flex-wrap items-center gap-2 text-[13.5px] text-wn-stone">
          <span className="font-bold text-wn-ink">Remit: {remit.text}</span>
          {remittance && (
            <span className="tabular-nums">
              · Handed over{' '}
              {remittance.handedOverCents === null ? 'not counted' : formatMoney(remittance.handedOverCents, { centavos: true })}
            </span>
          )}
          {shift.varianceReason && (
            <span>· Reason given: {reasonLabel(shift.varianceReason) ?? shift.varianceReason}</span>
          )}
        </section>

        {salesResult.ok && salesResult.data.source === 'server' && (
          <section className="flex flex-col gap-3">
            <h2 className="text-[17px] font-bold text-wn-ink">Items and receipts</h2>
            <ShiftSalesReportView report={salesResult.data} />
          </section>
        )}
      </article>
    </div>
  )
}
