import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DrawerLedgerLine, DrawerReport } from '@/lib/staff-activity/drawer-report'
import type { ShiftVerdictKind } from '@/lib/staff-activity/shift-summary'
import { clockLabel, dayLabel, formatMoney, shiftTimesLabel } from '@/components/admin/cash/cash-format'

/**
 * The drawer report from the Staff management design: the result on top
 * (short, over, balanced or still open), then the cash in the drawer line by
 * line, the sales by payment, and every time cash went in or out. A whole-day
 * report also lists the drawers it adds up.
 *
 * Server-rendered: every link is built by the page.
 */

const money = (cents: number | null) => formatMoney(cents, { centavos: true })

function signedMoney(cents: number): string {
  if (cents === 0) return money(0)
  return `${cents < 0 ? '−' : '+'}${money(Math.abs(cents))}`
}

export function DrawerVerdictPill({ verdict, varianceCents }: { verdict: ShiftVerdictKind; varianceCents: number | null }) {
  const [text, tone] =
    verdict === 'open'
      ? ['Open', 'bg-[#E8EBF5] text-[#4A5A92]']
      : verdict === 'uncounted'
        ? ['Not counted', 'bg-wn-sand text-wn-stone']
        : verdict === 'balanced'
          ? ['Balanced', 'bg-emerald-50 text-emerald-800']
          : verdict === 'short'
            ? [`Short ${money(Math.abs(varianceCents ?? 0))}`, 'bg-red-50 text-red-700']
            : [`Over ${money(Math.abs(varianceCents ?? 0))}`, 'bg-amber-50 text-amber-800']
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[12.5px] font-bold', tone)}>
      {text}
    </span>
  )
}

function Hero({ report }: { report: DrawerReport }) {
  const isWhole = report.kind === 'whole_day'
  if (report.verdict === 'open' || report.verdict === 'uncounted') {
    const openCount = report.parts.filter((part) => part.verdict === 'open').length
    const headline =
      report.verdict === 'uncounted'
        ? 'Closed without a count'
        : isWhole
          ? `${openCount} of ${report.parts.length} drawers still open`
          : 'Drawer still open'
    const cashSales = report.ledger.find((line) => line.key === 'cash_sales')?.cents ?? null
    return (
      <section data-testid="drawer-hero" className="rounded-2xl bg-[#211B16] p-5 text-[#FDFBF7]">
        <p className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#9DB0F0]">{headline}</p>
        <p className="mt-1 text-[32px] font-extrabold tabular-nums">{money(report.expectedCents)}</p>
        <p className="text-[13px] text-[#B8B2A7]">
          {report.expectedCents === null ? 'Known when the drawer is counted' : 'Should be in the drawer'}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <HeroTile label="Cash sales so far" value={money(cashSales)} />
          <HeroTile label="Counted" value={report.countedCents === null ? 'At close' : money(report.countedCents)} />
        </div>
      </section>
    )
  }
  const variance = report.varianceCents ?? 0
  const [label, color] =
    report.verdict === 'short' ? ['Short', 'text-[#F4A397]'] : report.verdict === 'over' ? ['Over', 'text-[#F7C66B]'] : ['Balanced', 'text-[#7FD3B0]']
  return (
    <section data-testid="drawer-hero" className="rounded-2xl bg-[#211B16] p-5 text-[#FDFBF7]">
      <p className={cn('text-[13px] font-bold uppercase tracking-[0.08em]', color)}>
        {label}
        {isWhole ? ' · whole day' : ''}
      </p>
      <p className={cn('mt-1 text-[34px] font-extrabold tabular-nums', color)}>{signedMoney(variance)}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <HeroTile label="Expected" value={money(report.expectedCents)} />
        <HeroTile label="Counted" value={money(report.countedCents)} />
      </div>
      {report.notes.length > 0 && (
        <p className="mt-3 text-[13.5px] text-[#E5E0D6]">Note: “{report.notes.join(' · ')}”</p>
      )}
    </section>
  )
}

function HeroTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/10 px-3 py-2">
      <p className="text-[12px] text-[#B8B2A7]">{label}</p>
      <p className="text-[17px] font-bold tabular-nums">{value}</p>
    </div>
  )
}

const SIGN_STYLE: Record<DrawerLedgerLine['sign'], [string, string]> = {
  plus: ['+', 'bg-emerald-50 text-emerald-700'],
  minus: ['−', 'bg-red-50 text-red-700'],
  total: ['', ''],
}

function Ledger({ report }: { report: DrawerReport }) {
  const isOpen = report.verdict === 'open'
  return (
    <section data-testid="drawer-ledger" className="rounded-2xl border border-wn-line bg-white p-4">
      <h2 className="mb-2 text-[15px] font-bold text-wn-ink">Cash in the drawer</h2>
      {report.ledger.map((line, index) => {
        if (line.sign === 'total') {
          if (line.key === 'counted' && isOpen && report.kind === 'drawer') return null
          return (
            <div key={line.key} className="flex items-center justify-between border-t border-wn-line py-2 text-[14px] font-bold text-wn-ink">
              <span>{line.key === 'expected' && isOpen ? 'Should be in drawer now' : line.label}</span>
              <span className="tabular-nums">{money(line.cents)}</span>
            </div>
          )
        }
        const [sign, style] = index === 0 ? ['₱', 'bg-wn-sand text-wn-stone'] : SIGN_STYLE[line.sign]
        return (
          <div key={line.key} className="flex items-center gap-3 py-1.5 text-[14px] text-wn-ink">
            <span className={cn('grid size-6 place-items-center rounded-full text-[12px] font-bold', style)}>{sign}</span>
            <span className="flex-1">
              {line.label}
              {line.key === 'float' && report.parts.length > 1 ? ` · ${report.parts.length} drawers` : ''}
            </span>
            <span className="tabular-nums">{money(line.cents)}</span>
          </div>
        )
      })}
      <p className="mt-2 text-[12.5px] text-wn-stone">Cash sales already have cash refunds taken off.</p>
    </section>
  )
}

