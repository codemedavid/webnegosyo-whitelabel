import { buildWorklist, buildWorklistRow, type WorklistInput } from '@/lib/billing/collections-worklist'

const NOW = '2026-12-11T04:00:00.000Z' // noon Manila, Dec 11

function store(overrides: Partial<WorklistInput> = {}): WorklistInput {
  return {
    tenantId: overrides.tenantId ?? 't1',
    name: 'Store',
    slug: 'store',
    subscription: {
      status: 'active',
      paid_through: '2026-12-05',
      grace_days: 3,
      plan_code: 'monthly_1499',
      monthly_price_php: 1499,
      billing_months: 1,
      cycle_price_php: null,
      collector_user_id: null,
    },
    orders30d: 40,
    lastOrderAt: '2026-12-10T10:00:00Z',
    paymentCount: 1,
    lastPaidAt: '2026-11-05T00:00:00Z',
    contacts: [],
    pendingSubmissions: [],
    signupPlan: null,
    contactPhone: null,
    contactEmail: null,
    collectorName: null,
    ...overrides,
  }
}

const contact = (createdAt: string, extra: Partial<WorklistInput['contacts'][number]> = {}) => ({
  createdAt,
  staffUserId: 's1',
  staffName: 'Ana',
  channel: 'messenger',
  note: null,
  promisedOn: null,
  nextFollowUp: null,
  ...extra,
})

describe('collections worklist', () => {
  it('puts a late trading store under Ask now with what it owes', () => {
    const row = buildWorklistRow(store(), NOW)
    expect(row.group).toBe('ask_now')
    expect(row.bill.amountDuePhp).toBe(1499)
    expect(row.bill.daysLate).toBe(5)
  })

  it('checks a receipt before anyone asks, and does not nag while it is checked', () => {
    const row = buildWorklistRow(store({
      pendingSubmissions: [{ id: 's', amountPhp: 1499, method: 'gcash', reference: 'GC1234', paidOn: '2026-12-10', createdAt: '2026-12-10T01:00:00Z', reviewDueAt: '2026-12-13T01:00:00Z', hasReceipt: true }],
    }), NOW)
    expect(row.group).toBe('review')
    expect(row.bill.receiptUnderReview).toBe(true)
    expect(row.reviewOverdue).toBe(false)
  })

  it('flags a receipt past its 3-day deadline', () => {
    const row = buildWorklistRow(store({
      pendingSubmissions: [{ id: 's', amountPhp: 1499, method: 'gcash', reference: 'GC1234', paidOn: '2026-12-06', createdAt: '2026-12-07T01:00:00Z', reviewDueAt: '2026-12-10T01:00:00Z', hasReceipt: true }],
    }), NOW)
    expect(row.reviewOverdue).toBe(true)
  })

  it('a standing promise waits; a missed one goes to the top', () => {
    expect(buildWorklistRow(store({ contacts: [contact('2026-12-09T03:00:00Z', { promisedOn: '2026-12-12' })] }), NOW).group).toBe('promised')
    expect(buildWorklistRow(store({ contacts: [contact('2026-12-07T03:00:00Z', { promisedOn: '2026-12-10' })] }), NOW).group).toBe('missed_promise')
  })

  it('a follow-up date that has come brings a promised store back to Ask now', () => {
    const row = buildWorklistRow(store({ contacts: [contact('2026-12-08T03:00:00Z', { promisedOn: '2026-12-15', nextFollowUp: '2026-12-11' })] }), NOW)
    expect(row.group).toBe('ask_now')
  })

  it('warns that someone already asked today (Manila day)', () => {
    expect(buildWorklistRow(store({ contacts: [contact('2026-12-11T01:00:00Z')] }), NOW).askedToday).toBe(true)
    // 2026-12-10 15:59Z is 23:59 on Dec 10 in Manila
    expect(buildWorklistRow(store({ contacts: [contact('2026-12-10T15:59:00Z')] }), NOW).askedToday).toBe(false)
  })

  it('a store with no confirmed plan is "Set plan" when trading or from the funnel, else not trading', () => {
    expect(buildWorklistRow(store({ subscription: null }), NOW).group).toBe('set_plan')
    expect(buildWorklistRow(store({ subscription: null, orders30d: 0 }), NOW).group).toBe('dormant')
    expect(buildWorklistRow(store({ subscription: null, orders30d: 0, signupPlan: { planCode: 'monthly_1499', monthlyPricePhp: 1499, billingMonths: 1, cyclePricePhp: 1499 } }), NOW).group).toBe('set_plan')
  })

  it('a late store with no orders in 30 days goes to Not trading; unknown activity still gets asked', () => {
    expect(buildWorklistRow(store({ orders30d: 0 }), NOW).group).toBe('dormant')
    expect(buildWorklistRow(store({ orders30d: null }), NOW).group).toBe('ask_now')
  })

  it('does not list a paid-ahead store, and sorts trading stores first', () => {
    const list = buildWorklist([
      store({ tenantId: 'paid', subscription: { ...store().subscription!, paid_through: '2027-01-30' } }),
      store({ tenantId: 'quiet', name: 'Quiet', orders30d: null }),
      store({ tenantId: 'busy', name: 'Busy', orders30d: 900 }),
    ], NOW)
    expect(list.settledCount).toBe(1)
    expect(list.groups.find((g) => g.group === 'ask_now')?.rows.map((r) => r.tenantId)).toEqual(['busy', 'quiet'])
    expect(list.owedPhp).toBe(2998)
    expect(list.unaskedThisWeek).toBe(2)
  })

  it('"Mine" shows only the stores assigned to me', () => {
    const mine = store({ tenantId: 'mine', subscription: { ...store().subscription!, collector_user_id: 'me' } })
    const list = buildWorklist([mine, store({ tenantId: 'other' })], NOW, { collectorUserId: 'me' })
    expect(list.groups.flatMap((g) => g.rows).map((r) => r.tenantId)).toEqual(['mine'])
  })
})

describe('unconfirmed plan on hold', () => {
  it('sits under Set plan (trading) or Dormant, never Ask now', () => {
    const base = {
      tenantId: 't9', name: 'S', slug: 's', orders30d: 12, lastOrderAt: null, paymentCount: 1, lastPaidAt: null,
      contacts: [], pendingSubmissions: [], signupPlan: null, hasSubscriptionRow: true, collectorUserId: null,
      collectorName: null, contactPhone: null, contactEmail: null,
      subscription: { status: 'active', paid_through: '2026-10-02', grace_days: 3, plan_code: null, monthly_price_php: 649, billing_months: 1, cycle_price_php: null },
    }
    expect(buildWorklistRow(base as never, '2026-12-11T02:00:00Z').group).toBe('set_plan')
    expect(buildWorklistRow({ ...base, orders30d: 0 } as never, '2026-12-11T02:00:00Z').group).toBe('dormant')
  })
})
