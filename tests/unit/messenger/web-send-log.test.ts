/**
 * @jest-environment node
 *
 * Website sends (cart, order summary) carry our `metadata: "wn"`, so their
 * echoes are skipped and never reached the chat log: the merchant app's chat
 * never showed them and the chat list didn't move. The route logs ONE bot line
 * through `logWebSend` after a successful send; it must never throw.
 */

jest.mock('server-only', () => ({}))

const sessionReads: Array<Record<string, unknown>> = []
let sessionResult: { data: unknown; error: unknown } = { data: { id: 's1' }, error: null }
let throwOnRead = false
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (throwOnRead) throw new Error('client exploded')
      const filters: Record<string, unknown> = { table }
      const query: Record<string, unknown> = {}
      query.select = () => query
      query.eq = (column: string, value: unknown) => { filters[column] = value; return query }
      query.maybeSingle = async () => { sessionReads.push(filters); return sessionResult }
      return query
    },
  }),
}))
const writeChatLog = jest.fn(async (input: unknown): Promise<void> => { void input })
jest.mock('@/lib/messenger/chat-log-store', () => ({ writeChatLog: (input: unknown) => writeChatLog(input) }))

import { logWebSend, WEB_CART_LINE } from '@/lib/messenger/web-send-log'

const NOW = new Date('2026-11-15T03:00:00Z')

beforeEach(() => {
  sessionReads.length = 0
  sessionResult = { data: { id: 's1' }, error: null }
  throwOnRead = false
  writeChatLog.mockClear()
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

it('finds the chat by (store, psid) and writes one bot line into it', async () => {
  await logWebSend({ tenantId: 't1', psid: '24000000000001234', body: WEB_CART_LINE, now: NOW })

  expect(sessionReads).toEqual([{ table: 'messenger_sessions', tenant_id: 't1', psid: '24000000000001234' }])
  expect(writeChatLog).toHaveBeenCalledWith({
    tenantId: 't1',
    sessionId: 's1',
    lines: [{ direction: 'bot', kind: 'text', body: '🛒 Sent the cart from the website', mid: null, sentAt: NOW }],
  })
})

it('writes nothing when this person has no chat at this store', async () => {
  sessionResult = { data: null, error: null }
  await logWebSend({ tenantId: 't1', psid: '24000000000001234', body: WEB_CART_LINE })
  expect(writeChatLog).not.toHaveBeenCalled()
})

it('never throws: an unreadable session, a broken client or a failed write are swallowed', async () => {
  sessionResult = { data: null, error: { code: '57014' } }
  await expect(logWebSend({ tenantId: 't1', psid: 'p', body: 'x' })).resolves.toBeUndefined()

  throwOnRead = true
  await expect(logWebSend({ tenantId: 't1', psid: 'p', body: 'x' })).resolves.toBeUndefined()

  throwOnRead = false
  writeChatLog.mockRejectedValueOnce(new Error('write failed'))
  await expect(logWebSend({ tenantId: 't1', psid: 'p', body: 'x' })).resolves.toBeUndefined()
})
