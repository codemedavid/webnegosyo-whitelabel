jest.mock('server-only', () => ({}))

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
const updates: Array<{ row: Record<string, unknown> }> = []
let claimAnswer: { data: unknown; error: unknown } = { data: true, error: null }
const pushed: unknown[][] = []

jest.mock('@/lib/messenger/service-db', () => ({
  messengerDb: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => { rpcCalls.push({ fn, args }); return claimAnswer },
    from: (table: string) => {
      if (table === 'platform_device_tokens') {
        return { select: () => ({ eq: async () => ({ data: [{ token: 'ExponentPushToken[a]', user_id: 'u1', tenant_id: 't1' }], error: null }) }) }
      }
      if (table === 'app_users') {
        return { select: () => ({ eq: () => ({ in: async () => ({ data: [{ user_id: 'u1', tenant_id: 't1', role: 'admin', is_owner: true, permissions: null, outlet_id: null }], error: null }) }) }) }
      }
      const query = { eq: () => query, is: () => query, then: (resolve: (value: unknown) => void) => resolve({ error: null }) }
      return { update: (row: Record<string, unknown>) => { updates.push({ row }); return query } }
    },
  }),
}))
jest.mock('@/lib/push/expo-delivery', () => ({
  sendExpoPushMessages: async (messages: unknown[]) => { pushed.push(messages); return { accepted: [], failures: [], failedChunks: 0 } },
  describePushFailures: () => '',
}))
jest.mock('@/lib/push/push-route-helpers', () => ({ pruneStaleTokens: async () => undefined }))

import { clearNeedsReply, notifyCustomerMessage } from '@/lib/messenger/staff-alert-deps'

const input = { tenantId: 't1', sessionId: 's1', firstName: 'Ana', text: 'Hi po' }

beforeEach(() => {
  rpcCalls.length = 0
  updates.length = 0
  pushed.length = 0
  claimAnswer = { data: true, error: null }
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('notifyCustomerMessage', () => {
  it('claims the quiet period in the database, then pushes once', async () => {
    await notifyCustomerMessage(input)
    expect(rpcCalls).toEqual([{ fn: 'messenger_claim_message_alert', args: { p_session_id: 's1', p_gap_seconds: 600 } }])
    expect(pushed).toHaveLength(1)
    expect(pushed[0]).toEqual([expect.objectContaining({ title: 'Ana sent a message', body: 'Hi po' })])
  })

  it('a claim already taken (pushed recently, nobody read it yet) sends nothing', async () => {
    claimAnswer = { data: false, error: null }
    await notifyCustomerMessage(input)
    expect(pushed).toEqual([])
  })

  it('an unreadable claim sends nothing and never throws', async () => {
    claimAnswer = { data: null, error: { code: '57014' } }
    await expect(notifyCustomerMessage(input)).resolves.toBeUndefined()
    expect(pushed).toEqual([])
  })

  it('never marks the chat Needs a reply', async () => {
    await notifyCustomerMessage(input)
    expect(updates).toEqual([])
  })
})

describe('clearNeedsReply', () => {
  it('a person answering also marks the chat read for the team', async () => {
    await clearNeedsReply('s1')
    expect(updates).toEqual([{ row: { needs_reply_since: null, staff_read_at: expect.any(String) } }])
  })
})
