import { planReminders, reminderEmail, runReminders, type ReminderDeps, type ReminderStore } from '@/lib/billing/reminders'
import { sendEmail } from '@/lib/email/resend'

const base: ReminderStore = {
  tenantId: 't1',
  name: 'Kape <Co>',
  slug: 'kape',
  subscription: { status: 'active', paid_through: '2026-12-14', grace_days: 3, plan_code: 'monthly_1499', monthly_price_php: 1499, billing_months: 1, cycle_price_php: null },
  receiptUnderReview: false,
  ownerEmail: 'owner@example.com',
  ownerPushTokens: ['ExponentPushToken[a]'],
}

function fakeDeps() {
  const claimed = new Set<string>()
  const finished: string[] = []
  const emails: string[] = []
  const deps: ReminderDeps = {
    async claim(tenantId, dueDay, step, channel) {
      const key = `${tenantId}|${dueDay}|${step}|${channel}`
      if (claimed.has(key)) return false
      claimed.add(key)
      return true
    },
    async finish(_t, _d, step, channel, status) {
      finished.push(`${step}:${channel}:${status}`)
    },
    async sendEmail(message) {
      emails.push(message.subject)
      return { status: 'sent', id: 'e1' }
    },
    async sendPush(tokens) {
      return { sent: tokens.length, failed: 0 }
    },
  }
  return { deps, finished, emails }
}

describe('subscription reminders', () => {
  it('sends the d-3 reminder by email and push, once', async () => {
    const { deps, finished, emails } = fakeDeps()
    const first = await runReminders([base], '2026-12-12', 'https://www.webnegosyo.com', deps)
    expect(first).toMatchObject({ due: 1, emailed: 1, pushed: 1 })
    expect(finished).toEqual(['d-3:email:sent', 'd-3:push:sent'])
    expect(emails[0]).toBe('Your subscription is due in 3 days — Kape <Co>')

    const second = await runReminders([base], '2026-12-12', 'https://www.webnegosyo.com', deps)
    expect(second).toMatchObject({ emailed: 0, pushed: 0, alreadyClaimed: 2 })
  })

  it('never reminds a store whose plan is not confirmed, or one with a receipt under review', () => {
    expect(planReminders([{ ...base, subscription: { ...base.subscription, plan_code: null } }], '2026-12-12')).toEqual([])
    expect(planReminders([{ ...base, receiptUnderReview: true }], '2026-12-12')).toEqual([])
  })

  it('records a skip when the owner has no email or device', async () => {
    const { deps, finished } = fakeDeps()
    await runReminders([{ ...base, ownerEmail: null, ownerPushTokens: [] }], '2026-12-15', 'https://x', deps)
    expect(finished).toEqual(['d0:email:skipped', 'd0:push:skipped'])
  })

  it('escapes the store name in the HTML email and links to the store page', () => {
    const [item] = planReminders([base], '2026-12-12')
    const email = reminderEmail(item, 'https://www.webnegosyo.com/')
    expect(email.html).toContain('Kape &lt;Co&gt;')
    expect(email.html).not.toContain('Kape <Co>')
    expect(email.text).toContain('https://www.webnegosyo.com/kape/subscription')
    expect(email.text).toContain('₱1,499')
  })

  it('skips email quietly when no provider is configured', async () => {
    await expect(sendEmail({ to: 'a@b.co', subject: 's', text: 't', html: 'h' }, { env: {} as NodeJS.ProcessEnv })).resolves.toEqual({
      status: 'skipped',
      reason: 'email not configured',
    })
  })
})
