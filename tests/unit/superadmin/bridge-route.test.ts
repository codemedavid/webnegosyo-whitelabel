/**
 * @jest-environment node
 */
/**
 * POST /api/superadmin/[action] — the mobile super admin console's door to
 * the web console's server actions.
 *
 * Who is asking is settled before any handler runs: no token is 401, a valid
 * token that is not a superadmin is 403, and only then is the payload checked.
 * The handler runs inside withRequestBearer so the web action's own permission
 * checks see the app's user.
 */

const mockGetUser = jest.fn()
const mockRole = jest.fn()
const mockHandler = jest.fn()
const mockInsideBearer = jest.fn()

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: (token: string) => mockGetUser(token) } }),
}))
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = {}
    chain.from = () => chain
    chain.select = () => chain
    chain.eq = () => chain
    chain.maybeSingle = () => Promise.resolve({ data: mockRole(), error: null })
    return chain
  },
}))
jest.mock('@/lib/supabase/bearer-session', () => ({
  withRequestBearer: (_request: unknown, handler: () => unknown) => {
    mockInsideBearer()
    return handler()
  },
}))
jest.mock('@/app/api/superadmin/bridge-handlers', () => {
  class BridgePayloadError extends Error {}
  return {
    BridgePayloadError,
    getBridgeHandler: (action: string) =>
      action === 'parse-menu' ? null : (payload: unknown) => mockHandler(action, payload),
    toBridgeResponse: (result: { error?: string } | undefined) =>
      result && typeof result.error === 'string'
        ? { ok: false, error: result.error }
        : { ok: true, data: result },
  }
})

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/superadmin/[action]/route'
import { PlatformAccessError } from '@/lib/platform-staff/guard'
import { BridgePayloadError } from '@/app/api/superadmin/bridge-handlers'

const TENANT = '22222222-2222-4222-8222-222222222222'

function call(action: string, body: unknown, token: string | null = 'token-1') {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const request = new NextRequest(`http://localhost/api/superadmin/${action}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({ action }) })
}

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
})

beforeEach(() => {
  jest.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'super-1' } }, error: null })
  mockRole.mockReturnValue({ role: 'superadmin' })
  mockHandler.mockResolvedValue({ success: true, rows: [] })
})

describe('superadmin bridge route', () => {
  it('answers 404 for an action that is not on the allowlist', async () => {
    const response = await call('drop-tables', {})
    expect(response.status).toBe(404)
    expect(mockGetUser).not.toHaveBeenCalled()
  })

  it('answers 401 with no bearer token', async () => {
    const response = await call('payments', { tenantId: TENANT }, null)
    expect(response.status).toBe(401)
    expect(mockHandler).not.toHaveBeenCalled()
  })

  it('answers 403 for a valid token whose user is not a superadmin', async () => {
    mockRole.mockReturnValue({ role: 'admin' })
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(403)
    expect(mockHandler).not.toHaveBeenCalled()
  })

  it('answers 403 for a token GoTrue rejects', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'bad jwt' } })
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(403)
  })

  it('answers 400 when a required field is missing, before any handler', async () => {
    const response = await call('payments', {})
    expect(response.status).toBe(400)
    expect(mockHandler).not.toHaveBeenCalled()
  })

  it('answers 400 for a body that is not JSON', async () => {
    const response = await call('payments', 'not json')
    expect(response.status).toBe(400)
  })

  it('runs the handler as the bearer user and wraps its result', async () => {
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mockInsideBearer).toHaveBeenCalledTimes(1)
    expect(mockHandler).toHaveBeenCalledWith('payments', { tenantId: TENANT })
    await expect(response.json()).resolves.toEqual({ success: true, data: { success: true, rows: [] } })
  })

  it("turns an action's refusal into a 400 with its message", async () => {
    mockHandler.mockResolvedValue({ success: false, error: 'Unknown client.' })
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ success: false, error: 'Unknown client.' })
  })

  it('answers 400 for a payload the handler cannot use', async () => {
    mockHandler.mockRejectedValue(new BridgePayloadError('tenantId: Invalid uuid'))
    const response = await call('payments', { tenantId: 'nope' })
    expect(response.status).toBe(400)
  })

  it('answers 403 when the web action refuses the caller', async () => {
    mockHandler.mockRejectedValue(new PlatformAccessError('Forbidden: You do not have access to do this'))
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(403)
  })

  it('hides an unexpected error behind a generic 500', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    mockHandler.mockRejectedValue(new Error('relation "secret_table" does not exist'))
    const response = await call('payments', { tenantId: TENANT })
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body.error).not.toMatch(/secret_table/)
    spy.mockRestore()
  })

  it('answers 501 for an allowlisted action with no handler yet', async () => {
    const response = await call('parse-menu', { text: 'Adobo 120' })
    expect(response.status).toBe(501)
  })
})
