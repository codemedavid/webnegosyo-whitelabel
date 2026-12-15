/**
 * @jest-environment node
 */
/**
 * The bridge's wiring: each app action reaches the same server action the web
 * console uses, with its payload checked first. The actions themselves (and
 * their permission checks) are tested where they live.
 */

jest.mock('server-only', () => ({}))

// `var` and a function declaration: jest hoists the mock factories above
// everything else, so these must exist before the module under test loads.
// eslint-disable-next-line no-var
var calls: Array<[string, unknown[]]> = []
function record(name: string, result: unknown = { success: true }) {
  return (...args: unknown[]) => {
    calls.push([name, args])
    return Promise.resolve(result)
  }
}

// eslint-disable-next-line no-var
var mockCreateTenant = jest.fn()
// eslint-disable-next-line no-var
var mockTenantLookup = jest.fn()

jest.mock('@/app/actions/subscriptions', () => ({
  createReceiptUploadAction: record('createReceiptUploadAction'),
  getCollectionsAction: record('getCollectionsAction'),
  getPaymentReceiptLinkAction: record('getPaymentReceiptLinkAction'),
  listTenantAuditAction: record('listTenantAuditAction'),
  listTenantPaymentsAction: record('listTenantPaymentsAction'),
  markTenantPaidAction: record('markTenantPaidAction'),
  setTenantBillingAnchorAction: record('setTenantBillingAnchorAction'),
  setTenantMonthlyPriceAction: record('setTenantMonthlyPriceAction'),
  setTenantPausedAction: record('setTenantPausedAction'),
  updateTenantLimitsAction: record('updateTenantLimitsAction'),
}))
jest.mock('@/app/actions/onboarding-invites', () => ({
  createOnboardingInviteAction: record('createOnboardingInviteAction'),
  listOnboardingInvitesAction: record('listOnboardingInvitesAction'),
  revokeOnboardingInviteAction: record('revokeOnboardingInviteAction'),
}))
jest.mock('@/app/actions/checkout-leads', () => ({
  fetchCheckoutLeads: record('fetchCheckoutLeads', {
    data: [{ id: 'l1', name: 'Ana', business_name: 'Kusina', email: 'a@x.ph', phone: '0917', payment_term: 'monthly_subscription', created_at: 'd', payment_proof_url: 'secret', platform_payment_methods: { id: 'pm' } }],
    count: 1,
    error: null,
  }),
  invitePaidCustomer: record('invitePaidCustomer'),
  issueLeadSetupLink: record('issueLeadSetupLink'),
}))
jest.mock('@/actions/tenants', () => ({
  createTenantAction: (...args: unknown[]) => mockCreateTenant(...args),
  setTenantActiveAction: record('setTenantActiveAction'),
}))
jest.mock('@/actions/users', () => ({
  createTenantUser: record('createTenantUser'),
  getTenantUsers: record('getTenantUsers', []),
  removeTenantUser: record('removeTenantUser'),
  setTenantOwner: record('setTenantOwner'),
}))
jest.mock('@/app/actions/staff', () => ({ resetStaffPasswordAction: record('resetStaffPasswordAction') }))
jest.mock('@/app/actions/convex', () => ({ deployConvexToTenantAction: record('deployConvexToTenantAction') }))
jest.mock('@/app/actions/mcp-keys', () => ({
  createMcpKeyAction: record('createMcpKeyAction'),
  listMcpKeysAction: record('listMcpKeysAction', []),
  revokeMcpKeyAction: record('revokeMcpKeyAction'),
}))
jest.mock('@/lib/activity/tenant-activity-server', () => ({
  getTenantActivity: record('getTenantActivity', { rows: [], summary: {}, generatedAt: 'x', platformError: null }),
}))
jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => {
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = () => Promise.resolve({ data: mockTenantLookup(), error: null })
    return chain
  },
}))

import {
  BridgePayloadError,
  SUPERADMIN_BRIDGE_HANDLERS,
  getBridgeHandler,
  toBridgeResponse,
} from '@/app/api/superadmin/bridge-handlers'
import { SUPERADMIN_BRIDGE_ACTIONS } from '@/lib/superadmin/bridge'

const TENANT = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'

function run(action: string, payload: Record<string, unknown>) {
  const handler = getBridgeHandler(action)
  if (!handler) throw new Error(`no handler for ${action}`)
  return handler(payload)
}

beforeEach(() => {
  calls.length = 0
  mockCreateTenant.mockReset()
  mockTenantLookup.mockReset()
})

