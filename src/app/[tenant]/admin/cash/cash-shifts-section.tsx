import type { SupabaseClient } from '@supabase/supabase-js'
import { asCashRpcClient } from '@/lib/cash/cash-rpc'
import type { CashPageContext } from '@/lib/cash/cash-page'
import { listShiftRemittances, REMITTANCE_STATUSES, type Remittance } from '@/lib/cash/remittances'
import { listServicePeriods, type ServicePeriod } from '@/lib/cash/service-periods'
import { readCountAttempts } from '@/lib/cash/shift-counts'
import { FALLBACK_LOOKUP_LIMIT, readDrawerTotals, readSalesOutsideDrawers, type DrawerTotalsRead } from '@/lib/cash/shift-drawer-totals'
import { readShiftsForRange, summarizeCashShifts, type CashShift } from '@/lib/cash/shifts-read'
import { withPickerQuery, queryOf } from '@/lib/date-picker/picker-period'
import { createClient } from '@/lib/supabase/server'
import { KpiTile } from '@/components/admin/reports/kpi-tile'
import { formatMoney, netDifferenceLabel } from '@/components/admin/cash/cash-format'
import { CashLoadFailed, CashNotice } from '@/components/admin/cash/cash-states'
import { buildShiftRows, shiftSalesTotal } from '@/components/admin/cash/shifts-model'
import { ShiftsTable } from '@/components/admin/cash/shifts-table'

/** Each drawer's own cashier's sales (JAD 2026-12-19: count per cashier), a hundred drawers per call. */
function readSalesFor(db: SupabaseClient, shifts: readonly CashShift[]): Promise<DrawerTotalsRead> {
  return readDrawerTotals(asCashRpcClient(db), shifts.map((shift) => shift.id))
}

async function readPeriodsOrEmpty(db: SupabaseClient, tenantId: string): Promise<ServicePeriod[]> {
  try {
    return await listServicePeriods(db, tenantId)
  } catch (error) {
    // Advisory: the table still opens, rows just don't name their shift.
    console.error('[cash] service periods unavailable', error instanceof Error ? error.message : error)
    return []
  }
}

