'use server'

/**
 * Console writes (`subscriptions.edit`): marking a client paid, and setting
 * their allowances.
 *
 * Authorization is checked HERE, read from the caller's own session, and never
 * from an argument — a `tenantId` supplied by the client says nothing about who
 * is calling. Same arrangement as `denyUnlessOutletManager` in the outlets
 * actions.
 *
 * The RLS policy is superadmin-only too, so this is belt and braces. That is
 * deliberate: this is the one surface where a mistake lets a merchant grant
 * themselves unlimited free service, and every tenant admin — branch managers
 * included — is `role='admin'`, so there is no role string to fall back on.
 */

import { revalidatePath } from 'next/cache'
import { getConsoleCaller } from '@/lib/platform-staff/guard'
import { hasPlatformPermission, type PlatformPermission } from '@/lib/platform-staff/permissions'
import { createAdminClient } from '@/lib/supabase/admin'
import { createSupabaseSubscriptionStore } from '@/lib/billing/subscription-repository'
import { markPaid } from '@/lib/billing/subscription-service'
import {
  pauseSubscription,
  resumeSubscription,
  setBillingAnchor,
  setMonthlyPrice,
} from '@/lib/billing/subscription-lifecycle'
import {
  sanitizeOutletAllowance,
  sanitizeStaffAllowance,
} from '@/lib/billing/tenant-allowances'
import type { Database } from '@/types/database'
import { recordPlatformAudit, type AuditClient } from '@/lib/audit/platform-audit'
import {
  RECEIPT_LINK_TTL_SECONDS,
  SUBSCRIPTION_RECEIPT_BUCKET,
  buildReceiptPath,
  isReceiptContentType,
  isReceiptPathFor,
  splitReceiptPath,
} from '@/lib/billing/subscription-receipts'
import {
  collectionsTotalPhp,
  filterCollections,
  parseCollectionsFilter,
  resolveCollectionWindow,
} from '@/lib/billing/collections-filter'
import { dueDayKeyOf } from '@/lib/billing/collections-calendar'
import { loadSubscriptionsOverview } from '@/lib/billing/subscriptions-overview'
import { toBusinessDayKey } from '@/lib/inventory/business-day'
import type { SubscriptionRow, SubscriptionStore } from '@/lib/billing/subscription-service'

type AdminClient = ReturnType<typeof createAdminClient>

function auditClient(admin: AdminClient): AuditClient {
  return admin as unknown as AuditClient
}

/** The billing fields an audit row keeps, or null when the read fails. */
async function subscriptionSnapshot(
  store: SubscriptionStore,
  tenantId: string
): Promise<Partial<SubscriptionRow> | null> {
  try {
    const row = await store.getSubscription(tenantId)
    if (!row) return null
    return {
      status: row.status,
      monthly_price_php: row.monthly_price_php,
      paid_through: row.paid_through,
      billing_anchor_date: row.billing_anchor_date,
    }
  } catch {
    return null
  }
}

/** Whether the receipt object was really uploaded (a path alone proves nothing). */
async function receiptExists(admin: AdminClient, path: string): Promise<boolean> {
  const { folder, name } = splitReceiptPath(path)
  const { data, error } = await admin.storage
    .from(SUBSCRIPTION_RECEIPT_BUCKET)
    .list(folder, { search: name, limit: 1 })
  if (error) return false
  return (data ?? []).some((object) => object.name === name)
}

const NOT_ALLOWED = 'You do not have access to manage subscriptions.'

function fail(error: unknown, fallback: string) {
  return { success: false as const, error: error instanceof Error ? error.message : fallback }
}

/**
 * The signed-in console caller's id when they hold `permission`, or null.
 *
 * Returns the id rather than a boolean because the payment ledger records who
 * wrote the row — an unattributed payment is one nobody can question later.
 */
async function requireSubscriptionGrant(permission: PlatformPermission): Promise<string | null> {
  const caller = await getConsoleCaller()
  if (!caller || !hasPlatformPermission(caller.appUser, permission)) return null
  return caller.user.id
}

export interface MarkPaidActionInput {
  tenantId: string
  amountPhp?: number
  periodMonths?: number
  method?: string
  reference?: string
  note?: string
  /** A receipt photo uploaded with `createReceiptUploadAction` for this tenant. */
  receiptPath?: string | null
}

