/**
 * "Who to ask", as the team uses it. Rows go through the real worklist
 * builder, so the screen can't pass while disagreeing with it.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { buildWorklist, type WorklistInput } from '@/lib/billing/collections-worklist'
import { WhoToAsk } from '@/components/superadmin/subscriptions/who-to-ask'

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const reviewReceiptAction = jest.fn()
jest.mock('@/app/actions/collections', () => ({
  assignCollectorAction: jest.fn(),
  logCollectionContactAction: jest.fn(),
  setStorePlanAction: jest.fn(),
  reviewReceiptAction: (...args: unknown[]) => reviewReceiptAction(...args),
}))

const NOW = '2026-12-11T02:00:00.000Z' // Dec 11, Manila

function input(over: Partial<WorklistInput>): WorklistInput {
  return {
    tenantId: 't',
    name: 'Store',
    slug: 'store',
    subscription: { status: 'active', paid_through: '2026-12-05', grace_days: 3, plan_code: 'monthly_1499', monthly_price_php: 1499, billing_months: 1, cycle_price_php: null },
    orders30d: 40,
    lastOrderAt: NOW,
    paymentCount: 2,
    lastPaidAt: '2026-11-05T00:00:00Z',
    contacts: [],
    pendingSubmissions: [],
    signupPlan: null,
    contactPhone: null,
    contactEmail: null,
    collectorName: null,
    ...over,
  }
}

const LATE = input({ tenantId: 't-late', name: 'Alpha Grill', slug: 'alpha' })
const ASKED = input({
  tenantId: 't-asked',
  name: 'Bravo Cafe',
  slug: 'bravo',
  contacts: [{ createdAt: '2026-12-11T01:00:00Z', staffUserId: 'u1', staffName: 'Ana', channel: 'messenger', note: null, promisedOn: null, nextFollowUp: null }],
})
const RECEIPT = input({
  tenantId: 't-receipt',
  name: 'Charlie Tea',
  slug: 'charlie',
  pendingSubmissions: [
    { id: 's1', amountPhp: 999, method: 'gcash', reference: '1234 5678', paidOn: '2026-12-10', createdAt: '2026-12-10T03:00:00Z', reviewDueAt: '2026-12-13T03:00:00Z', hasReceipt: true },
  ],
})
const UNCONFIRMED = input({
  tenantId: 't-new',
  name: 'Delta Deli',
  slug: 'delta',
  subscription: { status: 'active', paid_through: '2026-10-02', grace_days: 3, plan_code: null, monthly_price_php: 649, billing_months: 1, cycle_price_php: null },
})

function renderScreen(canEdit = true) {
  const worklist = buildWorklist([LATE, ASKED, RECEIPT, UNCONFIRMED], NOW, {})
  return render(<WhoToAsk worklist={worklist} team={[{ userId: 'u1', name: 'Ana' }] as never} receiptLinks={{ s1: 'https://signed.example/r' }} canEdit={canEdit} view="all" />)
}

describe('Who to ask', () => {
  beforeEach(() => reviewReceiptAction.mockReset())

  it('puts each store in its group: receipt first, then who to ask, unconfirmed plans under Set plan', () => {
    renderScreen()
    expect(within(screen.getByTestId('worklist-group-review')).getByText('Charlie Tea')).toBeTruthy()
    const askNow = screen.getByTestId('worklist-group-ask_now')
    expect(within(askNow).getByText('Alpha Grill')).toBeTruthy()
    expect(within(askNow).getByText('Bravo Cafe')).toBeTruthy()
    expect(within(screen.getByTestId('worklist-group-set_plan')).getByText('Delta Deli')).toBeTruthy()
  })

  it('tells the second person that someone already asked today', () => {
    renderScreen()
    const card = screen.getByText('Bravo Cafe').closest('article, li, div[data-testid], section') as HTMLElement
    expect(within(card ?? document.body).getAllByText(/Asked today/).length).toBeGreaterThan(0)
  })

  it('warns when the receipt amount does not match the bill, and approves through the action', async () => {
    reviewReceiptAction.mockResolvedValue({ success: true, data: { periodEnd: '2027-01-05' } })
    renderScreen()
    expect(screen.getByText(/Their bill is ₱1,499\. Check the amount before approving\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Approve and mark paid/ }))
    await waitFor(() => expect(reviewReceiptAction).toHaveBeenCalledWith({ submissionId: 's1', decision: 'approve' }))
  })

  it('a view-only team member cannot approve or reassign', () => {
    renderScreen(false)
    expect(screen.queryByRole('button', { name: /Approve and mark paid/ })).toBeNull()
    // They still see who asks each store; they can't change it.
    for (const picker of screen.getAllByLabelText('Who asks this store')) expect((picker as HTMLSelectElement).disabled).toBe(true)
  })
})
