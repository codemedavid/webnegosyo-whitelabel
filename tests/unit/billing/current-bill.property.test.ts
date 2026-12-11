import fc from 'fast-check'
import { addDayKeys, resolveCurrentBill, reminderStepFor, type BillSubscription } from '@/lib/billing/current-bill'
import { resolveSubscriptionAccess } from '@/lib/billing/subscription-status'
import { PLAN_CODES } from '@/lib/billing/plans'
import { propertyParameters } from '../../utils/property'

const dayKey = fc
  .integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2028, 11, 31) })
  .map((ms) => new Date(ms).toISOString().slice(0, 10))

const subscription: fc.Arbitrary<BillSubscription> = fc.record({
  status: fc.constantFrom('active', 'trialing', 'past_due'),
  paid_through: dayKey,
  grace_days: fc.integer({ min: 0, max: 10 }),
  plan_code: fc.constantFrom(...PLAN_CODES.filter((code) => code !== 'free')),
  monthly_price_php: fc.integer({ min: 0, max: 5000 }),
  billing_months: fc.integer({ min: 1, max: 12 }),
  cycle_price_php: fc.option(fc.integer({ min: 0, max: 20000 }), { nil: null }),
})

describe('current bill properties', () => {
  it('agrees with the web gate: on hold exactly when the gate blocks', () => {
    fc.assert(
      fc.property(subscription, dayKey, (sub, today) => {
        const bill = resolveCurrentBill(sub, today)
        // noon Manila = 04:00Z on the same day
        const access = resolveSubscriptionAccess(sub, `${today}T04:00:00.000Z`)
        expect(bill.state === 'on_hold').toBe(access.isBlocked)
        expect(bill.holdDayKey).toBe(access.blockedFromDayKey)
        expect(bill.dueDayKey).toBe(addDayKeys(sub.paid_through as string, 1))
      }),
      propertyParameters()
    )
  })

  it('never owes a negative amount, and owes one bill per started period once due', () => {
    fc.assert(
      fc.property(subscription, dayKey, (sub, today) => {
        const bill = resolveCurrentBill(sub, today)
        expect(bill.amountDuePhp).toBeGreaterThanOrEqual(0)
        expect(bill.amountDuePhp).toBe(bill.state === 'paid_ahead' ? 0 : Math.max(bill.billsOwed, 1) * bill.cyclePricePhp)
        if (bill.state === 'due_today' || bill.state === 'late' || bill.state === 'on_hold') expect(bill.billsOwed).toBeGreaterThanOrEqual(1)
      }),
      propertyParameters()
    )
  })

  it('sends at most one reminder step per store per day, and never one for an unconfirmed plan', () => {
    fc.assert(
      fc.property(subscription, dayKey, fc.boolean(), (sub, today, unconfirmed) => {
        const bill = resolveCurrentBill(unconfirmed ? { ...sub, plan_code: null } : sub, today)
        const step = reminderStepFor(bill)
        if (unconfirmed) expect(step).toBeNull()
        if (step) expect(['d-7', 'd-3', 'd0', 'late3', 'late7']).toContain(step)
      }),
      propertyParameters()
    )
  })

  it('the next period always starts on the due day and ends before the one after', () => {
    fc.assert(
      fc.property(subscription, dayKey, (sub, today) => {
        const bill = resolveCurrentBill(sub, today)
        expect(bill.nextPeriod?.startDayKey).toBe(bill.dueDayKey)
        expect((bill.nextPeriod?.endDayKey as string) >= (bill.dueDayKey as string)).toBe(true)
      }),
      propertyParameters()
    )
  })
})
