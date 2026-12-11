/**
 * "Who to ask": the team's shared collections worklist (plan
 * 2026-12-11-subscriptions-everyone-can-see.md).
 *
 * Pure. One row per store, in one group, sorted so the most useful ask is on
 * top. Every amount comes from `resolveCurrentBill`, so the team quotes the
 * same number the store sees on its own page.
 *
 * Groups, in screen order:
 *  - review         a receipt is waiting (oldest deadline first): check it before anyone asks
 *  - missed_promise they promised a date that has passed and still owe
 *  - ask_now        due today / late / on hold, or a follow-up date has come
 *  - promised       they promised a date that has not come yet
 *  - due_soon       due within 7 days: a heads-up, nobody needs to ask yet
 *  - set_plan       no plan confirmed yet but trading, or signed up on the funnel
 *  - dormant        owes or unconfirmed, and no order in 30 days
 * Stores that are paid ahead, free or cancelled are not listed (`settled`).
 */

import { resolveCurrentBill, type BillSubscription, type CurrentBill } from '@/lib/billing/current-bill'
import type { PlanTerms } from '@/lib/billing/plans'

export type WorklistGroup =
  | 'review'
  | 'missed_promise'
  | 'ask_now'
  | 'promised'
  | 'due_soon'
  | 'set_plan'
  | 'dormant'
  | 'settled'

export const WORKLIST_GROUP_ORDER: readonly Exclude<WorklistGroup, 'settled'>[] = [
  'review',
  'missed_promise',
  'ask_now',
  'promised',
  'due_soon',
  'set_plan',
  'dormant',
]

export const WORKLIST_GROUP_LABELS: Readonly<Record<WorklistGroup, string>> = {
  review: 'Receipts to check',
  missed_promise: 'Missed their promise',
  ask_now: 'Ask now',
  promised: 'Promised to pay',
  due_soon: 'Due this week',
  set_plan: 'Set their plan',
  dormant: 'Not trading',
  settled: 'Paid up',
}

export interface WorklistContact {
  /** ISO. */
  createdAt: string
  staffUserId: string | null
  staffName: string | null
  channel: string
  note: string | null
  promisedOn: string | null
  nextFollowUp: string | null
}

export interface WorklistSubmission {
  id: string
  amountPhp: number
  method: string
  reference: string
  paidOn: string
  /** ISO. */
  createdAt: string
  /** ISO. */
  reviewDueAt: string
  hasReceipt: boolean
}

export interface WorklistInput {
  tenantId: string
  name: string
  slug: string
  subscription: (BillSubscription & { collector_user_id?: string | null }) | null
  /** Non-cancelled orders in the last 30 days; null = unknown (unreadable backend). */
  orders30d: number | null
  lastOrderAt: string | null
  paymentCount: number
  lastPaidAt: string | null
  /** Latest first. */
  contacts: readonly WorklistContact[]
  pendingSubmissions: readonly WorklistSubmission[]
  /** What the funnel says they bought, if they came through it. */
  signupPlan: PlanTerms | null
  contactPhone: string | null
  contactEmail: string | null
  collectorName: string | null
}

export interface WorklistRow {
  tenantId: string
  name: string
  slug: string
  group: WorklistGroup
  bill: CurrentBill
  orders30d: number | null
  lastOrderAt: string | null
  isTrading: boolean
  paymentCount: number
  lastPaidAt: string | null
  lastContact: WorklistContact | null
  /** Someone already asked today: say so before a second person asks. */
  askedToday: boolean
  /** The promise currently standing (today or later), or the one that was missed. */
  promisedOn: string | null
  followUpDue: boolean
  pendingSubmissions: readonly WorklistSubmission[]
  /** Earliest review deadline among pending receipts (ISO), or null. */
  reviewDueAt: string | null
  reviewOverdue: boolean
  signupPlan: PlanTerms | null
  hasSubscriptionRow: boolean
  collectorUserId: string | null
  collectorName: string | null
  contactPhone: string | null
  contactEmail: string | null
}

const OWING = new Set(['due_today', 'late', 'on_hold'])

/** Manila day of an ISO instant. */
export function manilaDayOf(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 10)
}