/** Records a payment and extends the tenant's access. */
export async function markTenantPaidAction(input: MarkPaidActionInput) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  try {
    const admin = createAdminClient()
    const receiptPath = input.receiptPath ?? null
    if (receiptPath !== null) {
      if (!isReceiptPathFor(input.tenantId, receiptPath)) {
        return { success: false as const, error: 'That receipt photo does not belong to this client.' }
      }
      if (!(await receiptExists(admin, receiptPath))) {
        return { success: false as const, error: 'The receipt photo did not finish uploading. Try attaching it again.' }
      }
    }

    const store = createSupabaseSubscriptionStore(admin)
    const before = await subscriptionSnapshot(store, input.tenantId)
    const result = await markPaid(
      store,
      {
        tenantId: input.tenantId,
        amountPhp: input.amountPhp,
        periodMonths: input.periodMonths,
        method: input.method,
        reference: input.reference,
        note: input.note,
        receiptPath,
        recordedBy: superadminId,
      },
      new Date().toISOString()
    )

    await recordPlatformAudit(auditClient(admin), {
      actorId: superadminId,
      tenantId: input.tenantId,
      action: 'subscription.mark_paid',
      before,
      after: {
        amount_php: input.amountPhp ?? null,
        period_start: result.periodStart,
        period_end: result.periodEnd,
        has_receipt: receiptPath !== null,
      },
    })

    revalidatePath('/superadmin/subscriptions')
    revalidatePath(`/superadmin/tenants/${input.tenantId}`)
    revalidatePath('/[tenant]/admin', 'layout')
    return { success: true as const, data: result }
  } catch (error) {
    return fail(error, 'Failed to record the payment')
  }
}

/**
 * Cuts a tenant off, or lets them back in.
 *
 * Takes a boolean rather than a status string so the client can never name a
 * status of its own — `cancelled`, or a typo the CHECK constraint rejects at
 * the very moment the owner is trying to stop a store trading.
 *
 * Revalidates the tenant's own admin path as well as this screen: the gate is
 * read on that layout, and leaving it cached would keep a just-paused merchant
 * working until their page happened to expire.
 */
export async function setTenantPausedAction(tenantId: string, isPaused: boolean) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  try {
    const admin = createAdminClient()
    const store = createSupabaseSubscriptionStore(admin)
    const before = await subscriptionSnapshot(store, tenantId)

    if (isPaused) {
      await pauseSubscription(store, { tenantId })
    } else {
      await resumeSubscription(store, { tenantId })
    }

    await recordPlatformAudit(auditClient(admin), {
      actorId: superadminId,
      tenantId,
      action: isPaused ? 'subscription.pause' : 'subscription.resume',
      before,
      after: await subscriptionSnapshot(store, tenantId),
    })

    revalidatePath('/superadmin/subscriptions')
    revalidatePath(`/superadmin/tenants/${tenantId}`)
    revalidatePath('/[tenant]/admin', 'layout')
    return { success: true as const }
  } catch (error) {
    return fail(error, isPaused ? 'Failed to pause the tenant' : 'Failed to resume the tenant')
  }
}

/**
 * Sets the date a tenant's month turns over.
 *
 * Grants no access and takes none away — `setBillingAnchor` writes one column.
 * It still needs the superadmin check: the anchor decides which month the next
 * payment buys, so a merchant who could set their own would be choosing what
 * they are billed for.
 *
 * Does NOT revalidate the tenant's admin layout, unlike pausing: nothing about
 * the gate depends on this, and the collections screen is the only surface that
 * reads it.
 */
export async function setTenantBillingAnchorAction(
  tenantId: string,
  anchorDate: string | null
) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  try {
    const admin = createAdminClient()
    const store = createSupabaseSubscriptionStore(admin)
    const before = await subscriptionSnapshot(store, tenantId)
    await setBillingAnchor(store, { tenantId, anchorDate })
    await recordPlatformAudit(auditClient(admin), {
      actorId: superadminId,
      tenantId,
      action: 'subscription.billing_anchor',
      before: before ? { billing_anchor_date: before.billing_anchor_date ?? null } : null,
      after: { billing_anchor_date: anchorDate },
    })

    revalidatePath('/superadmin/subscriptions')
    revalidatePath(`/superadmin/tenants/${tenantId}`)
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to set the billing start date')
  }
}

/**
 * Sets a tenant's custom monthly subscription amount (PHP).
 *
 * Grants no access and takes none away — only updates `monthly_price_php`.
 */
