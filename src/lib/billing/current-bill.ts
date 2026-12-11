/**
 * A store's current bill: what it owes, by when, and what to tell it.
 *
 * BYTE-IDENTICAL copy in `webnegosyo-app/lib/billing/current-bill.ts`
 * (`tests/unit/billing/current-bill-parity.test.ts`): the web page, the admin
 * banner, the merchant app and the reminder cron must never disagree about a
 * date or an amount. So this file imports nothing.
 *
 * Dates are `YYYY-MM-DD` Manila days. `todayKey` is passed in.
 *
 * The hold day is the web gate's (`resolveSubscriptionAccess`:
 * paid_through + grace + 1); a test pins the two together. This module never
 * decides access, it only explains it.
 */

export type BillState =
  /** No plan confirmed by the team yet: show nothing to chase. */
  | 'not_set_up'
  /** Not billed (free plan). */
  | 'free'
  | 'cancelled'
  /** Put on hold by hand. */
  | 'paused'
  | 'paid_ahead'
  /** 7 days or fewer to the due day. */
  | 'due_soon'
  | 'due_today'
  /** Past due, admin still open (grace). */
  | 'late'
  /** Past due and past grace: admin paused, store still selling. */
  | 'on_hold'

export type PlanCodeLike =
  | 'monthly_649'
  | 'monthly_999'
  | 'monthly_1499'
  | 'six_month_full'
  | 'six_month_installment'
  | 'custom'
  | 'free'

export const PLAN_LABELS: Readonly<Record<PlanCodeLike, string>> = {
  monthly_649: 'Monthly ₱649',
  monthly_999: 'Monthly ₱999',
  monthly_1499: 'Monthly ₱1,499',
  six_month_full: '6 months paid in full',
  six_month_installment: '6 months, ₱999 a month',
  custom: 'Custom plan',
  free: 'Free',
}

export interface BillSubscription {
  status?: string | null
  paid_through?: string | null
  grace_days?: number | null
  plan_code?: string | null
  monthly_price_php?: number | string | null
  billing_months?: number | null
  cycle_price_php?: number | string | null
}

export interface CurrentBill {
  state: BillState
  planCode: PlanCodeLike | null
  planLabel: string | null
  /** Amount of one bill, ₱ (whole pesos as stored). 0 when not billed. */
  cyclePricePhp: number
  /** Months one bill buys. */
  billingMonths: number
  /** First unpaid day = paid_through + 1, or null with no date. */
  dueDayKey: string | null
  /** Last paid day, echoed. */
  paidThroughDayKey: string | null
  /** Days until the due day (0 = today). Null once past due. */
  daysUntilDue: number | null
  /** Whole days past the due day (0 = due today or not due). */
  daysLate: number
  /** Day the admin pauses (paid_through + grace + 1), or null. */
  holdDayKey: string | null
  /** Bills that have come due and are unpaid (0 when not late). */
  billsOwed: number
  /** billsOwed x cyclePricePhp, or one bill when due soon / today. */
  amountDuePhp: number
  /** The period the next payment buys: [start, end]. Null with no date. */
  nextPeriod: { startDayKey: string; endDayKey: string } | null
  /** A receipt is waiting for review: soften every message, send no reminder. */
  receiptUnderReview: boolean
}