function Payments({ report, salesNote }: { report: DrawerReport; salesNote: string | null }) {
  const payments = report.payments
  const total = payments?.reduce((sum, payment) => sum + payment.cents, 0) ?? null
  const top = Math.max(1, ...(payments ?? []).map((payment) => payment.cents))
  return (
    <section data-testid="drawer-payments" className="rounded-2xl border border-wn-line bg-white p-4">
      <h2 className="mb-2 flex items-center justify-between text-[15px] font-bold text-wn-ink">
        Sales by payment <span className="tabular-nums">{money(total)}</span>
      </h2>
      {payments === null ? (
        <p className="text-[13.5px] text-wn-stone">{salesNote ?? 'These sales couldn’t load.'}</p>
      ) : payments.length === 0 ? (
        <p className="text-[13.5px] text-wn-stone">No sales on this drawer.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {payments.map((payment) => (
            <li key={payment.label} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto] items-center gap-3 text-[14px]">
              <span className={cn('truncate', payment.isCash ? 'font-bold text-wn-ink' : 'text-wn-ink')}>{payment.label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-wn-sand">
                <span
                  className={cn('block h-full rounded-full', payment.isCash ? 'bg-wn-coral' : 'bg-wn-stone/50')}
                  style={{ width: `${(payment.cents / top) * 100}%` }}
                />
              </span>
              <span className="tabular-nums">
                <b>{money(payment.cents)}</b> <span className="text-wn-stone">·{payment.count}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[12.5px] text-wn-stone">Only cash goes in the drawer.</p>
    </section>
  )
}

const EVENT_COLOR: Record<string, string> = { pay_in: 'text-emerald-700', pay_out: 'text-red-700' }

function Events({ report }: { report: DrawerReport }) {
  const moves = report.events.filter((event) => event.kind !== 'opened' && event.kind !== 'closed')
  return (
    <section data-testid="drawer-events" className="rounded-2xl border border-wn-line bg-white p-4">
      <h2 className="mb-2 text-[15px] font-bold text-wn-ink">Cash in &amp; out</h2>
      {moves.length === 0 ? (
        <p className="text-[13.5px] text-wn-stone">No cash moved in or out.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-wn-line">
          {moves.map((event, index) => (
            <li key={`${event.at}-${index}`} className="flex items-start gap-3 py-2 text-[14px]">
              <span className="w-[4.5rem] shrink-0 text-[13px] tabular-nums text-wn-stone">{clockLabel(event.at)}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-wn-ink">{event.label}</p>
                <p className="text-[13px] text-wn-stone">
                  {[event.reason, event.byName, event.drawerLabel].filter(Boolean).join(' · ')}
                </p>
              </div>
              <b className={cn('tabular-nums', EVENT_COLOR[event.kind] ?? 'text-wn-ink')}>
                {event.kind === 'pay_in' ? '+' : '−'}
                {money(event.cents)}
              </b>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export interface DrawerReportViewProps {
  report: DrawerReport
  /** The earlier and later drawer of the same person; omit on a whole-day report. */
  earlierHref?: string | null
  laterHref?: string | null
  /** Opens one drawer of a whole-day report. */
  partHrefs?: Readonly<Record<string, string>>
  /** Why the sales are missing (no permission, not on the platform database…). */
  salesNote?: string | null
}

export function DrawerReportView({ report, earlierHref, laterHref, partHrefs, salesNote = null }: DrawerReportViewProps) {
  const isWhole = report.kind === 'whole_day'
  const when = isWhole
    ? `${dayLabel(report.businessDay)} · Whole day`
    : `${dayLabel(report.businessDay)} · ${shiftTimesLabel(report.openedAt, report.closedAt)}`
  const stepClass =
    'grid size-10 place-items-center text-wn-ink hover:bg-wn-sand/70 aria-disabled:pointer-events-none aria-disabled:opacity-30'

  return (
    <div data-testid="drawer-report" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p data-testid="drawer-report-when" className="text-[17px] font-bold text-wn-ink">
            {when}
          </p>
          <p className="text-[13.5px] text-wn-stone">
            {report.staffName} · {report.title}
            {report.closedByName ? ` · closed by ${report.closedByName}` : ''}
          </p>
        </div>
        {!isWhole && (
          <div className="flex items-center overflow-hidden rounded-xl border border-wn-line bg-white">
            <Link
              href={earlierHref ?? '#'}
              aria-label="Earlier drawer"
              aria-disabled={!earlierHref}
              data-testid="drawer-earlier"
              className={stepClass}
              scroll={false}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
            <span className="px-2 text-[13px] font-semibold text-wn-stone">Drawer</span>
            <Link
              href={laterHref ?? '#'}
              aria-label="Later drawer"
              aria-disabled={!laterHref}
              data-testid="drawer-later"
              className={stepClass}
              scroll={false}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </div>
        )}
      </div>

      <Hero report={report} />

      {isWhole && (
        <ul data-testid="drawer-parts" className="overflow-hidden rounded-2xl border border-wn-line bg-white">
          {report.parts.map((part) => (
            <li key={part.shiftId} className="border-b border-wn-line last:border-0">
              <Link
                href={partHrefs?.[part.shiftId] ?? '#'}
                scroll={false}
                className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-wn-sand/40"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-wn-ink">{shiftTimesLabel(part.openedAt, part.closedAt)}</p>
                  <p className="text-[13px] text-wn-stone">{part.drawerLabel}</p>
                </div>
                <DrawerVerdictPill verdict={part.verdict} varianceCents={part.varianceCents} />
                <ChevronRight className="size-4 text-wn-stone" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Ledger report={report} />
        <div className="flex flex-col gap-4">
          <Payments report={report} salesNote={salesNote} />
          <Events report={report} />
        </div>
      </div>
    </div>
  )
}