export async function setTenantMonthlyPriceAction(
  tenantId: string,
  monthlyPricePhp: number
) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  try {
    const admin = createAdminClient()
    const store = createSupabaseSubscriptionStore(admin)
    const before = await subscriptionSnapshot(store, tenantId)
    await setMonthlyPrice(store, { tenantId, monthlyPricePhp })
    await recordPlatformAudit(auditClient(admin), {
      actorId: superadminId,
      tenantId,
      action: 'subscription.price',
      before: before ? { monthly_price_php: before.monthly_price_php ?? null } : null,
      after: { monthly_price_php: monthlyPricePhp },
    })

    revalidatePath('/superadmin/subscriptions')
    revalidatePath(`/superadmin/tenants/${tenantId}`)
    revalidatePath('/[tenant]/subscription', 'page')
    revalidatePath('/[tenant]/admin', 'layout')
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to update the monthly subscription price')
  }
}

/**
 * Sets a tenant's branch and seat allowances.
 *
 * Lowering an allowance below what the tenant already holds is ALLOWED and
 * takes nothing away — the caps bite on create only. Refusing the edit would
 * mean a client downgrading their plan could never be moved onto it.
 */
export async function updateTenantLimitsAction(
  tenantId: string,
  limits: { maxOutlets?: number; maxStaffPerBranch?: number }
) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  try {
    const patch: Pick<Database['public']['Tables']['tenants']['Update'], 'max_outlets' | 'max_staff_per_branch'> = {}
    if (limits.maxOutlets !== undefined) {
      patch.max_outlets = sanitizeOutletAllowance(limits.maxOutlets)
    }
    if (limits.maxStaffPerBranch !== undefined) {
      patch.max_staff_per_branch = sanitizeStaffAllowance(limits.maxStaffPerBranch)
    }

    if (Object.keys(patch).length === 0) {
      return { success: true as const }
    }

    const admin = createAdminClient()
    const { data: beforeRow } = await admin
      .from('tenants')
      .select('max_outlets, max_staff_per_branch')
      .eq('id', tenantId)
      .maybeSingle()
    const { error } = await admin.from('tenants').update(patch).eq('id', tenantId)
    if (error) throw new Error(error.message)
    await recordPlatformAudit(auditClient(admin), {
      actorId: superadminId,
      tenantId,
      action: 'tenant.limits',
      before: (beforeRow as Record<string, unknown> | null) ?? null,
      after: patch,
    })

    revalidatePath('/superadmin/subscriptions')
    revalidatePath(`/superadmin/tenants/${tenantId}`)
    return { success: true as const }
  } catch (error) {
    return fail(error, 'Failed to update the allowances')
  }
}

// ============================================
// Reads and receipts used by the mobile console (and available to the web)
// ============================================

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A one-use signed upload URL for a receipt photo. The phone PUTs the image
 * straight to storage; `markTenantPaidAction` then names the returned path.
 */
export async function createReceiptUploadAction(tenantId: string, contentType: string) {
  const superadminId = await requireSubscriptionGrant('subscriptions.edit')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }
  if (!UUID_RE.test(tenantId)) return { success: false as const, error: 'Unknown client.' }
  if (!isReceiptContentType(contentType)) {
    return { success: false as const, error: 'Attach a JPG, PNG or WebP photo.' }
  }

  try {
    const path = buildReceiptPath(tenantId, contentType)
    const { data, error } = await createAdminClient()
      .storage.from(SUBSCRIPTION_RECEIPT_BUCKET)
      .createSignedUploadUrl(path)
    if (error || !data) throw new Error(error?.message ?? 'No upload URL')
    return { success: true as const, data: { path, signedUrl: data.signedUrl, token: data.token } }
  } catch (error) {
    return fail(error, 'Could not prepare the receipt upload')
  }
}

export interface TenantPaymentEntry {
  id: string
  amountPhp: number
  periodStart: string
  periodEnd: string
  paidAt: string
  method: string | null
  reference: string | null
  note: string | null
  hasReceipt: boolean
  recordedBy: string | null
}

