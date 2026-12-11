/**
 * The I/O half of the reminder cron: reads the stores, claims notices, sends.
 * Service role only (called from the CRON_SECRET route).
 */

import type { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email/resend'
import { sendExpoPushMessages } from '@/lib/push/expo-delivery'
import { runReminders, type ReminderDeps, type ReminderRunResult, type ReminderStore } from '@/lib/billing/reminders'
import type { BillSubscription } from '@/lib/billing/current-bill'

type AdminClient = ReturnType<typeof createAdminClient>
const PAGE = 1000

async function readAll<T>(read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; from < 50_000; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) break
  }
  return rows
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

/** Stores with a CONFIRMED plan, with their owners' email and devices. */
export async function loadReminderStores(admin: AdminClient): Promise<ReminderStore[]> {
  const subscriptions = await readAll<BillSubscription & { tenant_id: string }>((a, b) =>
    admin
      .from('tenant_subscriptions')
      .select('tenant_id, status, paid_through, grace_days, plan_code, monthly_price_php, billing_months, cycle_price_php')
      .not('plan_code', 'is', null)
      .order('tenant_id')
      .range(a, b)
  )
  if (subscriptions.length === 0) return []
  const tenantIds = subscriptions.map((row) => row.tenant_id)

  const tenants: { id: string; name: string; slug: string }[] = []
  const owners: { user_id: string; tenant_id: string; email: string | null }[] = []
  const devices: { token: string; user_id: string; tenant_id: string }[] = []
  const pending = new Set<string>()

  for (const ids of chunks(tenantIds, 200)) {
    const [tenantRead, ownerRead, deviceRead, pendingRead] = await Promise.all([
      admin.from('tenants').select('id, name, slug').in('id', ids),
      admin.from('app_users').select('user_id, tenant_id, email').in('tenant_id', ids).eq('is_owner', true),
      admin.from('platform_device_tokens').select('token, user_id, tenant_id').in('tenant_id', ids),
      admin.from('subscription_payment_submissions').select('tenant_id').in('tenant_id', ids).eq('status', 'pending'),
    ])
    for (const read of [tenantRead, ownerRead, deviceRead, pendingRead]) if (read.error) throw new Error(read.error.message)
    tenants.push(...((tenantRead.data ?? []) as typeof tenants))
    owners.push(...((ownerRead.data ?? []) as typeof owners))
    devices.push(...((deviceRead.data ?? []) as typeof devices))
    for (const row of (pendingRead.data ?? []) as { tenant_id: string }[]) pending.add(row.tenant_id)
  }

  const tenantBy = new Map(tenants.map((tenant) => [tenant.id, tenant]))
  return subscriptions.flatMap((subscription) => {
    const tenant = tenantBy.get(subscription.tenant_id)
    if (!tenant) return []
    const storeOwners = owners.filter((owner) => owner.tenant_id === tenant.id)
    const ownerIds = new Set(storeOwners.map((owner) => owner.user_id))
    return [
      {
        tenantId: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        subscription,
        receiptUnderReview: pending.has(tenant.id),
        ownerEmail: storeOwners.find((owner) => owner.email)?.email ?? null,
        // Owners' devices only: staff phones never get the store's bill.
        ownerPushTokens: devices.filter((device) => device.tenant_id === tenant.id && ownerIds.has(device.user_id)).map((device) => device.token),
      },
    ]
  })
}

export function supabaseReminderDeps(admin: AdminClient): ReminderDeps {
  return {
    async claim(tenantId, dueDay, step, channel) {
      const { data, error } = await admin
        .from('subscription_notices')
        .upsert({ tenant_id: tenantId, due_day: dueDay, step, channel }, { onConflict: 'tenant_id,due_day,step,channel', ignoreDuplicates: true })
        .select('id')
      if (error) throw new Error(`claim: ${error.message}`)
      return (data ?? []).length === 1
    },
    async finish(tenantId, dueDay, step, channel, status, error) {
      await admin
        .from('subscription_notices')
        .update({ status, error: error?.slice(0, 300) ?? null, finished_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
        .eq('due_day', dueDay)
        .eq('step', step)
        .eq('channel', channel)
    },
    sendEmail: (message) => sendEmail(message),
    async sendPush(tokens, push) {
      const result = await sendExpoPushMessages(
        tokens.map((to) => ({ to, sound: 'default', priority: 'high', title: push.title, body: push.body, data: push.data }))
      )
      return { sent: result.accepted.length, failed: result.failures.length + result.failedChunks }
    },
  }
}

export async function runReminderTick(admin: AdminClient, todayKey: string, siteUrl: string): Promise<ReminderRunResult> {
  const stores = await loadReminderStores(admin)
  return runReminders(stores, todayKey, siteUrl, supabaseReminderDeps(admin))
}
