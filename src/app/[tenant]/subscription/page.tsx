/**
 * The store's own subscription page (plan 2026-12-11-subscriptions-everyone-can-see.md):
 * its plan, what it owes, the next billing date, how to pay, the receipts it
 * sent and every payment on record.
 *
 * Lives OUTSIDE `/[tenant]/admin` on purpose: the admin layout redirects a
 * store on hold HERE, so a page inside it would redirect to itself.
 *
 * Reads with the caller's own session, so RLS confines a merchant to their own
 * bill. Only the payment methods (platform-wide, public on the funnel too) are
 * read with the service role.
 */

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCachedTenantBySlug, getCachedCurrentUserRole } from '@/lib/cache'
import { createClient } from '@/lib/supabase/server'
import { getActivePlatformPaymentMethods } from '@/lib/checkout-leads/platform-payment-methods-service'
import { billMessage, formatDayKey, formatPeso, resolveCurrentBill, type BillSubscription } from '@/lib/billing/current-bill'
import { toBusinessDayKey } from '@/lib/inventory/business-day'
import { METHOD_LABELS, mayPayForStore } from '@/lib/billing/receipt-submission'
import { ReceiptForm } from '@/components/admin/subscription/receipt-form'

const MESSENGER_URL = 'https://m.me/WebNegosyoOfficial'

const TONE: Record<string, string> = {
  calm: 'border-sky-200 bg-sky-50 text-sky-950',
  info: 'border-sky-200 bg-sky-50 text-sky-950',
  warn: 'border-amber-200 bg-amber-50 text-amber-950',
  urgent: 'border-red-200 bg-red-50 text-red-950',
}

interface SubmissionRow {
  id: string
  amount_php: number
  method: string
  reference: string
  paid_on: string
  status: string
  review_due_at: string
  reject_reason: string | null
  created_at: string
}

interface PaymentRow {
  amount_php: number
  period_start: string
  period_end: string
  paid_at: string
  method: string | null
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' })
}