describe('bridge handlers', () => {
  it('wires every allowlisted action except AI menu parsing', () => {
    const unwired = Object.keys(SUPERADMIN_BRIDGE_ACTIONS).filter((name) => !getBridgeHandler(name))
    expect(unwired).toEqual(['parse-menu'])
    // and nothing outside the allowlist
    for (const name of Object.keys(SUPERADMIN_BRIDGE_HANDLERS)) {
      expect(SUPERADMIN_BRIDGE_ACTIONS).toHaveProperty([name])
    }
  })

  it('does not resolve prototype names to a handler', () => {
    expect(getBridgeHandler('constructor')).toBeNull()
    expect(getBridgeHandler('__proto__')).toBeNull()
  })

  it('pauses through the web action', async () => {
    await run('set-paused', { tenantId: TENANT, paused: true })
    expect(calls).toEqual([['setTenantPausedAction', [TENANT, true]]])
  })

  it('records a payment with its receipt photo', async () => {
    const receiptPath = `${TENANT}/44444444-4444-4444-8444-444444444444.jpg`
    await run('mark-paid', { tenantId: TENANT, amountPhp: 649, periodMonths: 1, method: 'GCash', receiptPath })
    expect(calls).toEqual([
      ['markTenantPaidAction', [{ tenantId: TENANT, amountPhp: 649, periodMonths: 1, method: 'GCash', receiptPath }]],
    ])
  })

  it('refuses a payment with a silly period before reaching the action', async () => {
    await expect(run('mark-paid', { tenantId: TENANT, periodMonths: 500 })).rejects.toBeInstanceOf(BridgePayloadError)
    expect(calls).toEqual([])
  })

  it('refuses a client id that is not a uuid', async () => {
    await expect(run('payments', { tenantId: 'abc' })).rejects.toBeInstanceOf(BridgePayloadError)
    await expect(run('set-active', { tenantId: TENANT, isActive: 'yes' })).rejects.toBeInstanceOf(BridgePayloadError)
  })

  it('clears a due day with null', async () => {
    await run('set-billing-anchor', { tenantId: TENANT, anchorDate: null })
    expect(calls).toEqual([['setTenantBillingAnchorAction', [TENANT, null]]])
  })

  it('creates a store login, and refuses a short password', async () => {
    await run('staff-create', { tenantId: TENANT, email: 'Owner@Example.com', password: 'longenough', isOwner: true })
    expect(calls).toEqual([
      ['createTenantUser', [{ tenant_id: TENANT, email: 'owner@example.com', password: 'longenough', is_owner: true }]],
    ])
    await expect(run('staff-reset-password', { tenantId: TENANT, userId: USER, password: 'short' })).rejects.toBeInstanceOf(
      BridgePayloadError
    )
  })

  it('removes a login with the web action argument order', async () => {
    await run('staff-remove', { tenantId: TENANT, userId: USER })
    expect(calls).toEqual([['removeTenantUser', [USER, TENANT]]])
  })

  it('reads back a store that the web action created and redirected away from', async () => {
    mockCreateTenant.mockRejectedValue(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/x/menu;307;' }))
    mockTenantLookup.mockReturnValue({ id: TENANT })
    await expect(run('tenant-create', { name: 'Kusina Ni Ana', slug: 'Kusina-Ni-Ana' })).resolves.toEqual({
      tenantId: TENANT,
      slug: 'kusina-ni-ana',
    })
    expect(mockCreateTenant).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kusina Ni Ana', slug: 'kusina-ni-ana' }))
  })

  it("passes a store-creation refusal through", async () => {
    mockCreateTenant.mockResolvedValue({ error: 'Slug is already taken' })
    await expect(run('tenant-create', { name: 'Again', slug: 'again' })).resolves.toEqual({ error: 'Slug is already taken' })
  })

  it('rethrows anything else store creation throws', async () => {
    mockCreateTenant.mockRejectedValue(new Error('boom'))
    await expect(run('tenant-create', { name: 'Again', slug: 'again' })).rejects.toThrow('boom')
  })

  it('lists paid customers without their payment details', async () => {
    const result = (await run('paid-customers', {})) as { customers: Record<string, unknown>[] }
    expect(calls[0]).toEqual(['fetchCheckoutLeads', [{ status: 'paid', search: undefined, page: undefined }]])
    expect(result.customers[0]).toEqual({
      id: 'l1', name: 'Ana', businessName: 'Kusina', email: 'a@x.ph', phone: '0917',
      paymentTerm: 'monthly_subscription', createdAt: 'd',
    })
  })

  it('reads activity for a named range', async () => {
    const result = (await run('activity-report', { range: '30d' })) as { window: { dayCount: number } }
    expect(result.window.dayCount).toBe(30)
    expect(calls[0][0]).toBe('getTenantActivity')
  })
})

describe('toBridgeResponse', () => {
  it('passes a plain result through', () => {
    expect(toBridgeResponse({ success: true, rows: [] })).toEqual({ ok: true, data: { success: true, rows: [] } })
    expect(toBridgeResponse({ success: true, data: { rows: [1] } })).toEqual({ ok: true, data: { rows: [1] } })
    expect(toBridgeResponse([1])).toEqual({ ok: true, data: [1] })
  })

  it('turns an error or a failed success into a refusal', () => {
    expect(toBridgeResponse({ error: 'Nope' })).toEqual({ ok: false, error: 'Nope' })
    expect(toBridgeResponse({ success: false })).toEqual({ ok: false, error: 'The request failed.' })
    expect(toBridgeResponse({ path: '/x', error: null })).toEqual({ ok: true, data: { path: '/x', error: null } })
  })
})
