/**
 * @jest-environment node
 *
 * The customer's Confirm tap on a chat order rings the store's phones with the
 * normal "New Order!" push (owner, 2026-11-16: "when customer confirmed their
 * order on the messenger we don't get notifications"). Only the tap that
 * actually moved it pending → confirmed rings; a repeat tap or staff having
 * confirmed it first does not.
 */
jest.mock('server-only', () => ({}))

const ORDER_ID = '0b0c9d3c-2222-4000-8000-000000000002'
const TENANT = 't1'
const PSID = '24000000000000001'

interface Answer { data: unknown; error: unknown }
/** Per table: the answers its queries give, in order (the last one repeats). */
let script: Record<string, Answer[]> = {}
const calls: Array<{ table: string; op: string; args: unknown[] }> = []

function answerFor(table: string): Answer {
  const queue = script[table] ?? [{ data: null, error: null }]
  return queue.length > 1 ? (queue.shift() as Answer) : queue[0]
}

function chain(table: string) {
  let answer: Answer | null = null
  const take = () => (answer ??= answerFor(table))
  const query: Record<string, unknown> = {}
  for (const op of ['select', 'update', 'upsert', 'delete', 'eq', 'in', 'is', 'not', 'or', 'order', 'limit', 'gte', 'neq']) {
    query[op] = (...args: unknown[]) => { calls.push({ table, op, args }); return query }
  }
  query.maybeSingle = async () => take()
  query.single = async () => take()
  query.then = (resolve: (value: Answer) => void, reject: (error: unknown) => void) => Promise.resolve(take()).then(resolve, reject)
  return query
}

jest.mock('@/lib/messenger/service-db', () => ({ messengerDb: () => ({ from: (table: string) => chain(table) }) }))
const rings: unknown[] = []
jest.mock('@/lib/push/new-order-ring', () => ({ ringNewOrder: async (input: unknown) => { rings.push(input); return { outcome: 'sent', sent: 1, refused: 0 } } }))

import { applyChatOrderTap } from '@/lib/messenger/chat-order-deps'

const orderRow = (status: string) => ({
  id: ORDER_ID, tenant_id: TENANT, status, daily_number: 7, order_type: 'pickup', order_type_id: null, total: 250, payment_status: 'pending',
  source: 'pos', item_count: 2, delivery_fee: 0, service_charge_amount: 0, discount_total: 0,
  customer_data: { messenger_psid: PSID, messenger_session_id: '0b0c9d3c-1111-4000-8000-000000000001' }, revision_number: 0,
})

beforeEach(() => {
  rings.length = 0
  calls.length = 0
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

const tap = { verb: 'order_ok' as const, orderId: ORDER_ID, revision: 0 }

it('the Confirm that moves the order to confirmed rings once, marked as Messenger', async () => {
  script = {
    orders: [{ data: orderRow('pending'), error: null }, { data: [{ id: ORDER_ID }], error: null }],
    messenger_chat_orders: [{ data: { order_id: ORDER_ID, payment_method_id: null, state: 'waiting' }, error: null }],
    messenger_order_updates: [{ data: [{ order_id: ORDER_ID }], error: null }],
    payment_methods: [{ data: [], error: null }],
  }
  const result = await applyChatOrderTap({ tenantId: TENANT, psid: PSID, tap, now: new Date() })
  expect(result.kind).toBe('confirmed')
  expect(rings).toEqual([{ orderId: ORDER_ID, tenantId: TENANT, via: 'messenger' }])
})

it('staff confirmed it a moment earlier: no ring from the tap', async () => {
  script = {
    orders: [{ data: orderRow('pending'), error: null }, { data: [], error: null }, { data: orderRow('confirmed'), error: null }],
    messenger_chat_orders: [{ data: { order_id: ORDER_ID, payment_method_id: null, state: 'waiting' }, error: null }],
    messenger_order_updates: [{ data: [], error: null }],
    payment_methods: [{ data: [], error: null }],
  }
  const result = await applyChatOrderTap({ tenantId: TENANT, psid: PSID, tap, now: new Date() })
  expect(result.kind).toBe('already')
  expect(rings).toEqual([])
})

it('a second Confirm on an order already confirmed: no ring', async () => {
  script = {
    orders: [{ data: orderRow('confirmed'), error: null }],
    messenger_chat_orders: [{ data: { order_id: ORDER_ID, payment_method_id: null, state: 'confirmed' }, error: null }],
    payment_methods: [{ data: [], error: null }],
  }
  const result = await applyChatOrderTap({ tenantId: TENANT, psid: PSID, tap, now: new Date() })
  expect(result.kind).toBe('already')
  expect(rings).toEqual([])
})