/** The day's end-of-shift remittances by shift. Advisory: the table opens without them. */
async function readShiftRemittances(
  db: SupabaseClient,
  context: CashPageContext,
  shiftIds: readonly string[],
): Promise<Map<string, Remittance>> {
  if (shiftIds.length === 0) return new Map()
  try {
    const list = await listShiftRemittances(db, {
      tenantId: context.tenantId,
      statuses: REMITTANCE_STATUSES,
      outletId: context.outletId,
      shiftIds,
    })
    return new Map(list.filter((row) => row.kind === 'shift' && row.shiftId).map((row) => [row.shiftId as string, row]))
  } catch (error) {
    console.error('[cash] remittances unavailable', error instanceof Error ? error.message : error)
    return new Map()
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** The Shifts tab: four figures, then every shift of the picked business days. */
export async function CashShiftsSection({ context, isPlatformBackend }: { context: CashPageContext; isPlatformBackend: boolean }) {
  const db = (await createClient()) as unknown as SupabaseClient
  let shifts: CashShift[]
  try {
    shifts = await readShiftsForRange(db, {
      tenantId: context.tenantId,
      fromDay: context.period.from,
      toDay: context.period.to,
      outletId: context.outletId,
    })
  } catch (error) {
    console.error('[cash] shifts unavailable', { tenantId: context.tenantId, error: error instanceof Error ? error.message : String(error) })
    return <CashLoadFailed />
  }

  if (shifts.length === 0) {
    return (
      <div className="rounded-2xl bg-white px-6 py-12 text-center ring-1 ring-border">
        <p className="text-[17px] font-extrabold text-wn-ink">
          No shifts {context.period.from === context.period.to ? 'on' : 'in'} {context.period.rangeLabel}.
        </p>
        <p className="mx-auto mt-1.5 max-w-md text-[14px] leading-snug text-wn-stone text-pretty">
          Cashiers start a shift in the app’s Drawer. Each one shows here with its sales and what was counted.
        </p>
      </div>
    )
  }

  const [periods, sales, outside, remittances, countAttempts] = await Promise.all([
    readPeriodsOrEmpty(db, context.tenantId),
    readSalesFor(db, shifts),
    // Orders no drawer holds over the picked days, on their own line.
    isPlatformBackend
      ? readSalesOutsideDrawers(asCashRpcClient(db), {
          tenantId: context.tenantId,
          startIso: new Date(context.period.start).toISOString(),
          endIso: new Date(context.period.end).toISOString(),
          outletId: context.outletId,
        })
      : Promise.resolve(null),
    readShiftRemittances(db, context, shifts.map((shift) => shift.id)),
    readCountAttempts(db, shifts.map((shift) => shift.id)),
  ])
  const rows = buildShiftRows(shifts, {
    figures: sales.figures,
    periodNames: new Map(periods.map((period) => [period.id, period.name])),
    remittances,
    countAttempts,
  })
  const summary = summarizeCashShifts(shifts)
  // Each row opens that cashier's drawer report; "Back" returns to these dates.
  const drawerBase = `/${encodeURIComponent(context.tenantSlug)}/admin/cash/drawer`
  const backParams = withPickerQuery(new URLSearchParams(), queryOf(context.period), 'today')
  if (context.outletId) backParams.set('branch', context.outletId)
  const backQuery = backParams.toString() ? `?${backParams.toString()}` : ''
  const total = shiftSalesTotal(rows)
  const loadedCount = rows.filter((row) => row.sales.kind === 'ready').length

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile
          label="Net sales on these shifts"
          valueCents={total.netCents}
          hint={[
            total.isComplete ? plural(rows.length, 'shift', 'shifts') : `${loadedCount} of ${rows.length} shifts added up`,
            outside?.kind === 'ready' && outside.receipts > 0 ? `${formatMoney(outside.netCents)} more not in a drawer` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <KpiTile label="Shifts" value={String(summary.count)} hint={summary.openCount > 0 ? `${summary.openCount} still open` : 'All ended'} />
        <KpiTile
          label="Cash counted"
          valueCents={summary.countedCount > 0 ? summary.countedCents : null}
          hint={summary.countedCount > 0 ? plural(summary.countedCount, 'drawer counted', 'drawers counted') : 'Nothing counted yet'}
        />
        <KpiTile
          label="Short / over"
          value={summary.countedCount > 0 ? netDifferenceLabel(summary.netDifferenceCents) : null}
          hint={
            summary.countedCount > 0
              ? `${summary.shortCount} short · ${summary.overCount} over · ${summary.exactCount} exact`
              : 'Shows once a drawer is counted'
          }
        />
      </div>
      {!isPlatformBackend && (
        <CashNotice>
          Sales per shift show in the app’s Drawer for this store: its orders are kept outside WebNegosyo’s main database. Counts and
          results below are complete.
        </CashNotice>
      )}
      {sales.isFallback && shifts.length > FALLBACK_LOOKUP_LIMIT && (
        <CashNotice>
          The first {FALLBACK_LOOKUP_LIMIT} shifts are added up here. Open any other shift to see its sales.
        </CashNotice>
      )}
      <ShiftsTable
        rows={rows}
        outletNames={context.outletNames}
        showBranch={context.branchOptions !== null && context.outletId === null}
        showDay={context.period.from !== context.period.to}
        drawerHrefs={Object.fromEntries(rows.map((row) => [row.shift.id, `${drawerBase}/${row.shift.id}${backQuery}`]))}
        outside={outside}
      />
      {summary.netDifferenceCents !== null && summary.netDifferenceCents !== 0 && (
        <p className="text-[13px] text-wn-stone tabular-nums">
          Net difference across counted drawers: {formatMoney(summary.netDifferenceCents, { centavos: true })}. Shortages are recorded here,
          never taken from anyone’s pay.
        </p>
      )}
    </>
  )
}
