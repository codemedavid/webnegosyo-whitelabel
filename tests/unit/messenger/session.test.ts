jest.mock('server-only', () => ({}))

const upserts: Array<{ row: Record<string, unknown>; onConflict: string }> = []
const updates: Array<{ row: Record<string, unknown>; filter: string }> = []
let replies: Array<{ data: unknown; error: unknown }> = []
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const query = {
        upsert: (row: Record<string, unknown>, options: { onConflict: string }) => { upserts.push({ row, onConflict: options.onConflict }); return query },
        select: () => query,
        single: async () => replies.shift(),
        update: (row: Record<string, unknown>) => {
          const update = { eq: () => update, or: async (filter: string) => { updates.push({ row, filter }); return { error: null } } }
          return update
        },
      }
      return query
    },
  }),
}))

import { touchSession } from '@/lib/messenger/session'

const input = { tenantId: 't1', pageId: 'page', psid: '24000000000000001', now: new Date('2026-11-10T00:00:00Z'), inboundAt: new Date('2026-11-10T00:00:00Z') }

beforeEach(() => { upserts.length = 0; updates.length = 0; jest.spyOn(console, 'error').mockImplementation(() => {}) })

it('keys the session on (store, psid) and stamps the 24h window', async () => {
  replies = [{ data: { id: 's1', bot_paused_until: '2026-11-10T01:00:00Z' }, error: null }]
  expect(await touchSession(input)).toEqual({ id: 's1', botPausedUntil: new Date('2026-11-10T01:00:00Z'), firstName: null, profileFetchedAt: null })
  expect(upserts[0]).toMatchObject({ onConflict: 'tenant_id,psid', row: { page_id: 'page', last_inbound_at: '2026-11-10T00:00:00.000Z' } })
})

it('reads the stored Messenger profile with the session', async () => {
  replies = [{ data: { id: 's1', bot_paused_until: null, first_name: 'Juan', profile_fetched_at: '2026-11-01T00:00:00Z', cart_data: [] }, error: null }]
  expect(await touchSession(input)).toEqual({ id: 's1', botPausedUntil: null, firstName: 'Juan', profileFetchedAt: new Date('2026-11-01T00:00:00Z') })
})

it('before the migration (no new columns) it falls back to the old psid-keyed write', async () => {
  replies = [{ data: null, error: { code: '42703', message: 'column page_id does not exist' } }, { data: { id: 's-old', tenant_id: 't1' }, error: null }]
  expect(await touchSession(input)).toEqual({ id: 's-old', botPausedUntil: null, firstName: null, profileFetchedAt: null })
  expect(upserts[1]).toMatchObject({ onConflict: 'psid', row: { psid: input.psid, tenant_id: 't1', state: 'menu' } })
})

it('any other failure: no session (the reply still goes out, without a link token)', async () => {
  replies = [{ data: null, error: { code: '23505', message: 'duplicate' } }]
  expect(await touchSession(input)).toBeNull()
  expect(upserts).toHaveLength(1)
})

it("stamps Meta's event time, not when we got to it", async () => {
  replies = [{ data: { id: 's1', bot_paused_until: null }, error: null }]
  await touchSession({ ...input, inboundAt: new Date('2026-11-09T23:59:30Z') })
  expect(upserts[0].row).toMatchObject({ last_inbound_at: '2026-11-09T23:59:30.000Z' })
  expect(updates).toEqual([])
})

it('a late event (retried minutes later) only moves the window forward', async () => {
  replies = [{ data: { id: 's1', bot_paused_until: null }, error: null }]
  await touchSession({ ...input, inboundAt: new Date('2026-11-09T23:40:00Z') })
  expect(upserts[0].row).not.toHaveProperty('last_inbound_at')
  expect(updates).toEqual([{ row: { last_inbound_at: '2026-11-09T23:40:00.000Z' }, filter: 'last_inbound_at.is.null,last_inbound_at.lt."2026-11-09T23:40:00.000Z"' }])
})

it('a staff echo never opens the window', async () => {
  replies = [{ data: { id: 's1', bot_paused_until: null }, error: null }]
  await touchSession({ ...input, inboundAt: null })
  expect(upserts[0].row).not.toHaveProperty('last_inbound_at')
})
