/**
 * "Collect in a time frame": which clients fall due today, this week, this
 * month or in a custom range, optionally only those at least N days overdue.
 *
 * Server-rendered like the Store activity range picker: presets are links and
 * the custom range is a GET form, so the filter lives in the URL. The list
 * comes from `filterCollections`, the same function the mobile console uses.
 */

import Link from 'next/link'
import { Panel, SectionHeader } from '@/components/superadmin/ui/primitives'
import { formatCurrency } from '@/components/superadmin/ui/format'
import { dueDayKeyOf } from '@/lib/billing/collections-calendar'
import type { CollectionPreset, CollectionWindow } from '@/lib/billing/collections-filter'
import type { RosterRow } from '@/lib/billing/subscription-roster'

const PRESETS: { value: Exclude<CollectionPreset, 'custom'>; label: string }[] = [
  { value: 'all', label: 'Any date' },
  { value: 'today', label: 'Today' },
  { value: 'this_week', label: 'This week' },
  { value: 'this_month', label: 'This month' },
]

const OVERDUE_STEPS = [0, 1, 7, 30] as const

const DATE_INPUT =
  'rounded-lg border border-white/15 bg-black px-3 py-1.5 text-sm text-white [color-scheme:dark] focus:border-white/40 focus:outline-none'

interface Props {
  basePath: string
  preset: CollectionPreset
  window: CollectionWindow | null
  minDaysOverdue: number
  rows: RosterRow[]
  totalPhp: number
  error: string | null
}

function href(basePath: string, params: Record<string, string | number>): string {
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)])
  ).toString()
  return `${basePath}?${query}`
}

function formatDay(dayKey: string | null): string {
  if (!dayKey) return '—'
  return new Date(`${dayKey}T00:00:00.000Z`).toLocaleDateString('en-PH', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  })
}

export function CollectionsTimeframePanel({
  basePath,
  preset,
  window,
  minDaysOverdue,
  rows,
  totalPhp,
  error,
}: Props) {
  const pill = (isActive: boolean) =>
    `whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
      isActive ? 'bg-white text-black' : 'text-white/60 hover:text-white'
    }`

  return (
    <Panel>
      <SectionHeader
        title="Collect in a time frame"
        subtitle={`${rows.length} ${rows.length === 1 ? 'client' : 'clients'} · ${formatCurrency(totalPhp)} for their next month`}
      />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1">
          {PRESETS.map((item) => (
            <Link
              key={item.value}
              href={href(basePath, { due: item.value, overdue: minDaysOverdue })}
              scroll={false}
              aria-current={preset === item.value ? 'true' : undefined}
              className={pill(preset === item.value)}
            >
              {item.label}
            </Link>
          ))}
        </div>
        <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1">
          {OVERDUE_STEPS.map((days) => (
            <Link
              key={days}
              href={href(basePath, {
                due: preset,
                overdue: days,
                ...(preset === 'custom' && window ? { from: window.fromDayKey, to: window.toDayKey } : {}),
              })}
              scroll={false}
              aria-current={minDaysOverdue === days ? 'true' : undefined}
              className={pill(minDaysOverdue === days)}
            >
              {days === 0 ? 'Any lateness' : `${days}+ days late`}
            </Link>
          ))}
        </div>
        <form method="get" action={basePath} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="due" value="custom" />
          <input type="hidden" name="overdue" value={minDaysOverdue} />
          <label className="flex items-center gap-2 text-xs text-white/55">
            From
            <input type="date" name="from" defaultValue={window?.fromDayKey} required className={DATE_INPUT} />
          </label>
          <label className="flex items-center gap-2 text-xs text-white/55">
            To
            <input type="date" name="to" defaultValue={window?.toDayKey} required className={DATE_INPUT} />
          </label>
          <button
            type="submit"
            className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs font-medium text-white/80 hover:border-white/30 hover:text-white"
          >
            Show
          </button>
        </form>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-red-300">
          {error}
        </p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-sm text-white/50">Nobody falls due in this time frame.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-white/40">
              <tr>
                <th className="py-2 pr-4 font-medium">Client</th>
                <th className="py-2 pr-4 font-medium">Due</th>
                <th className="py-2 pr-4 font-medium">Days late</th>
                <th className="py-2 font-medium text-right">Monthly</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((row) => (
                <tr key={row.tenantId}>
                  <td className="py-2 pr-4">
                    <Link href={`/superadmin/tenants/${row.tenantId}`} className="text-white hover:underline">
                      {row.name}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-white/70">{formatDay(dueDayKeyOf(row))}</td>
                  <td className={`py-2 pr-4 ${row.daysOverdue > 0 ? 'text-amber-300' : 'text-white/50'}`}>
                    {row.daysOverdue > 0 ? row.daysOverdue : '—'}
                  </td>
                  <td className="py-2 text-right text-white/80">{formatCurrency(row.monthlyPricePhp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}
