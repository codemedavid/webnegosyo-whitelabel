import Link from 'next/link'
import { CalendarClock } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { billMessage, resolveCurrentBill, type BillSubscription } from '@/lib/billing/current-bill'
import { toBusinessDayKey } from '@/lib/inventory/business-day'

const TONE: Record<string, string> = {
  calm: 'border-sky-300 bg-sky-50 text-sky-950',
  info: 'border-sky-300 bg-sky-50 text-sky-950',
  warn: 'border-amber-300 bg-amber-50 text-amber-950',
  urgent: 'border-red-300 bg-red-50 text-red-950',
}

/**
 * Across the admin for the owner and store-wide admins: due in 7 days or
 * fewer, due today, late, or a receipt under review. Says nothing when paid
 * ahead or when the team has not confirmed the store's plan yet.
 *
 * Its OWN read (not the gate's request-cached row), and it fails silent: a
 * banner must never be the reason an admin page errors.
 */
export async function SubscriptionBanner({ tenantSlug, tenantId }: { tenantSlug: string; tenantId: string }) {
  try {
    const supabase = await createClient()
    const [subscriptionRead, pendingRead] = await Promise.all([
      supabase
        .from('tenant_subscriptions')
        .select('status, paid_through, grace_days, plan_code, monthly_price_php, billing_months, cycle_price_php')
        .eq('tenant_id', tenantId)
        .maybeSingle(),
      supabase
        .from('subscription_payment_submissions')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('status', 'pending'),
    ])
    if (subscriptionRead.error || !subscriptionRead.data) return null

    const bill = resolveCurrentBill(subscriptionRead.data as BillSubscription, toBusinessDayKey(new Date().toISOString()), {
      receiptUnderReview: (pendingRead.count ?? 0) > 0,
    })
    const message = billMessage(bill)
    if (!message) return null

    return (
      <div
        className={`mb-4 flex flex-col gap-2 rounded-xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between ${TONE[message.tone]}`}
        data-testid="subscription-banner"
      >
        <span className="flex items-start gap-2">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">{message.title}.</span> {message.body}
          </span>
        </span>
        <Link href={`/${tenantSlug}/subscription`} className="shrink-0 font-semibold underline underline-offset-2">
          {message.tone === 'info' ? 'See subscription' : 'Pay or send receipt'}
        </Link>
      </div>
    )
  } catch {
    return null
  }
}
