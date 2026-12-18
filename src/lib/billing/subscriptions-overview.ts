/**
 * Everything the Subscriptions screen reads, in one call — shared by the web
 * page and the mobile console's bridge so both give the same verdicts.
 * Server only (service-role reads).
 */

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database.generated'
import {
  buildSubscriptionRoster,
  summarizeRoster,
  type RosterRow,
  type RosterSummary,
} from '@/lib/billing/subscription-roster'
import {
  collectedInMonth,
  recentPayments,
  summarizePaymentsByTenant,
  type MonthCollection,
  type RecentPayment,
} from '@/lib/billing/payment-history'
import {
  buildCollectionsInsights,
  summarizeCollections,
  type CollectionsInsight,
  type CollectionsSummary,
} from '@/lib/billing/collections-insight'
import {
  ROSTER_SUBSCRIPTION_COLUMNS,
  loadActivitySnapshots,
  loadPaymentLedger,
  toRosterInputs,
  type RosterSubscriptionShape,
} from '@/lib/billing/collections-data'
import { buildAllowanceRows, type AllowanceStaffMember } from '@/lib/billing/tenant-allowances'

/**
 * The caller passes the service-role client: this loader reads every store's
 * billing, so only a page or action that has already checked super admin calls it.
 */
type AdminClient = SupabaseClient<Database>

export interface OverviewTenantShape {
  id: string
  name: string
  slug: string
  is_active: boolean | null
  max_outlets: number | null
  max_staff_per_branch: number | null
  created_at: string | null
}

export interface SubscriptionsOverview {
  rows: RosterRow[]
  summary: RosterSummary
  allowances: ReturnType<typeof buildAllowanceRows>
  insights: Record<string, CollectionsInsight> | undefined
  collections: CollectionsSummary | undefined
  collected: MonthCollection | undefined
  recent: RecentPayment[] | undefined
  tenantNames: Record<string, string>
  /** False when the payment ledger could not be read (who owes is still right). */
  ledgerReadable: boolean
}

export async function loadSubscriptionsOverview(
  admin: AdminClient,
  nowIso: string,
  options: { recentLimit?: number } = {}
): Promise<SubscriptionsOverview> {
  const supabase = admin
  const [
    { data: tenants },
    { data: subscriptions },
    { data: outlets },
    { data: staff },
    ledger,
    activity,
  ] = await Promise.all([
    supabase
      .from('tenants')
      .select('id, name, slug, is_active, max_outlets, max_staff_per_branch, created_at')
      .order('name'),
    supabase.from('tenant_subscriptions').select(ROSTER_SUBSCRIPTION_COLUMNS),
    // Whole-table reads, counted in JS: PostgREST has no GROUP BY, and both
    // tables are small (single-digit rows per tenant across the platform).
    supabase.from('outlets').select('id, tenant_id'),
    supabase.from('app_users').select('tenant_id, outlet_id, is_owner'),
    loadPaymentLedger(supabase),
    loadActivitySnapshots(nowIso),
  ])

  const tenantRows = (tenants ?? []) as OverviewTenantShape[]
  const inputs = toRosterInputs(tenantRows, (subscriptions ?? []) as RosterSubscriptionShape[])
  const rows = buildSubscriptionRoster(inputs, nowIso)
  const insights = ledger
    ? buildCollectionsInsights(rows, summarizePaymentsByTenant(ledger), activity)
    : undefined

  // Group once per table rather than filtering inside the tenant loop, so the
  // work stays linear in rows instead of quadratic as the platform grows.
  const outletsByTenant = new Map<string, string[]>()
  for (const outlet of (outlets ?? []) as { id: string; tenant_id: string }[]) {
    outletsByTenant.set(outlet.tenant_id, [...(outletsByTenant.get(outlet.tenant_id) ?? []), outlet.id])
  }
  const staffByTenant = new Map<string, AllowanceStaffMember[]>()
  for (const member of (staff ?? []) as {
    tenant_id: string
    outlet_id: string | null
    is_owner: boolean | null
  }[]) {
    staffByTenant.set(member.tenant_id, [
      ...(staffByTenant.get(member.tenant_id) ?? []),
      { outletId: member.outlet_id ?? null, isOwner: member.is_owner },
    ])
  }
  const allowances = buildAllowanceRows(
    tenantRows.map((tenant) => ({
      tenantId: tenant.id,
      maxOutlets: tenant.max_outlets,
      maxStaffPerBranch: tenant.max_staff_per_branch,
      outletIds: outletsByTenant.get(tenant.id) ?? [],
      staff: staffByTenant.get(tenant.id) ?? [],
    }))
  )

  return {
    rows,
    summary: summarizeRoster(rows),
    allowances,
    insights,
    collections: insights ? summarizeCollections(rows, insights) : undefined,
    collected: ledger ? collectedInMonth(ledger, nowIso) : undefined,
    recent: ledger ? recentPayments(ledger, options.recentLimit ?? 10) : undefined,
    tenantNames: Object.fromEntries(rows.map((row) => [row.tenantId, row.name])),
    ledgerReadable: ledger !== null,
  }
}
