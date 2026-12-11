import { readFileSync } from 'fs'
import { join } from 'path'
import {
  addMonthKeys,
  billMessage,
  cyclePriceOf,
  reminderStepFor,
  resolveCurrentBill,
  type BillSubscription,
} from '@/lib/billing/current-bill'
import { planForLead, PLANS, PLAN_CODES } from '@/lib/billing/plans'

const monthly1499: BillSubscription = {
  status: 'active',
  paid_through: '2026-12-17',
  grace_days: 3,
  plan_code: 'monthly_1499',
  monthly_price_php: 1499,
  billing_months: 1,
  cycle_price_php: null,
}

describe('current bill', () => {
  it('is byte-identical in the merchant app (web page, banner, app and reminders agree)', () => {
    const web = readFileSync(join(process.cwd(), 'src/lib/billing/current-bill.ts'), 'utf8')
    const app = readFileSync(join(process.cwd(), 'webnegosyo-app/lib/billing/current-bill.ts'), 'utf8')
    expect(app).toBe(web)
  })

  it('does not chase a store whose plan the team has not confirmed', () => {
    const bill = resolveCurrentBill({ ...monthly1499, plan_code: null, paid_through: '2026-12-09' }, '2026-12-11') // late 1 day, before the hold
    expect(bill.state).toBe('not_set_up')
    expect(bill.amountDuePhp).toBe(0)
    expect(reminderStepFor(bill)).toBeNull()
    expect(billMessage(bill)).toBeNull()
  })

  it('counts down to the first unpaid day, with the plan amount', () => {
    const bill = resolveCurrentBill(monthly1499, '2026-12-11')
    expect(bill).toMatchObject({ state: 'due_soon', dueDayKey: '2026-12-18', daysUntilDue: 7, amountDuePhp: 1499, holdDayKey: '2026-12-21' })
    expect(bill.nextPeriod).toEqual({ startDayKey: '2026-12-18', endDayKey: '2027-01-17' })
    expect(reminderStepFor(bill)).toBe('d-7')
    expect(billMessage(bill)?.body).toBe('₱1,499 is due on Dec 18, 2026.')
  })

  it('shows nothing to pay while well ahead', () => {
    const bill = resolveCurrentBill(monthly1499, '2026-12-01')
    expect(bill).toMatchObject({ state: 'paid_ahead', amountDuePhp: 0, daysUntilDue: 17 })
    expect(billMessage(bill)).toBeNull()
  })

  it('walks due today → late → on hold on the gate\'s day', () => {
    expect(resolveCurrentBill(monthly1499, '2026-12-18')).toMatchObject({ state: 'due_today', amountDuePhp: 1499, billsOwed: 1 })
    expect(resolveCurrentBill(monthly1499, '2026-12-20')).toMatchObject({ state: 'late', daysLate: 2 })
    expect(resolveCurrentBill(monthly1499, '2026-12-21')).toMatchObject({ state: 'on_hold', daysLate: 3 })
    expect(reminderStepFor(resolveCurrentBill(monthly1499, '2026-12-21'))).toBe('late3')
  })

  it('owes one bill per period that has started, never a negative amount', () => {
    const bill = resolveCurrentBill(monthly1499, '2027-02-20')
    expect(bill.billsOwed).toBe(3) // Dec 18, Jan 18, Feb 18
    expect(bill.amountDuePhp).toBe(4497)
  })

  it('bills a prepaid 6 + 1 plan once per 7 months at its own price', () => {
    const sixPlusOne: BillSubscription = { ...monthly1499, plan_code: 'six_month_full', billing_months: 7, cycle_price_php: 5499, monthly_price_php: 917 }
    const bill = resolveCurrentBill(sixPlusOne, '2026-12-15')
    expect(bill).toMatchObject({ state: 'due_soon', amountDuePhp: 5499, billingMonths: 7 })
    expect(bill.nextPeriod).toEqual({ startDayKey: '2026-12-18', endDayKey: '2027-07-17' })
    expect(cyclePriceOf({ monthly_price_php: 999, billing_months: 6 })).toBe(5994)
  })

  it('says "we got your receipt" instead of nagging while a receipt is reviewed', () => {
    const bill = resolveCurrentBill(monthly1499, '2026-12-21', { receiptUnderReview: true })
    expect(reminderStepFor(bill)).toBeNull()
    expect(billMessage(bill)?.title).toBe('We got your receipt')
  })

  it('never bills free, cancelled or paused stores', () => {
    expect(resolveCurrentBill({ ...monthly1499, plan_code: 'free' }, '2027-03-01')).toMatchObject({ state: 'free', amountDuePhp: 0 })
    expect(resolveCurrentBill({ ...monthly1499, status: 'cancelled' }, '2027-03-01')).toMatchObject({ state: 'cancelled', amountDuePhp: 0 })
    expect(reminderStepFor(resolveCurrentBill({ ...monthly1499, status: 'paused' }, '2026-12-25'))).toBeNull()
  })

  it('clamps month ends instead of skipping a month', () => {
    expect(addMonthKeys('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonthKeys('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonthKeys('2026-12-18', 7)).toBe('2027-07-18')
  })
})

describe('plans', () => {
  it('labels every plan code from one place', () => {
    for (const code of PLAN_CODES) expect(PLANS[code].label.length).toBeGreaterThan(0)
  })

  it('matches the stored CHECK constraint exactly', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261211120000_subscription_plans_receipts_collections.sql'), 'utf8')
    const listed = sql.match(/plan_code in \(([\s\S]*?)\)/)?.[1].match(/'([a-z0-9_]+)'/g)?.map((code) => code.slice(1, -1))
    expect(listed).toEqual([...PLAN_CODES])
  })

  it('reads the plan a funnel sign-up bought', () => {
    expect(planForLead({ paymentTerm: 'monthly_subscription', amount: '1499' })).toMatchObject({ planCode: 'monthly_1499', cyclePricePhp: 1499 })
    expect(planForLead({ paymentTerm: 'monthly_subscription', amount: 999 })).toMatchObject({ planCode: 'monthly_999' })
    expect(planForLead({ paymentTerm: 'six_month_full', amount: 5499, createdAt: '2026-11-11T02:00:00Z' })).toMatchObject({ billingMonths: 7, cyclePricePhp: 5499 })
    expect(planForLead({ paymentTerm: 'six_month_full', amount: 5499, createdAt: '2026-11-05T02:00:00Z' })).toMatchObject({ billingMonths: 6 })
    expect(planForLead({ paymentTerm: 'six_month_installment', amount: 999 })).toMatchObject({ planCode: 'six_month_installment', billingMonths: 1, cyclePricePhp: 999 })
    expect(planForLead({ paymentTerm: 'full_payment', amount: 3899 })).toBeNull()
  })
})

describe('unconfirmed plan', () => {
  const sub = { status: 'active', paid_through: '2026-10-02', grace_days: 3, plan_code: null, monthly_price_php: 649, billing_months: 1, cycle_price_php: null }
  it('says on hold once the gate holds the store, but never reminds', () => {
    const bill = resolveCurrentBill(sub, '2026-12-11')
    expect(bill).toMatchObject({ state: 'on_hold', billsOwed: 3, amountDuePhp: 0 })
    expect(billMessage(bill)?.body).not.toMatch(/₱/)
    expect(reminderStepFor(bill)).toBeNull()
    expect(reminderStepFor(resolveCurrentBill(sub, '2026-10-10'))).toBeNull()
  })
  it('stays quiet (not set up) before the hold day', () => {
    expect(resolveCurrentBill(sub, '2026-10-04').state).toBe('not_set_up')
  })
})