/** One client's payments, newest first (at most 100). */
export async function listTenantPaymentsAction(tenantId: string) {
  const superadminId = await requireSubscriptionGrant('subscriptions.view')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }
  if (!UUID_RE.test(tenantId)) return { success: false as const, error: 'Unknown client.' }

  try {
    const { data, error } = await createAdminClient()
      .from('subscription_payments')
      .select('id, amount_php, period_start, period_end, paid_at, method, reference, note, receipt_path, recorded_by')
      .eq('tenant_id', tenantId)
      .order('paid_at', { ascending: false })
      .limit(100)
    if (error) throw new Error(error.message)
    const payments: TenantPaymentEntry[] = (data ?? []).map((row) => ({
      id: row.id,
      amountPhp: Number(row.amount_php),
      periodStart: row.period_start,
      periodEnd: row.period_end,
      paidAt: row.paid_at,
      method: row.method,
      reference: row.reference,
      note: row.note,
      hasReceipt: row.receipt_path !== null,
      recordedBy: row.recorded_by,
    }))
    return { success: true as const, data: payments }
  } catch (error) {
    return fail(error, 'Could not load the payments')
  }
}

/** A five-minute link to one payment's receipt photo. */
export async function getPaymentReceiptLinkAction(paymentId: string) {
  const superadminId = await requireSubscriptionGrant('subscriptions.view')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }
  if (!UUID_RE.test(paymentId)) return { success: false as const, error: 'Unknown payment.' }

  try {
    const admin = createAdminClient()
    const { data, error } = await admin
      .from('subscription_payments')
      .select('tenant_id, receipt_path')
      .eq('id', paymentId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data?.receipt_path || !isReceiptPathFor(data.tenant_id, data.receipt_path)) {
      return { success: false as const, error: 'This payment has no receipt photo.' }
    }
    const signed = await admin.storage
      .from(SUBSCRIPTION_RECEIPT_BUCKET)
      .createSignedUrl(data.receipt_path, RECEIPT_LINK_TTL_SECONDS)
    if (signed.error || !signed.data) throw new Error(signed.error?.message ?? 'No link')
    return { success: true as const, data: { url: signed.data.signedUrl, expiresInSeconds: RECEIPT_LINK_TTL_SECONDS } }
  } catch (error) {
    return fail(error, 'Could not open the receipt')
  }
}

export interface AuditEntryView {
  id: string
  action: string
  actorId: string | null
  before: unknown
  after: unknown
  source: string | null
  createdAt: string
}

/** The last 50 billing/standing changes to one client. */
export async function listTenantAuditAction(tenantId: string) {
  const superadminId = await requireSubscriptionGrant('subscriptions.view')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }
  if (!UUID_RE.test(tenantId)) return { success: false as const, error: 'Unknown client.' }

  try {
    const { data, error } = await createAdminClient()
      .from('platform_audit_log')
      .select('id, action, actor_id, before, after, source, created_at')
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw new Error(error.message)
    const entries: AuditEntryView[] = (data ?? []).map((row) => ({
      id: row.id,
      action: row.action,
      actorId: row.actor_id,
      before: row.before,
      after: row.after,
      source: row.source,
      createdAt: row.created_at,
    }))
    return { success: true as const, data: entries }
  } catch (error) {
    return fail(error, 'Could not load the change history')
  }
}

/**
 * The collections roster for the mobile console, filtered to a time frame.
 * Same loader and same filter as the web Subscriptions screen.
 */
export async function getCollectionsAction(filterInput: unknown) {
  const superadminId = await requireSubscriptionGrant('subscriptions.view')
  if (!superadminId) return { success: false as const, error: NOT_ALLOWED }

  const raw = (filterInput && typeof filterInput === 'object' ? filterInput : {}) as Record<string, unknown>
  const filter = parseCollectionsFilter({
    due: raw.preset ?? raw.due,
    from: raw.from,
    to: raw.to,
    overdue: raw.minDaysOverdue ?? raw.overdue,
  })

  try {
    const nowIso = new Date().toISOString()
    const todayKey = toBusinessDayKey(nowIso)
    const overview = await loadSubscriptionsOverview(createAdminClient(), nowIso)
    let window
    let due
    try {
      window = resolveCollectionWindow(filter, todayKey)
      due = filterCollections(overview.rows, filter, todayKey)
    } catch (error) {
      return { success: false as const, error: error instanceof Error ? error.message : 'Check the dates.' }
    }
    return {
      success: true as const,
      data: {
        todayKey,
        window,
        filter,
        rows: due.map((row) => ({ ...row, dueDayKey: dueDayKeyOf(row) })),
        totalPhp: collectionsTotalPhp(due),
        summary: overview.summary,
        collected: overview.collected ?? null,
        ledgerReadable: overview.ledgerReadable,
      },
    }
  } catch (error) {
    return fail(error, 'Could not load collections')
  }
}
