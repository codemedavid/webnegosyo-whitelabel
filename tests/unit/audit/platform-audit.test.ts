/**
 * @jest-environment node
 */
import { recordPlatformAudit, toAuditRow, auditSource, type AuditClient } from '@/lib/audit/platform-audit'
import { withRequestBearer } from '@/lib/supabase/bearer-session'

function fakeClient(result: { error: { message: string } | null } | Error) {
  const insert = jest.fn((row: Record<string, unknown>) => {
    void row
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
  })
  const client = { from: jest.fn(() => ({ insert })) } as unknown as AuditClient
  return { client, insert }
}

const ENTRY = {
  actorId: 'super-1',
  tenantId: '22222222-2222-4222-8222-222222222222',
  action: 'subscription.pause' as const,
  before: { status: 'active' },
  after: { status: 'paused' },
}

describe('platform audit', () => {
  let errorSpy: jest.SpyInstance
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => errorSpy.mockRestore())

  it('writes who, which client, what and the before/after', async () => {
    const { client, insert } = fakeClient({ error: null })
    await expect(recordPlatformAudit(client, ENTRY, 'web')).resolves.toBe(true)
    expect(insert).toHaveBeenCalledWith({
      actor_id: 'super-1',
      tenant_id: ENTRY.tenantId,
      action: 'subscription.pause',
      before: { status: 'active' },
      after: { status: 'paused' },
      source: 'web',
    })
  })

  it('never throws when the write fails, and says so in the log', async () => {
    const refused = fakeClient({ error: { message: 'permission denied' } })
    await expect(recordPlatformAudit(refused.client, ENTRY, 'web')).resolves.toBe(false)
    const crashed = fakeClient(new Error('network'))
    await expect(recordPlatformAudit(crashed.client, ENTRY, 'web')).resolves.toBe(false)
    expect(errorSpy).toHaveBeenCalledTimes(2)
  })

  it('stores missing before/after as null', () => {
    expect(toAuditRow({ actorId: null, tenantId: null, action: 'onboarding.setup_link' }, 'app')).toMatchObject({
      before: null,
      after: null,
      source: 'app',
    })
  })

  it("marks changes made through the app's bearer token", () => {
    expect(auditSource()).toBe('web')
    const request = new Request('http://localhost', { headers: { authorization: 'Bearer abc' } })
    expect(withRequestBearer(request, () => auditSource())).toBe('app')
  })
})
