import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DrawerDay } from '@/lib/staff-activity/drawer-report'
import { drawerLabelOf } from '@/lib/staff-activity/drawer-report'
import { judgeShift } from '@/lib/staff-activity/shift-summary'
import { formatMoney, shiftTimesLabel } from '@/components/admin/cash/cash-format'
import { DrawerVerdictPill } from './drawer-report-view'

/**
 * A person's drawers in the picked dates, newest day first. A day with two or
 * more drawers gets a "Whole day" row on top that opens their combined
 * report; each drawer opens its own.
 */

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

function dayBadge(day: string) {
  const date = new Date(`${day}T00:00:00.000Z`)
  return { weekday: WEEKDAY.format(date), dayOfMonth: String(date.getUTCDate()) }
}

export interface StaffDrawerListProps {
  days: readonly DrawerDay[]
  /** Total sales per drawer in centavos; absent = unknown. */
  salesCents: Readonly<Record<string, number | null>>
  /** The selected row: a shift id, or `day:YYYY-MM-DD` for a whole day. */
  selected: string | null
  drawerHref: (shiftId: string) => string
  wholeDayHref: (day: string) => string
}

function DayBadge({ day }: { day: string }) {
  const badge = dayBadge(day)
  return (
    <div className="grid w-11 shrink-0 place-items-center rounded-xl bg-wn-sand py-1 text-center leading-tight">
      <small className="text-[11px] font-semibold uppercase text-wn-stone">{badge.weekday}</small>
      <b className="text-[17px] text-wn-ink">{badge.dayOfMonth}</b>
    </div>
  )
}

export function StaffDrawerList({ days, salesCents, selected, drawerHref, wholeDayHref }: StaffDrawerListProps) {
  if (days.length === 0) {
    return <p className="px-4 py-8 text-center text-[14px] text-wn-stone">No drawers in these dates.</p>
  }

  const salesText = (ids: readonly string[]) => {
    const values = ids.map((id) => salesCents[id])
    if (values.some((value) => value === null || value === undefined)) return null
    return `${formatMoney(values.reduce<number>((sum, value) => sum + (value ?? 0), 0), { centavos: false })} sales`
  }

  return (
    <ul data-testid="staff-drawer-list" className="divide-y divide-wn-line">
      {days.map(({ businessDay, shifts }) => {
        const isMulti = shifts.length > 1
        const wholeKey = `day:${businessDay}`
        const closed = shifts.filter((shift) => shift.status !== 'open')
        const counted = closed.map(judgeShift).filter((verdict) => verdict.variance !== null)
        const openCount = shifts.length - closed.length
        const netCents = Math.round(counted.reduce((sum, verdict) => sum + (verdict.variance ?? 0), 0) * 100)
        const wholeVerdict =
          openCount === shifts.length ? 'open' : netCents === 0 ? 'balanced' : netCents < 0 ? 'short' : 'over'
        const wholeSales = salesText(shifts.map((shift) => shift.id))

        return (
          <li key={businessDay}>
            {isMulti && (
              <Link
                href={wholeDayHref(businessDay)}
                scroll={false}
                data-testid={`whole-day-${businessDay}`}
                aria-current={selected === wholeKey ? 'true' : undefined}
                className={cn(
                  'flex min-h-16 items-center gap-3 bg-wn-coral-wash/60 px-4 py-2 hover:bg-wn-coral-wash',
                  selected === wholeKey && 'ring-2 ring-inset ring-wn-coral',
                )}
              >
                <DayBadge day={businessDay} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-wn-ink">Whole day · {shifts.length} drawers</p>
                  <p className="text-[13px] text-wn-stone">
                    {[wholeSales, openCount > 0 ? `${openCount} still open` : null].filter(Boolean).join(' · ') ||
                      'Both drawers added up'}
                  </p>
                </div>
                <DrawerVerdictPill verdict={wholeVerdict} varianceCents={netCents} />
                <ChevronRight className="size-4 text-wn-stone" aria-hidden />
              </Link>
            )}
            <ul className={cn(isMulti && 'divide-y divide-wn-line border-t border-wn-line')}>
              {shifts.map((shift) => {
                const verdict = judgeShift(shift)
                const sales = salesText([shift.id])
                return (
                  <li key={shift.id}>
                    <Link
                      href={drawerHref(shift.id)}
                      scroll={false}
                      data-testid={`drawer-row-${shift.id}`}
                      aria-current={selected === shift.id ? 'true' : undefined}
                      className={cn(
                        'flex min-h-16 items-center gap-3 px-4 py-2 hover:bg-wn-sand/40',
                        isMulti && 'pl-[4.25rem]',
                        selected === shift.id && 'bg-wn-sand/60 ring-2 ring-inset ring-wn-coral',
                      )}
                    >
                      {!isMulti && <DayBadge day={businessDay} />}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-wn-ink">{shiftTimesLabel(shift.openedAt, shift.closedAt)}</p>
                        <p className="text-[13px] text-wn-stone">
                          {[drawerLabelOf(shift), sales].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <DrawerVerdictPill
                        verdict={verdict.kind}
                        varianceCents={verdict.variance === null ? null : Math.round(verdict.variance * 100)}
                      />
                      <ChevronRight className="size-4 text-wn-stone" aria-hidden />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