export const DUE_SOON_DAYS = 7
const DEFAULT_GRACE = 3
const DAY_MS = 86_400_000
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_KEY.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function addDayKeys(dayKey: string, days: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export function daysFrom(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00.000Z`) - Date.parse(`${fromKey}T00:00:00.000Z`)) / DAY_MS)
}

/** Same day `months` later, clamped to the month's end (31 Jan + 1 = 28/29 Feb). */
export function addMonthKeys(dayKey: string, months: number): string {
  const [year, month, day] = dayKey.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  const targetYear = Math.floor(index / 12)
  const targetMonth = index % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

function toNumber(value: number | string | null | undefined): number {
  const parsed = typeof value === 'string' ? Number(value) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

function planCodeOf(value: string | null | undefined): PlanCodeLike | null {
  return value && Object.prototype.hasOwnProperty.call(PLAN_LABELS, value) ? (value as PlanCodeLike) : null
}

function graceOf(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return DEFAULT_GRACE
  return Math.max(0, Math.floor(value))
}

function monthsOf(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 1
  return Math.min(12, Math.max(1, Math.floor(value)))
}

/** Price of one bill: the stored cycle price, else monthly price x months. */
export function cyclePriceOf(subscription: BillSubscription): number {
  const months = monthsOf(subscription.billing_months)
  if (subscription.cycle_price_php !== null && subscription.cycle_price_php !== undefined && subscription.cycle_price_php !== '') {
    return toNumber(subscription.cycle_price_php)
  }
  return toNumber(subscription.monthly_price_php) * months
}

/** How many bills have started on or before today, counting from the first unpaid day. */
function countBillsStarted(dueDayKey: string, months: number, todayKey: string): number {
  if (todayKey < dueDayKey) return 0
  let count = 0
  let start = dueDayKey
  // Bounded: 120 bills is ten years of monthly billing.
  while (start <= todayKey && count < 120) {
    count += 1
    start = addMonthKeys(dueDayKey, months * count)
  }
  return count
}

export function resolveCurrentBill(
  subscription: BillSubscription | null | undefined,
  todayKey: string,
  options: { receiptUnderReview?: boolean } = {}
): CurrentBill {
  const receiptUnderReview = options.receiptUnderReview === true
  const planCode = planCodeOf(subscription?.plan_code)
  const billingMonths = monthsOf(subscription?.billing_months)
  const cyclePricePhp = subscription ? cyclePriceOf(subscription) : 0
  const paidThroughDayKey = isDayKey(subscription?.paid_through) ? (subscription?.paid_through as string) : null
  const dueDayKey = paidThroughDayKey ? addDayKeys(paidThroughDayKey, 1) : null
  const holdDayKey = paidThroughDayKey ? addDayKeys(paidThroughDayKey, graceOf(subscription?.grace_days) + 1) : null
  const nextPeriod = dueDayKey
    ? { startDayKey: dueDayKey, endDayKey: addDayKeys(addMonthKeys(dueDayKey, billingMonths), -1) }
    : null

  const base: CurrentBill = {
    state: 'not_set_up',
    planCode,
    planLabel: planCode ? PLAN_LABELS[planCode] : null,
    cyclePricePhp,
    billingMonths,
    dueDayKey,
    paidThroughDayKey,
    daysUntilDue: null,
    daysLate: 0,
    holdDayKey,
    billsOwed: 0,
    amountDuePhp: 0,
    nextPeriod,
    receiptUnderReview,
  }

  const status = (subscription?.status ?? '').toLowerCase()
  if (!subscription) return base
  if (status === 'cancelled') return { ...base, state: 'cancelled' }
  if (status === 'paused') return { ...base, state: 'paused' }
  if (planCode === 'free') return { ...base, state: 'free', cyclePricePhp: 0 }
  if (!dueDayKey || !holdDayKey) return base
  // An unconfirmed plan is never chased (no due-soon, late or reminders), but
  // once the gate has put the store on hold the page must say so: the owner
  // was just redirected here, "we are setting up" would be untrue.
  if (!planCode) {
    if (todayKey < holdDayKey) return base
    const billsOwed = countBillsStarted(dueDayKey, billingMonths, todayKey)
    // No amount: the price on file is not confirmed (owner 2026-11-15: never show a price as owed).
    return { ...base, state: 'on_hold', daysLate: daysFrom(dueDayKey, todayKey), billsOwed, amountDuePhp: 0 }
  }

  if (todayKey < dueDayKey) {
    const daysUntilDue = daysFrom(todayKey, dueDayKey)
    return {
      ...base,
      state: daysUntilDue <= DUE_SOON_DAYS ? 'due_soon' : 'paid_ahead',
      daysUntilDue,
      amountDuePhp: daysUntilDue <= DUE_SOON_DAYS ? cyclePricePhp : 0,
    }
  }

  const daysLate = daysFrom(dueDayKey, todayKey)
  const billsOwed = countBillsStarted(dueDayKey, billingMonths, todayKey)
  const amountDuePhp = billsOwed * cyclePricePhp
  if (daysLate === 0) return { ...base, state: 'due_today', daysUntilDue: 0, billsOwed, amountDuePhp }
  return { ...base, state: todayKey >= holdDayKey ? 'on_hold' : 'late', daysLate, billsOwed, amountDuePhp }
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------

export type ReminderStep = 'd-7' | 'd-3' | 'd0' | 'late3' | 'late7'

/**
 * The reminder due today for this bill, or null.
 *
 * One step per store per day at most. Nothing for a store whose plan is not
 * confirmed, a free / cancelled / paused store, or one with a receipt under
 * review (they told us they paid: we check, we don't nag).
 */
export function reminderStepFor(bill: CurrentBill): ReminderStep | null {
  if (bill.receiptUnderReview || !bill.planCode) return null
  if (bill.state === 'due_soon') {
    if (bill.daysUntilDue === 7) return 'd-7'
    if (bill.daysUntilDue === 3) return 'd-3'
    return null
  }
  if (bill.state === 'due_today') return 'd0'
  if (bill.state === 'late' || bill.state === 'on_hold') {
    if (bill.daysLate === 3) return 'late3'
    if (bill.daysLate === 7) return 'late7'
  }
  return null
}

/** `₱1,499` (whole pesos) or `₱649.50`. */
export function formatPeso(amount: number): string {
  const whole = Math.round(amount * 100) % 100 === 0
  return `₱${amount.toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`
}

/** `Dec 18, 2026` — formatted in UTC so a calendar date never drifts a day. */
export function formatDayKey(dayKey: string): string {
  return new Date(`${dayKey}T00:00:00.000Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export interface BillMessage {
  tone: 'calm' | 'warn' | 'urgent' | 'info'
  title: string
  body: string
}

/** The one sentence every surface shows for a bill. Null = nothing to say. */
export function billMessage(bill: CurrentBill): BillMessage | null {
  const amount = formatPeso(bill.amountDuePhp)
  if (bill.receiptUnderReview && (bill.state === 'due_soon' || bill.state === 'due_today' || bill.state === 'late' || bill.state === 'on_hold')) {
    return { tone: 'info', title: 'We got your receipt', body: 'We are checking your payment. This takes up to 3 days.' }
  }
  switch (bill.state) {
    case 'due_soon':
      return {
        tone: 'calm',
        title: bill.daysUntilDue === 1 ? 'Your subscription is due tomorrow' : `Your subscription is due in ${bill.daysUntilDue} days`,
        body: `${amount} is due on ${formatDayKey(bill.dueDayKey as string)}.`,
      }
    case 'due_today':
      return { tone: 'warn', title: 'Your subscription is due today', body: `Please pay ${amount} today to keep everything running.` }
    case 'late':
      return {
        tone: 'urgent',
        title: `Your payment is ${bill.daysLate} ${bill.daysLate === 1 ? 'day' : 'days'} late`,
        body: `Please pay ${amount}. Admin tools pause on ${formatDayKey(bill.holdDayKey as string)}; your store keeps taking orders.`,
      }
    case 'on_hold':
      return {
        tone: 'urgent',
        title: 'Your admin tools are paused',
        body: bill.amountDuePhp > 0
          ? `Pay ${amount} to turn them back on. Your store is still open and taking orders.`
          : 'Message us or send your receipt to turn them back on. Your store is still open and taking orders.',
      }
    case 'paused':
      return { tone: 'urgent', title: 'Your account is on hold', body: 'Message us and we will sort it out with you. Your store is still taking orders.' }
    default:
      return null
  }
}
