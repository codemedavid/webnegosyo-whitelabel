/**
 * The reads behind "Who to ask" (service role; the page checks
 * subscriptions.view before calling). Every table is paged past the
 * 1000-row API cap.
 */

import type { createAdminClient } from '@/lib/supabase/admin'
import { loadActivitySnapshots, loadPaymentLedger } from '@/lib/billing/collections-data'
import { summarizePaymentsByTenant } from '@/lib/billing/payment-history'
import { planForLead } from '@/lib/billing/plans'
import { SUBSCRIPTION_RECEIPT_BUCKET } from '@/lib/billing/receipt-submission'
import type { WorklistContact, WorklistInput, WorklistSubmission } from '@/lib/billing/collections-worklist'

type AdminClient = ReturnType<typeof createAdminClient>
const PAGE = 1000

async function pagedRows<T>(
  read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  label: string
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; from < 100_000; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1)
    if (error) throw new Error(`${label}: ${error.message}`)
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) break
  }
  return rows
}

export const WORKLIST_SUBSCRIPTION_COLUMNS =
  'tenant_id, status, paid_through, grace_days, plan_code, monthly_price_php, billing_months, cycle_price_php, collector_user_id'

export interface TeamMember {
  userId: string
  name: string
}

export interface WorklistData {
  inputs: WorklistInput[]
  team: TeamMember[]
  /** Signed links (5 min) to receipt files, by submission id. */
  receiptLinks: Record<string, string>
  activityKnown: boolean
  ledgerKnown: boolean
}

interface SubRow {
  tenant_id: string
  status: string | null
  paid_through: string | null
  grace_days: number | null
  plan_code: string | null
  monthly_price_php: number | null
  billing_months: number | null
  cycle_price_php: number | null
  collector_user_id: string | null
}

