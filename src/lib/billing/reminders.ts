/**
 * Subscription reminders (plan 2026-12-11): who gets which reminder today, the
 * words, and one run over injected I/O so the whole decision is testable.
 *
 * Safety, in order:
 *  - only stores whose plan the team CONFIRMED (plan_code set) are considered;
 *  - one step per store per day (`reminderStepFor`), none while a receipt is
 *    being checked, none for free / paused / cancelled;
 *  - every (store, due day, step, channel) is CLAIMED in `subscription_notices`
 *    before anything is sent: the UNIQUE key makes a second run send nothing.
 */

import {
  billMessage,
  formatDayKey,
  formatPeso,
  reminderStepFor,
  resolveCurrentBill,
  type BillSubscription,
  type CurrentBill,
  type ReminderStep,
} from '@/lib/billing/current-bill'
import type { EmailMessage, EmailOutcome } from '@/lib/email/resend'

export const REMINDER_PUSH_TYPE = 'subscription'

export interface ReminderStore {
  tenantId: string
  name: string
  slug: string
  subscription: BillSubscription
  receiptUnderReview: boolean
  ownerEmail: string | null
  ownerPushTokens: string[]
}

export interface ReminderPlanItem {
  store: ReminderStore
  bill: CurrentBill
  step: ReminderStep
}

export function planReminders(stores: readonly ReminderStore[], todayKey: string): ReminderPlanItem[] {
  return stores.flatMap((store) => {
    if (!store.subscription.plan_code) return []
    const bill = resolveCurrentBill(store.subscription, todayKey, { receiptUnderReview: store.receiptUnderReview })
    const step = reminderStepFor(bill)
    return step ? [{ store, bill, step }] : []
  })
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string)
}

export function reminderEmail(item: ReminderPlanItem, siteUrl: string): Omit<EmailMessage, 'to'> {
  const message = billMessage(item.bill)
  const link = `${siteUrl.replace(/\/$/, '')}/${item.store.slug}/subscription`
  const title = message?.title ?? 'Your WebNegosyo subscription'
  const lines = [
    `Hi ${item.store.name},`,
    '',
    `${title}.`,
    message?.body ?? '',
    '',
    `Plan: ${item.bill.planLabel ?? '—'}`,
    `Amount: ${formatPeso(item.bill.amountDuePhp || item.bill.cyclePricePhp)}`,
    item.bill.dueDayKey ? `Billing date: ${formatDayKey(item.bill.dueDayKey)}` : '',
    '',
    `Pay by GCash or bank and send your receipt here: ${link}`,
    'Or reply on Messenger: https://m.me/WebNegosyoOfficial',
    '',
    'Already paid? Send the receipt on the page above and we will check it within 3 days.',
    '',
    'Salamat po!',
    'WebNegosyo',
  ].filter((line, index, all) => line !== '' || all[index - 1] !== '')
  const text = lines.join('\n')
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.55;color:#111">
${lines
  .map((line) => (line === '' ? '<br>' : line.startsWith('Pay by') ? `<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#111;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600">Pay or send receipt</a></p>` : `<div>${escapeHtml(line)}</div>`))
  .join('\n')}
</div>`
  const subject = item.step === 'late7' || item.step === 'late3' ? `Payment reminder: ${title}` : title
  return { subject: `${subject} — ${item.store.name}`, text, html }
}

export function reminderPush(item: ReminderPlanItem): { title: string; body: string; data: Record<string, string> } {
  const message = billMessage(item.bill)
  return {
    title: message?.title ?? 'Subscription',
    body: message?.body ?? '',
    data: { type: REMINDER_PUSH_TYPE, tenantId: item.store.tenantId },
  }
}

// ---------------------------------------------------------------------------

export type NoticeChannel = 'email' | 'push'
export type NoticeStatus = 'sent' | 'skipped' | 'failed'

export interface ReminderDeps {
  /** Claim (store, due day, step, channel). False = already claimed: send nothing. */
  claim(tenantId: string, dueDay: string, step: ReminderStep, channel: NoticeChannel): Promise<boolean>
  finish(tenantId: string, dueDay: string, step: ReminderStep, channel: NoticeChannel, status: NoticeStatus, error: string | null): Promise<void>
  sendEmail(message: EmailMessage): Promise<EmailOutcome>
  sendPush(tokens: string[], push: ReturnType<typeof reminderPush>): Promise<{ sent: number; failed: number }>
}

export interface ReminderRunResult {
  considered: number
  due: number
  emailed: number
  pushed: number
  skipped: number
  failed: number
  alreadyClaimed: number
}

export async function runReminders(
  stores: readonly ReminderStore[],
  todayKey: string,
  siteUrl: string,
  deps: ReminderDeps
): Promise<ReminderRunResult> {
  const plan = planReminders(stores, todayKey)
  const result: ReminderRunResult = { considered: stores.length, due: plan.length, emailed: 0, pushed: 0, skipped: 0, failed: 0, alreadyClaimed: 0 }

  for (const item of plan) {
    const dueDay = item.bill.dueDayKey as string
    const { tenantId } = item.store

    if (await deps.claim(tenantId, dueDay, item.step, 'email')) {
      if (!item.store.ownerEmail) {
        await deps.finish(tenantId, dueDay, item.step, 'email', 'skipped', 'no owner email')
        result.skipped += 1
      } else {
        const outcome = await deps.sendEmail({ to: item.store.ownerEmail, ...reminderEmail(item, siteUrl) })
        const status: NoticeStatus = outcome.status
        await deps.finish(tenantId, dueDay, item.step, 'email', status, outcome.status === 'failed' ? outcome.error : outcome.status === 'skipped' ? outcome.reason : null)
        if (status === 'sent') result.emailed += 1
        else if (status === 'skipped') result.skipped += 1
        else result.failed += 1
      }
    } else result.alreadyClaimed += 1

    if (await deps.claim(tenantId, dueDay, item.step, 'push')) {
      if (item.store.ownerPushTokens.length === 0) {
        await deps.finish(tenantId, dueDay, item.step, 'push', 'skipped', 'no owner device')
        result.skipped += 1
      } else {
        const outcome = await deps.sendPush(item.store.ownerPushTokens, reminderPush(item))
        const status: NoticeStatus = outcome.sent > 0 ? 'sent' : 'failed'
        await deps.finish(tenantId, dueDay, item.step, 'push', status, status === 'failed' ? 'no device accepted' : null)
        if (status === 'sent') result.pushed += 1
        else result.failed += 1
      }
    } else result.alreadyClaimed += 1
  }

  return result
}
