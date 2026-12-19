'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { dayLabel, formatMoney, shiftTimesLabel, verdictPill, type VerdictTone } from './cash-format'
import { remitStatus, salesCellText, type ShiftSalesFigures, type ShiftTableRow } from './shifts-model'

const PILL_TONES: Readonly<Record<VerdictTone, string>> = {
  ok: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  bad: 'bg-red-50 text-red-800 ring-red-200',
  warn: 'bg-amber-50 text-amber-900 ring-amber-200',
  muted: 'bg-wn-sand text-wn-stone ring-wn-line',
}

export function Pill({ text, tone }: { text: string; tone: VerdictTone }) {
  return (
    <span className={cn('inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[12.5px] font-bold ring-1', PILL_TONES[tone])}>
      {text}
    </span>
  )
}

export function RemitPill({ row }: { row: ShiftTableRow }) {
  const status = remitStatus(row.remittance, row.shift.status === 'open')
  return <Pill text={status.text} tone={status.tone} />
}

function MoneyCell({ sales, pick }: { sales: ShiftSalesFigures; pick: 'netCents' | 'cashCents' | 'nonCashCents' }) {
  const text = salesCellText(sales)
  if (text !== null) return <span className="text-[12.5px] font-medium text-wn-stone">{text}</span>
  return <span>{sales.kind === 'ready' ? formatMoney(sales[pick]) : null}</span>
}

export interface ShiftsTableProps {
  rows: ShiftTableRow[]
  /** id → branch name, shown when the page reads every branch. */
  outletNames: Record<string, string>
  showBranch: boolean
  /** Show each row's business day (the dates cover more than one day). */
  showDay?: boolean
  /** shift id → its drawer report. */
  drawerHrefs: Readonly<Record<string, string>>
  /** Orders no drawer holds (online, and POS orders rung with no drawer open); null = no line. */
  outside?: ShiftSalesFigures | null
}

/**
 * Every shift of the picked days, each counting only its own cashier's sales.
 * A row opens that cashier's drawer report. Orders no drawer holds show on
 * their own line at the bottom, so nothing is counted twice or left out.
 */
export function ShiftsTable({ rows, outletNames, showBranch, showDay = false, drawerHrefs, outside = null }: ShiftsTableProps) {
  const router = useRouter()
  return (
    <>
      <div className="relative overflow-x-auto rounded-2xl bg-white ring-1 ring-border">
        <table className="w-full min-w-[920px] border-collapse text-left">
          <caption className="sr-only">Shifts in these dates, each with its own cashier’s sales. Select a row to open its drawer report.</caption>
          <thead>
            <tr className="border-b border-wn-line text-[12px] font-bold uppercase tracking-[0.08em] text-wn-stone">
              <th scope="col" className="px-4 py-3">Cashier</th>
              {showDay && <th scope="col" className="px-3 py-3">Day</th>}
              <th scope="col" className="px-3 py-3">Shift</th>
              <th scope="col" className="px-3 py-3 text-right">Net sales</th>
              <th scope="col" className="px-3 py-3 text-right">Cash</th>
              <th scope="col" className="px-3 py-3 text-right">Non-cash</th>
              <th scope="col" className="px-3 py-3 text-right">Counted</th>
              <th scope="col" className="px-3 py-3">Result</th>
              <th scope="col" className="px-3 py-3">Remit</th>
              <th scope="col" className="w-8 px-2 py-3"><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody className="text-[14px] tabular-nums text-wn-ink">
            {rows.map((row) => {
              const pill = verdictPill(row.verdict)
              const { shift } = row
              const branch = showBranch && shift.outletId ? outletNames[shift.outletId] : null
              return (
                <tr
                  key={shift.id}
                  data-testid={`cash-shift-row-${shift.id}`}
                  onClick={() => router.push(drawerHrefs[shift.id])}
                  className="cursor-pointer border-b border-wn-line last:border-b-0 hover:bg-wn-sand/60"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={drawerHrefs[shift.id]}
                      onClick={(event) => event.stopPropagation()}
                      className="block rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-wn-ink"
                    >
                      <span className="block font-bold">{shift.staffName}</span>
                      <span className="block text-[12.5px] text-wn-stone">
                        {[shift.drawerName ?? 'Own drawer', branch].filter(Boolean).join(' · ')}
                      </span>
                    </Link>
                  </td>
                  {showDay && <td className="whitespace-nowrap px-3 py-3">{dayLabel(shift.businessDay)}</td>}
                  <td className="px-3 py-3">
                    <span className="block whitespace-nowrap">{shiftTimesLabel(shift.openedAt, shift.closedAt)}</span>
                    {row.periodName && <span className="block text-[12.5px] text-wn-stone">{row.periodName}</span>}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold"><MoneyCell sales={row.sales} pick="netCents" /></td>
                  <td className="px-3 py-3 text-right"><MoneyCell sales={row.sales} pick="cashCents" /></td>
                  <td className="px-3 py-3 text-right"><MoneyCell sales={row.sales} pick="nonCashCents" /></td>
                  <td className="px-3 py-3 text-right">
                    {shift.countedCents === null ? <span className="text-wn-stone">—</span> : formatMoney(shift.countedCents, { centavos: true })}
                    {row.countAttempts !== null && row.countAttempts > 1 && (
                      <span className="block text-[12px] text-wn-stone">Recounted</span>
                    )}
                  </td>
                  <td className="px-3 py-3"><Pill text={pill.text} tone={pill.tone} /></td>
                  <td className="px-3 py-3"><RemitPill row={row} /></td>
                  <td className="px-2 py-3 text-wn-stone"><ChevronRight className="size-4" aria-hidden /></td>
                </tr>
              )
            })}
          </tbody>
          {outside && (
            <tfoot className="text-[14px] tabular-nums text-wn-ink">
              <tr data-testid="cash-shifts-outside" className="border-t-2 border-wn-line bg-wn-sand/40">
                <th scope="row" colSpan={showDay ? 3 : 2} className="px-4 py-3 text-left font-normal">
                  <span className="block font-bold">Online and other orders</span>
                  <span className="block text-[12.5px] text-wn-stone">
                    Not rung in any drawer{outside.kind === 'ready' ? ` · ${outside.receipts} ${outside.receipts === 1 ? 'order' : 'orders'}` : ''}
                  </span>
                </th>
                <td className="px-3 py-3 text-right font-semibold"><MoneyCell sales={outside} pick="netCents" /></td>
                <td className="px-3 py-3 text-right"><MoneyCell sales={outside} pick="cashCents" /></td>
                <td className="px-3 py-3 text-right"><MoneyCell sales={outside} pick="nonCashCents" /></td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  )
}
