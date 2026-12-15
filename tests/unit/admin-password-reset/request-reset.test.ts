/**
 * @jest-environment node
 *
 * "Forgot password?" must: answer the same whatever the email is, mail only an
 * admin of the store that asked, never mail superadmins/platform staff, and
 * stop a script from flooding an inbox.
 */
import { describe, it, expect, beforeEach } from '@jest/globals'
import { requestAdminPasswordReset, type RequestResetDeps, type StoreAdminAccount } from '@/lib/admin-password-reset/request-reset'
import { SEED_ACCOUNTS, SEED_STORES, type SeedAccount } from '../../seeders/admin-login'

const ORIGIN = 'https://www.webnegosyo.com'

function fakeDeps() {
  const sent: Array<{ email: string; redirectTo: string }> = []
  const errors: string[] = []
  const counts = new Map<string, number>()
  const accounts = Object.values(SEED_ACCOUNTS) as SeedAccount[]
  let failSend = false

  const deps: RequestResetDeps = {
    rateLimit: async (key, options) => {
      const n = (counts.get(key) ?? 0) + 1
      counts.set(key, n)
      return { allowed: n <= options.limit, retryAfterSec: 60 }
    },
    // Mirrors the SQL: role = admin, case-insensitive email, store must exist.
    findStoreAdminByEmail: async (email): Promise<StoreAdminAccount | null> => {
      const match = accounts.filter((a) => a.role === 'admin' && a.email?.toLowerCase() === email)
      if (match.length !== 1) return null
      const a = match[0]
      return { userId: a.userId, email: a.email!, tenantId: a.tenantId!, tenantSlug: a.tenantSlug! }
    },
    sendRecoveryEmail: async (email, redirectTo) => {
      if (failSend) throw new Error('smtp down')
      sent.push({ email, redirectTo })
    },
    schedule: (work) => {
      void work()
    },
    logError: (message) => errors.push(message),
  }
  return { deps, sent, errors, counts, setFailSend: (v: boolean) => (failSend = v) }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

async function ask(deps: RequestResetDeps, email: unknown, tenantSlug: string | null, clientIp = '203.0.113.7') {
  const result = await requestAdminPasswordReset({ email, tenantSlug, clientIp, platformOrigin: ORIGIN }, deps)
  await flush()
  return result
}

describe('requestAdminPasswordReset', () => {
  let f: ReturnType<typeof fakeDeps>
  beforeEach(() => {
    f = fakeDeps()
  })

  it('mails the owner of this store a link back to this store', async () => {
    expect(await ask(f.deps, SEED_ACCOUNTS.cafeOwner.email, SEED_STORES.cafe.slug)).toEqual({ status: 'sent' })
    expect(f.sent).toEqual([
      { email: SEED_ACCOUNTS.cafeOwner.email, redirectTo: `${ORIGIN}/qa-login-cafe/login/confirm` },
    ])
  })

  it('mails staff and branch-only staff too, and ignores case and spaces', async () => {
    await ask(f.deps, ' Cashier+Makati@WEBNEGOSYO.test ', SEED_STORES.cafe.slug)
    await ask(f.deps, SEED_ACCOUNTS.cafeManager.email, SEED_STORES.cafe.slug)
    expect(f.sent.map((s) => s.email)).toEqual([SEED_ACCOUNTS.cafeMakatiCashier.email, SEED_ACCOUNTS.cafeManager.email])
  })

  it.each([
    ['an unknown email', 'nobody@webnegosyo.test'],
    ['another store’s owner', SEED_ACCOUNTS.bistroOwner.email],
    ['a superadmin', SEED_ACCOUNTS.superadmin.email],
    ['platform staff', SEED_ACCOUNTS.platformSupport.email],
  ])('answers "sent" for %s but mails nothing', async (_label, email) => {
    expect(await ask(f.deps, email, SEED_STORES.cafe.slug)).toEqual({ status: 'sent' })
    expect(f.sent).toEqual([])
  })

  it('from the merchant app (no store yet) finds the account’s own store', async () => {
    await ask(f.deps, SEED_ACCOUNTS.bistroOwner.email, null)
    expect(f.sent).toEqual([
      { email: SEED_ACCOUNTS.bistroOwner.email, redirectTo: `${ORIGIN}/qa-login-bistro/login/confirm` },
    ])
  })

  it('refuses a malformed email before counting or looking anything up', async () => {
    expect(await ask(f.deps, 'not-an-email', SEED_STORES.cafe.slug)).toEqual({ status: 'invalid-email' })
    expect(f.counts.size).toBe(0)
  })

  it('limits one email to 3 requests an hour, from any address', async () => {
    const email = SEED_ACCOUNTS.cafeOwner.email
    for (let i = 0; i < 3; i += 1) {
      expect((await ask(f.deps, email, SEED_STORES.cafe.slug, `198.51.100.${i}`)).status).toBe('sent')
    }
    expect((await ask(f.deps, email, SEED_STORES.cafe.slug, '198.51.100.99')).status).toBe('rate-limited')
    expect(f.sent).toHaveLength(3)
  })

  it('limits one address to 10 requests in 15 minutes, whatever the emails', async () => {
    for (let i = 0; i < 10; i += 1) await ask(f.deps, `guess${i}@webnegosyo.test`, SEED_STORES.cafe.slug)
    expect((await ask(f.deps, SEED_ACCOUNTS.cafeOwner.email, SEED_STORES.cafe.slug)).status).toBe('rate-limited')
    expect(f.sent).toEqual([])
  })

  it('counts requests with no readable address in one shared bucket', async () => {
    await ask(f.deps, SEED_ACCOUNTS.cafeOwner.email, SEED_STORES.cafe.slug, null as unknown as string)
    expect([...f.counts.keys()].some((k) => k.endsWith(':ip:unknown'))).toBe(true)
  })

  it('keeps the email address out of rate-limit keys', async () => {
    await ask(f.deps, SEED_ACCOUNTS.cafeOwner.email, SEED_STORES.cafe.slug)
    for (const key of f.counts.keys()) expect(key).not.toContain('webnegosyo.test')
  })

  it('still answers "sent" when the email cannot go out, and logs it without the address', async () => {
    f.setFailSend(true)
    expect(await ask(f.deps, SEED_ACCOUNTS.cafeOwner.email, SEED_STORES.cafe.slug)).toEqual({ status: 'sent' })
    expect(f.errors).toEqual(['Admin password reset email failed'])
  })

  it('does the lookup and sending after answering, so timing says nothing', async () => {
    const scheduled: Array<() => Promise<void>> = []
    const deps = { ...f.deps, schedule: (work: () => Promise<void>) => void scheduled.push(work) }
    expect(await requestAdminPasswordReset(
      { email: SEED_ACCOUNTS.cafeOwner.email, tenantSlug: SEED_STORES.cafe.slug, clientIp: '1.1.1.1', platformOrigin: ORIGIN },
      deps,
    )).toEqual({ status: 'sent' })
    expect(f.sent).toEqual([])
    await scheduled[0]()
    expect(f.sent).toHaveLength(1)
  })
})
