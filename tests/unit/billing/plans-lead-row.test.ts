import { subscriptionRowFromLead } from '@/lib/billing/plans'

const T = 't1'
const NOW = '2026-12-11T02:00:00Z'

describe('subscription row from a paid set-up order', () => {
  it('paid ₱1,499 monthly on Dec 10 (Manila) = paid through Jan 9', () => {
    const row = subscriptionRowFromLead({ status: 'paid', paymentTerm: 'monthly_subscription', amount: 1499, createdAt: '2026-12-01T00:00:00Z', paidAt: '2026-12-09T20:00:00Z' }, T, NOW)
    expect(row).toMatchObject({ plan_code: 'monthly_1499', cycle_price_php: 1499, billing_months: 1, paid_through: '2027-01-09', status: 'active' })
  })

  it('six months paid in full after Nov 9 gets 6+1 months', () => {
    const row = subscriptionRowFromLead({ status: 'live', paymentTerm: 'six_month_full', amount: 5499, createdAt: '2026-11-20T00:00:00Z', paidAt: '2026-11-21T00:00:00Z' }, T, NOW)
    expect(row).toMatchObject({ plan_code: 'six_month_full', billing_months: 7, paid_through: '2027-06-20' })
  })

  it('makes nothing for an unpaid lead or an old one-time term', () => {
    expect(subscriptionRowFromLead({ status: 'new', paymentTerm: 'monthly_subscription', amount: 999, paidAt: null }, T, NOW)).toBeNull()
    expect(subscriptionRowFromLead({ status: 'paid', paymentTerm: 'one_time', amount: 4999, paidAt: NOW }, T, NOW)).toBeNull()
  })
})