export default async function SubscriptionPage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant: tenantSlug } = await params

  const appUser = await getCachedCurrentUserRole()
  if (!appUser) redirect(`/${tenantSlug}/login?redirect=/${tenantSlug}/subscription`)

  const tenant = await getCachedTenantBySlug(tenantSlug)
  if (!tenant) redirect(`/${tenantSlug}/login`)

  const isTeam = appUser.role === 'superadmin' || appUser.role === 'platform_staff'
  if (!isTeam && appUser.tenant_id !== tenant.id) redirect(`/${tenantSlug}/login`)

  const supabase = await createClient()
  const [subscriptionRead, submissionsRead, paymentsRead, methods] = await Promise.all([
    supabase
      .from('tenant_subscriptions')
      .select('status, paid_through, grace_days, plan_code, monthly_price_php, billing_months, cycle_price_php')
      .eq('tenant_id', tenant.id)
      .maybeSingle(),
    supabase
      .from('subscription_payment_submissions')
      .select('id, amount_php, method, reference, paid_on, status, review_due_at, reject_reason, created_at')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('subscription_payments')
      .select('amount_php, period_start, period_end, paid_at, method')
      .eq('tenant_id', tenant.id)
      .order('paid_at', { ascending: false })
      .limit(24),
    getActivePlatformPaymentMethods().catch(() => []),
  ])

  const subscription = (subscriptionRead.data ?? null) as BillSubscription | null
  const submissions = (submissionsRead.data ?? []) as SubmissionRow[]
  const payments = (paymentsRead.data ?? []) as PaymentRow[]
  const pending = submissions.filter((row) => row.status === 'pending')
  const today = toBusinessDayKey(new Date().toISOString())
  const bill = resolveCurrentBill(subscription, today, { receiptUnderReview: pending.length > 0 })
  const message = billMessage(bill)
  const canPay = mayPayForStore(
    { role: appUser.role, tenant_id: appUser.tenant_id, is_owner: appUser.is_owner ?? null, outlet_id: appUser.outlet_id ?? null },
    tenant.id
  )
  const suggestedAmount = bill.amountDuePhp || (bill.planCode ? bill.cyclePricePhp : 0) || null
  const isBilled = bill.state !== 'free' && bill.state !== 'cancelled'

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-neutral-400">Subscription</p>
          <h1 className="mt-1 text-2xl font-extrabold text-neutral-900">{tenant.name}</h1>
        </div>
        {bill.state !== 'on_hold' && bill.state !== 'paused' && (
          <Link href={`/${tenantSlug}/admin`} className="text-sm font-medium text-neutral-600 underline">
            Back to admin
          </Link>
        )}
      </div>

      {message && (
        <div className={`mt-6 rounded-2xl border p-4 ${TONE[message.tone]}`} data-testid="bill-message">
          <p className="font-semibold">{message.title}</p>
          <p className="mt-1 text-sm">{message.body}</p>
        </div>
      )}

      <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm" data-testid="bill-summary">
        {bill.state === 'not_set_up' ? (
          <p className="text-sm leading-6 text-neutral-600">
            We are setting up your billing details. Your plan, amount and next billing date will show here.
            Questions?{' '}
            <a className="font-semibold underline" href={MESSENGER_URL}>
              Message us on Messenger
            </a>
            .
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <dt className="text-neutral-500">Plan</dt>
              <dd className="font-semibold text-neutral-900">{bill.planLabel ?? <span className="font-normal text-neutral-500">Being confirmed by our team</span>}</dd>
            </div>
            {/* No price until the team confirms the plan (owner 2026-11-15: never show a price as owed). */}
            {bill.planCode && (
              <div>
                <dt className="text-neutral-500">{bill.billingMonths > 1 ? `Every ${bill.billingMonths} months` : 'Each month'}</dt>
                <dd className="font-semibold text-neutral-900">{bill.state === 'free' ? 'Free' : formatPeso(bill.cyclePricePhp)}</dd>
              </div>
            )}
            {bill.dueDayKey && isBilled && (
              <div>
                <dt className="text-neutral-500">Next billing date</dt>
                <dd className="font-semibold text-neutral-900">{formatDayKey(bill.dueDayKey)}</dd>
              </div>
            )}
            {bill.paidThroughDayKey && (
              <div>
                <dt className="text-neutral-500">Paid through</dt>
                <dd className="font-semibold text-neutral-900">{formatDayKey(bill.paidThroughDayKey)}</dd>
              </div>
            )}
            {bill.amountDuePhp > 0 && (
              <div className="col-span-2 rounded-xl bg-neutral-50 p-3">
                <dt className="text-neutral-500">To pay now</dt>
                <dd className="text-xl font-extrabold text-neutral-900">
                  {formatPeso(bill.amountDuePhp)}
                  {bill.billsOwed > 1 && <span className="ml-2 text-sm font-medium text-neutral-500">{bill.billsOwed} bills</span>}
                </dd>
                {bill.nextPeriod && (
                  <p className="mt-1 text-xs text-neutral-500">
                    Pays for {formatDayKey(bill.nextPeriod.startDayKey)} to {formatDayKey(bill.nextPeriod.endDayKey)}
                    {bill.billsOwed > 1 ? ' and the bills after it' : ''}.
                  </p>
                )}
              </div>
            )}
          </dl>
        )}
        {(bill.state === 'on_hold' || bill.state === 'paused') && (
          <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            Your store is still open. Customers can see your menu and order as usual. Only the admin tools are paused.
          </p>
        )}
      </section>

      {isBilled && (
        <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm" data-testid="how-to-pay">
          <h2 className="text-lg font-bold text-neutral-900">How to pay</h2>
          <p className="mt-1 text-sm text-neutral-600">Send through GCash or bank, then send us the receipt below. We check it within 3 days.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {methods.map((method) => (
              <div key={method.id} className="rounded-xl border border-neutral-200 p-4">
                <p className="font-semibold text-neutral-900">{method.name}</p>
                {method.details && <p className="mt-1 whitespace-pre-line text-sm text-neutral-600">{method.details}</p>}
                {method.qr_code_url && (
                  // eslint-disable-next-line @next/next/no-img-element -- the platform's own QR on our media host
                  <img src={method.qr_code_url} alt={`${method.name} QR code`} className="mt-3 w-full max-w-[220px] rounded-lg border border-neutral-100" />
                )}
              </div>
            ))}
          </div>
          <a
            href={MESSENGER_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex w-full items-center justify-center rounded-xl border border-neutral-300 px-4 py-3 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 sm:w-auto"
          >
            Prefer to talk? Message us on Messenger
          </a>
        </section>
      )}

      {canPay && isBilled && (
        <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm" data-testid="send-receipt">
          <h2 className="text-lg font-bold text-neutral-900">Send your receipt</h2>
          <ReceiptForm tenantId={tenant.id} suggestedAmount={suggestedAmount} today={today} />
        </section>
      )}

      {submissions.length > 0 && (
        <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm" data-testid="receipts-sent">
          <h2 className="text-lg font-bold text-neutral-900">Receipts you sent</h2>
          <ul className="mt-3 divide-y divide-neutral-100 text-sm">
            {submissions.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="text-neutral-800">
                  {formatPeso(Number(row.amount_php))} · {METHOD_LABELS[row.method] ?? row.method} · ref {row.reference}
                </span>
                {row.status === 'pending' && <span className="text-sky-700">Checking · by {shortDate(row.review_due_at)}</span>}
                {row.status === 'approved' && <span className="text-emerald-700">Approved</span>}
                {row.status === 'rejected' && (
                  <span className="text-red-700">Not accepted{row.reject_reason ? `: ${row.reject_reason}` : ''}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm" data-testid="payment-history">
        <h2 className="text-lg font-bold text-neutral-900">Payments</h2>
        {payments.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">No payments recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-100 text-sm">
            {payments.map((row) => (
              <li key={`${row.paid_at}-${row.period_start}`} className="flex flex-wrap justify-between gap-2 py-3">
                <span className="font-medium text-neutral-900">{formatPeso(Number(row.amount_php))}</span>
                <span className="text-neutral-600">
                  {formatDayKey(row.period_start)} – {formatDayKey(row.period_end)}
                </span>
                <span className="text-neutral-500">paid {shortDate(row.paid_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
