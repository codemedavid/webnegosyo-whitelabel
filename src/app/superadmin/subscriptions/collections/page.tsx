/**
 * "Who to ask" — the team's shared collections worklist
 * (plan 2026-12-11-subscriptions-everyone-can-see.md). Gated on
 * subscriptions.view by the console path rule for /superadmin/subscriptions;
 * checked again here because the reads use the service role.
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getConsoleCaller } from '@/lib/platform-staff/guard'
import { hasPlatformPermission } from '@/lib/platform-staff/permissions'
import { createAdminClient } from '@/lib/supabase/admin'
import { buildWorklist } from '@/lib/billing/collections-worklist'
import { loadWorklistData } from '@/lib/billing/worklist-data'
import { WhoToAsk } from '@/components/superadmin/subscriptions/who-to-ask'
import { Breadcrumbs } from '@/components/shared/breadcrumbs'
import { PageHeader } from '@/components/superadmin/ui/primitives'

export const dynamic = 'force-dynamic'

export default async function WhoToAskPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const caller = await getConsoleCaller()
  if (!caller || !hasPlatformPermission(caller.appUser, 'subscriptions.view')) redirect('/superadmin')

  const { view: rawView } = await searchParams
  const view = rawView === 'mine' ? 'mine' : 'all'
  const nowIso = new Date().toISOString()
  const data = await loadWorklistData(createAdminClient(), nowIso)
  const worklist = buildWorklist(data.inputs, nowIso, view === 'mine' ? { collectorUserId: caller.user.id } : {})

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: 'Dashboard', href: '/superadmin' },
          { label: 'Subscriptions', href: '/superadmin/subscriptions' },
          { label: 'Who to ask' },
        ]}
      />
      <PageHeader
        eyebrow="Billing"
        title="Who to ask"
        subtitle="Everyone on the team works from this list. Log every ask so nobody asks a store twice."
        actions={
          <Link
            href="/superadmin/subscriptions"
            className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white/80 hover:border-white/30 hover:text-white"
          >
            All subscriptions
          </Link>
        }
      />
      {(!data.activityKnown || !data.ledgerKnown) && (
        <p role="alert" className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          {!data.activityKnown ? 'Order activity could not be read, so trading/not trading is unknown. ' : ''}
          {!data.ledgerKnown ? 'The payment ledger could not be read, so "last paid" is missing.' : ''}
        </p>
      )}
      <WhoToAsk
        worklist={worklist}
        team={data.team}
        receiptLinks={data.receiptLinks}
        canEdit={hasPlatformPermission(caller.appUser, 'subscriptions.edit')}
        view={view}
      />
    </div>
  )
}