export function buildWorklistRow(input: WorklistInput, nowIso: string): WorklistRow {
  const today = manilaDayOf(nowIso)
  const pending = [...input.pendingSubmissions].sort((a, b) => a.reviewDueAt.localeCompare(b.reviewDueAt))
  const bill = resolveCurrentBill(input.subscription, today, { receiptUnderReview: pending.length > 0 })
  const lastContact = input.contacts[0] ?? null
  const askedToday = lastContact ? manilaDayOf(lastContact.createdAt) === today : false
  const promise = input.contacts.find((contact) => contact.promisedOn)?.promisedOn ?? null
  const isOwing = OWING.has(bill.state)
  const followUpDue = Boolean(lastContact?.nextFollowUp && lastContact.nextFollowUp <= today)
  const isTrading = (input.orders30d ?? 0) > 0
  const isDormant = input.orders30d === 0
  const reviewDueAt = pending[0]?.reviewDueAt ?? null

  let group: WorklistGroup
  if (pending.length > 0) group = 'review'
  // An unconfirmed plan is never chased, even once the gate holds the store:
  // the price on file may be stale, so the team confirms the plan first.
  else if (bill.state === 'not_set_up' || (bill.planCode === null && bill.state === 'on_hold')) {
    group = isTrading || input.signupPlan ? 'set_plan' : 'dormant'
  }
  else if (isOwing && promise && promise < today) group = 'missed_promise'
  else if (isOwing && promise && promise >= today && !followUpDue) group = 'promised'
  else if (isOwing) group = isDormant && !followUpDue ? 'dormant' : 'ask_now'
  else if (bill.state === 'due_soon') group = followUpDue ? 'ask_now' : 'due_soon'
  else if (bill.state === 'paused') group = isDormant ? 'dormant' : 'ask_now'
  else group = 'settled'

  return {
    tenantId: input.tenantId,
    name: input.name,
    slug: input.slug,
    group,
    bill,
    orders30d: input.orders30d,
    lastOrderAt: input.lastOrderAt,
    isTrading,
    paymentCount: input.paymentCount,
    lastPaidAt: input.lastPaidAt,
    lastContact,
    askedToday,
    promisedOn: promise,
    followUpDue,
    pendingSubmissions: pending,
    reviewDueAt,
    reviewOverdue: reviewDueAt !== null && reviewDueAt < nowIso,
    signupPlan: input.signupPlan,
    hasSubscriptionRow: input.subscription !== null,
    collectorUserId: input.subscription?.collector_user_id ?? null,
    collectorName: input.collectorName,
    contactPhone: input.contactPhone,
    contactEmail: input.contactEmail,
  }
}

function compareRows(a: WorklistRow, b: WorklistRow): number {
  if (a.group === 'review') return (a.reviewDueAt ?? '').localeCompare(b.reviewDueAt ?? '')
  if (a.group === 'due_soon') return (a.bill.daysUntilDue ?? 0) - (b.bill.daysUntilDue ?? 0)
  if (a.group === 'promised') return (a.promisedOn ?? '').localeCompare(b.promisedOn ?? '')
  // Trading stores first (they're using what they don't pay for), then the longest late.
  const trading = Number(b.isTrading) - Number(a.isTrading)
  if (trading !== 0) return trading
  const orders = (b.orders30d ?? 0) - (a.orders30d ?? 0)
  if (a.group === 'set_plan' && orders !== 0) return orders
  const late = b.bill.daysLate - a.bill.daysLate
  if (late !== 0) return late
  return a.name.localeCompare(b.name)
}

export interface Worklist {
  groups: { group: Exclude<WorklistGroup, 'settled'>; label: string; rows: WorklistRow[] }[]
  settledCount: number
  /** Σ amount due over review + missed + ask_now + promised. */
  owedPhp: number
  /** Stores in ask_now + missed_promise that nobody contacted in the last 7 days. */
  unaskedThisWeek: number
}

export function buildWorklist(
  inputs: readonly WorklistInput[],
  nowIso: string,
  filter: { collectorUserId?: string | null } = {}
): Worklist {
  const today = manilaDayOf(nowIso)
  const weekAgo = new Date(Date.parse(`${today}T00:00:00.000Z`) - 7 * 86_400_000).toISOString().slice(0, 10)
  const rows = inputs
    .map((input) => buildWorklistRow(input, nowIso))
    .filter((row) => !filter.collectorUserId || row.collectorUserId === filter.collectorUserId)

  const groups = WORKLIST_GROUP_ORDER.map((group) => ({
    group,
    label: WORKLIST_GROUP_LABELS[group],
    rows: rows.filter((row) => row.group === group).sort(compareRows),
  }))

  const chased = new Set<WorklistGroup>(['review', 'missed_promise', 'ask_now', 'promised'])
  return {
    groups,
    settledCount: rows.filter((row) => row.group === 'settled').length,
    owedPhp: rows.filter((row) => chased.has(row.group)).reduce((sum, row) => sum + row.bill.amountDuePhp, 0),
    unaskedThisWeek: rows.filter(
      (row) =>
        (row.group === 'ask_now' || row.group === 'missed_promise') &&
        (!row.lastContact || manilaDayOf(row.lastContact.createdAt) < weekAgo)
    ).length,
  }
}
