/**
 * The platform owner's collections screen. The reads live in
 * `collections-data.ts`, shared with the Collections calendar.
 */

import Link from 'next/link'
import { CalendarDays } from 'lucide-react'
import { loadSubscriptionsOverview } from '@/lib/billing/subscriptions-overview'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  collectionsTotalPhp,
  filterCollections,
  parseCollectionsFilter,
  resolveCollectionWindow,
  type CollectionWindow,
} from '@/lib/billing/collections-filter'
import type { RosterRow } from '@/lib/billing/subscription-roster'
import { toBusinessDayKey } from '@/lib/inventory/business-day'
import { RecentPaymentsPanel } from '@/components/superadmin/subscriptions/recent-payments-panel'
import { CollectionsTimeframePanel } from '@/components/superadmin/subscriptions/collections-timeframe-panel'
import { SubscriptionManager } from '@/components/superadmin/subscription-manager'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { PageHeader } from '@/components/superadmin/ui/primitives'

export const dynamic = 'force-dynamic'

const RECENT_PAYMENTS_SHOWN = 10
const BASE_PATH = '/superadmin/subscriptions'

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

interface SubscriptionsPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}

export default async function SubscriptionsPage({ searchParams }: SubscriptionsPageProps) {
  const params = (await searchParams) ?? {}
  const nowIso = new Date().toISOString()
  const todayKey = toBusinessDayKey(nowIso)
  const overview = await loadSubscriptionsOverview(createAdminClient(), nowIso, { recentLimit: RECENT_PAYMENTS_SHOWN })
  const { rows, insights, tenantNames } = overview

  const filter = parseCollectionsFilter({
    due: firstValue(params.due),
    from: firstValue(params.from),
    to: firstValue(params.to),
    overdue: firstValue(params.overdue),
  })
  let filterError: string | null = null
  let window: CollectionWindow | null = null
  let dueRows: RosterRow[] = []
  try {
    window = resolveCollectionWindow(filter, todayKey)
    dueRows = filterCollections(rows, filter, todayKey)
  } catch (error) {
    filterError = error instanceof Error ? error.message : 'Check the dates.'
  }

  // No padding of its own: the superadmin layout already frames the page, and
  // the second p-6 pushed the table a full gutter off every sibling screen.
  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[{ label: 'Dashboard', href: '/superadmin' }, { label: 'Subscriptions' }]}
      />
      <PageHeader
        eyebrow="Billing"
        title="Subscriptions"
        subtitle="Stores trading without paying first, then overdue. Marking a client paid extends their access immediately."
        actions={
          <Link
            href="/superadmin/subscriptions/calendar"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white/80 transition-colors hover:border-white/30 hover:text-white"
          >
            <CalendarDays className="h-4 w-4" />
            Collections calendar
          </Link>
        }
      />

      {!overview.ledgerReadable && (
        <p
          role="alert"
          className="rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-sm text-red-300"
        >
          The payment ledger could not be read, so payment history is hidden. Who owes is still
          accurate.
        </p>
      )}

      <CollectionsTimeframePanel
        basePath={BASE_PATH}
        preset={filter.preset}
        window={window}
        minDaysOverdue={filter.minDaysOverdue}
        rows={dueRows}
        totalPhp={collectionsTotalPhp(dueRows)}
        error={filterError}
      />

      <SubscriptionManager
        rows={rows}
        summary={overview.summary}
        allowances={overview.allowances}
        insights={insights}
        collections={overview.collections}
        collected={overview.collected}
        nowIso={nowIso}
      />

      {overview.recent && (
        <RecentPaymentsPanel payments={overview.recent} tenantNames={tenantNames} />
      )}
    </div>
  )
}
