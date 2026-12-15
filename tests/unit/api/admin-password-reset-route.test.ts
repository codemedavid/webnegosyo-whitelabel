/**
 * @jest-environment node
 *
 * POST /api/admin-auth/password-reset — the merchant app's "Forgot password?".
 * Same answer for every well-formed email; the store is found from the account.
 */
import { NextRequest } from 'next/server'
import type { RequestResetDeps } from '@/lib/admin-password-reset/request-reset'
import { SEED_ACCOUNTS } from '../../seeders/admin-login'

// The route's own per-address limit (defineRoute); the service's limits are faked below.
jest.mock('@/lib/distributed-rate-limit', () => ({
  checkRateLimit: jest.fn(async () => ({ allowed: true, remaining: 9, retryAfterSec: 0 })),
}))

const sent: Array<{ email: string; redirectTo: string }> = []
let allowed = true

jest.mock('@/lib/admin-password-reset/supabase-deps', () => ({
  createRequestResetDeps: (): RequestResetDeps => ({
    rateLimit: async () => ({ allowed, retryAfterSec: 120 }),
    findStoreAdminByEmail: async (email: string) =>
      email === SEED_ACCOUNTS.bistroOwner.email
        ? { userId: 'u', email, tenantId: 't', tenantSlug: SEED_ACCOUNTS.bistroOwner.tenantSlug }
        : null,
    sendRecoveryEmail: async (email: string, redirectTo: string) => {
      sent.push({ email, redirectTo })
    },
    schedule: (work: () => Promise<void>) => void work(),
    logError: () => undefined,
  }),
}))

import { POST } from '@/app/api/admin-auth/password-reset/route'
import { describeEntry } from '@/platform/http/entry'

function post(body: unknown, raw?: string) {
  return POST(
    new NextRequest('https://www.webnegosyo.com/api/admin-auth/password-reset', {
      method: 'POST',
      body: raw ?? JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
    }),
  )
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  sent.length = 0
  allowed = true
  process.env.NEXT_PUBLIC_APP_URL = 'https://www.webnegosyo.com'
})

describe('POST /api/admin-auth/password-reset', () => {
  it('answers the same for a real account and an unknown one, and mails only the real one', async () => {
    const real = await post({ email: SEED_ACCOUNTS.bistroOwner.email })
    const unknown = await post({ email: 'nobody@webnegosyo.test' })
    await flush()
    expect(real.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(await real.json()).toEqual(await unknown.json())
    expect(real.headers.get('cache-control')).toBe('no-store')
    expect(sent).toEqual([
      { email: SEED_ACCOUNTS.bistroOwner.email, redirectTo: 'https://www.webnegosyo.com/qa-login-bistro/login/confirm' },
    ])
  })

  it('refuses a malformed body or email with 400', async () => {
    expect((await post(null, '{not json')).status).toBe(400)
    expect((await post({ email: 'nope' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
    expect((await post({ email: 'x'.repeat(321) })).status).toBe(400)
    const res = await post(null, '{not json')
    expect(await res.json()).toEqual({ error: 'Enter a valid email address.' })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('is declared public, rate limited per address', () => {
    expect(describeEntry(POST)).toMatchObject({ auth: { kind: 'public' }, rateLimit: { per: 'ip', max: 10, window: '15m' } })
  })

  it('returns 429 with Retry-After once limited', async () => {
    allowed = false
    const res = await post({ email: SEED_ACCOUNTS.bistroOwner.email })
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('120')
  })
})
