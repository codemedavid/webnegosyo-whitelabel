import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import type { SubscriptionAccess } from '@/lib/billing/subscription-status'
import { DUE_SOON_WINDOW_DAYS } from '@/lib/billing/subscription-roster'

interface SubscriptionExpiryBannerProps {
  tenantSlug: string
  access: SubscriptionAccess
  monthlyPricePhp: number
}

function formatDay(dayKey: string | null): string {
  if (!dayKey) return ''
  return new Date(`${dayKey}T00:00:00.000Z`).toLocaleDateString('en-PH', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function SubscriptionExpiryBanner({
  tenantSlug,
  access,
  monthlyPricePhp,
}: SubscriptionExpiryBannerProps) {
  const isGrace = access.state === 'grace'
  const isDueSoon =
    access.state === 'active' &&
    access.daysUntilDue !== null &&
    access.daysUntilDue <= DUE_SOON_WINDOW_DAYS

  if (!isGrace && !isDueSoon) return null

  const formattedPrice = `₱${monthlyPricePhp.toLocaleString('en-PH')}`
  const paidThroughLabel = formatDay(access.paidThroughDayKey)

  const message = isGrace
    ? `Your monthly subscription (${formattedPrice}) is ${access.daysOverdue} ${
        access.daysOverdue === 1 ? 'day' : 'days'
      } overdue. Pay now to avoid losing access to Admin & POS${
        access.blockedFromDayKey ? ` on ${formatDay(access.blockedFromDayKey)}` : ''
      }.`
    : access.daysUntilDue === 0
      ? `Your monthly subscription (${formattedPrice}) ends today${
          paidThroughLabel ? ` (${paidThroughLabel})` : ''
        }. Renew now to keep Admin & POS active.`
      : `Your monthly subscription (${formattedPrice}) ends in ${access.daysUntilDue} ${
          access.daysUntilDue === 1 ? 'day' : 'days'
        }${paidThroughLabel ? ` (${paidThroughLabel})` : ''}.`

  return (
    <div
      role="status"
      className={`border-b px-4 py-2.5 text-sm ${
        isGrace
          ? 'border-red-200 bg-red-50 text-red-900'
          : 'border-amber-200 bg-amber-50 text-amber-900'
      }`}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="font-medium">{message}</span>
        </div>
        <Link
          href={`/${tenantSlug}/subscription`}
          className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
            isGrace
              ? 'bg-red-600 text-white hover:bg-red-700'
              : 'bg-amber-900 text-white hover:bg-amber-800'
          }`}
        >
          View subscription
        </Link>
      </div>
    </div>
  )
}