export async function loadWorklistData(admin: AdminClient, nowIso: string): Promise<WorklistData> {
  const [tenants, subscriptions, contacts, submissions, leads, accounts, ledger, activity] = await Promise.all([
    pagedRows<{ id: string; name: string; slug: string }>((a, b) => admin.from('tenants').select('id, name, slug').order('id').range(a, b), 'tenants'),
    pagedRows<SubRow>((a, b) => admin.from('tenant_subscriptions').select(WORKLIST_SUBSCRIPTION_COLUMNS).order('tenant_id').range(a, b), 'subscriptions'),
    // The last 120 days of asks is plenty to know who asked and what was promised.
    pagedRows<{ tenant_id: string; staff_user_id: string | null; channel: string; note: string | null; promised_on: string | null; next_follow_up: string | null; created_at: string }>(
      (a, b) =>
        admin
          .from('subscription_collection_contacts')
          .select('tenant_id, staff_user_id, channel, note, promised_on, next_follow_up, created_at')
          .gte('created_at', new Date(Date.parse(nowIso) - 120 * 86_400_000).toISOString())
          .order('created_at', { ascending: false })
          .order('id')
          .range(a, b),
      'contacts'
    ),
    pagedRows<{ id: string; tenant_id: string; amount_php: number; method: string; reference: string; paid_on: string; created_at: string; review_due_at: string; receipt_path: string | null }>(
      (a, b) =>
        admin
          .from('subscription_payment_submissions')
          .select('id, tenant_id, amount_php, method, reference, paid_on, created_at, review_due_at, receipt_path')
          .eq('status', 'pending')
          .order('review_due_at')
          .range(a, b),
      'submissions'
    ),
    pagedRows<{ tenant_id: string | null; payment_term: string | null; amount: number | null; created_at: string; phone: string | null; email: string | null }>(
      (a, b) =>
        admin
          .from('checkout_leads')
          .select('tenant_id, payment_term, amount, created_at, phone, email')
          .not('tenant_id', 'is', null)
          .order('created_at', { ascending: false })
          .order('id')
          .range(a, b),
      'leads'
    ),
    pagedRows<{ user_id: string; role: string; tenant_id: string | null; is_owner: boolean | null; display_name: string | null; email: string | null }>(
      (a, b) =>
        admin
          .from('app_users')
          .select('user_id, role, tenant_id, is_owner, display_name, email')
          .or('is_owner.eq.true,role.eq.superadmin,role.eq.platform_staff')
          .order('user_id')
          .range(a, b),
      'accounts'
    ),
    loadPaymentLedger(admin),
    loadActivitySnapshots(nowIso),
  ])

  const team: TeamMember[] = accounts
    .filter((account) => account.role === 'superadmin' || account.role === 'platform_staff')
    .map((account) => ({ userId: account.user_id, name: account.display_name || account.email || 'Team member' }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const teamName = new Map(team.map((member) => [member.userId, member.name]))

  const ownerEmail = new Map<string, string>()
  for (const account of accounts) {
    if (account.is_owner && account.tenant_id && account.email && !ownerEmail.has(account.tenant_id)) {
      ownerEmail.set(account.tenant_id, account.email)
    }
  }

  const latestLead = new Map<string, (typeof leads)[number]>()
  for (const lead of leads) if (lead.tenant_id && !latestLead.has(lead.tenant_id)) latestLead.set(lead.tenant_id, lead)

  const subscriptionBy = new Map(subscriptions.map((row) => [row.tenant_id, row]))
  const payments = ledger ? summarizePaymentsByTenant(ledger) : new Map()

  const contactsBy = new Map<string, WorklistContact[]>()
  for (const row of contacts) {
    const list = contactsBy.get(row.tenant_id) ?? []
    list.push({
      createdAt: row.created_at,
      staffUserId: row.staff_user_id,
      staffName: row.staff_user_id ? teamName.get(row.staff_user_id) ?? null : null,
      channel: row.channel,
      note: row.note,
      promisedOn: row.promised_on,
      nextFollowUp: row.next_follow_up,
    })
    contactsBy.set(row.tenant_id, list)
  }

  const submissionsBy = new Map<string, WorklistSubmission[]>()
  for (const row of submissions) {
    const list = submissionsBy.get(row.tenant_id) ?? []
    list.push({
      id: row.id,
      amountPhp: Number(row.amount_php),
      method: row.method,
      reference: row.reference,
      paidOn: row.paid_on,
      createdAt: row.created_at,
      reviewDueAt: row.review_due_at,
      hasReceipt: Boolean(row.receipt_path),
    })
    submissionsBy.set(row.tenant_id, list)
  }

  const receiptLinks: Record<string, string> = {}
  const withFiles = submissions.filter((row) => row.receipt_path)
  if (withFiles.length > 0) {
    const { data } = await admin.storage
      .from(SUBSCRIPTION_RECEIPT_BUCKET)
      .createSignedUrls(withFiles.map((row) => row.receipt_path as string), 300)
    for (const [index, link] of (data ?? []).entries()) {
      if (link.signedUrl) receiptLinks[withFiles[index].id] = link.signedUrl
    }
  }

  const inputs: WorklistInput[] = tenants.map((tenant) => {
    const subscription = subscriptionBy.get(tenant.id) ?? null
    const payment = payments.get(tenant.id)
    const snapshot = activity?.get(tenant.id) ?? null
    const lead = latestLead.get(tenant.id)
    return {
      tenantId: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      subscription,
      orders30d: snapshot && snapshot.source !== 'unreachable' ? snapshot.orders30d : null,
      lastOrderAt: snapshot?.lastOrderAt ?? null,
      paymentCount: payment?.paymentCount ?? 0,
      lastPaidAt: payment?.lastPaidAt ?? null,
      contacts: contactsBy.get(tenant.id) ?? [],
      pendingSubmissions: submissionsBy.get(tenant.id) ?? [],
      signupPlan: lead ? planForLead({ paymentTerm: lead.payment_term, amount: lead.amount, createdAt: lead.created_at }) : null,
      contactPhone: lead?.phone ?? null,
      contactEmail: ownerEmail.get(tenant.id) ?? lead?.email ?? null,
      collectorName: subscription?.collector_user_id ? teamName.get(subscription.collector_user_id) ?? null : null,
    }
  })

  return { inputs, team, receiptLinks, activityKnown: activity !== null, ledgerKnown: ledger !== null }
}
