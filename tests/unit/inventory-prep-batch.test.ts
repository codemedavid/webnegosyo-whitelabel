import { fakeSupabaseTables } from '../fixtures/fake-supabase-tables'
import { runPrepBatch } from '@/lib/inventory/prep-batch'
import { notifyStockLevelChanges } from '@/lib/inventory/stock-service'
import { invalidateStockCeilings } from '@/lib/inventory/ceilings-cache'

jest.mock('@/lib/inventory/stock-service', () => ({ notifyStockLevelChanges: jest.fn() }))
jest.mock('@/lib/inventory/ceilings-cache', () => ({ invalidateStockCeilings: jest.fn() }))

const uuid = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`
const [store, branch, brew, coffee, water, grams, requestId] = [1,2,3,4,5,6,7].map(uuid)
const scope = { kind: 'branch' as const, outletId: branch }
const request = { inventory_item_id: brew, quantity: 800, outletId: null }
const plan = {
  item: brew, outlet: branch, quantity: 800, unit: 'g', unitId: grams,
  inputs: [
    { id: coffee, name: 'Ground Coffee', unitId: grams, unit: 'g', quantity: 120 },
    { id: water, name: 'Water', unitId: grams, unit: 'g', quantity: 900 },
  ],
}

function fixture() {
  const items = [brew, coffee, water]
  const { client } = fakeSupabaseTables({
    inventory_items: items.map(id => ({ id, tenant_id: store, current_qty: 5000 })),
    inventory_stock: items.map((id, i) => ({
      tenant_id: store, outlet_id: branch, inventory_item_id: id, current_qty: [800, 880, 100][i],
    })),
  })
  const rpc = jest.fn()
  return { client: Object.assign(client, { rpc }) as unknown as Parameters<typeof runPrepBatch>[0], rpc }
}

beforeEach(() => jest.clearAllMocks())

it('pins preview to the account branch, refreshes the right balances and rechecks all affected dishes once', async () => {
  const { client, rpc } = fixture()
  rpc.mockResolvedValueOnce({ data: plan }).mockResolvedValueOnce({ data: { recorded: true } })
    .mockResolvedValueOnce({ data: { recorded: true, retry: true } })
  expect(await runPrepBatch(client, store, scope, request)).toEqual({ plan })
  expect(rpc).toHaveBeenCalledWith('inventory_prep_batch', expect.objectContaining({
    p_outlet: branch, p_request_id: null, p_expected: null,
  }))
  expect(notifyStockLevelChanges).not.toHaveBeenCalled()
  const confirm = { ...request, requestId, expected: plan }
  expect(await runPrepBatch(client, store, scope, confirm)).toEqual({ balances: { [brew]: 800, [coffee]: 880, [water]: 100 } })
  await runPrepBatch(client, store, scope, confirm)
  expect(invalidateStockCeilings).toHaveBeenCalledWith(store)
  expect(notifyStockLevelChanges).toHaveBeenCalledTimes(1)
  expect(notifyStockLevelChanges).toHaveBeenCalledWith(store, expect.any(Array),
    new Map([[coffee, -120], [water, -900], [brew, 800]]), branch)
})

it('does not turn partial confirmations or a cross-branch submission into stock changes', async () => {
  const { client, rpc } = fixture()
  expect(await runPrepBatch(client, store, scope, { ...request, requestId })).toHaveProperty('error')
  await expect(runPrepBatch(client, store, scope, { ...request, outletId: uuid(9) })).rejects.toThrow(/own branch/)
  expect(rpc).not.toHaveBeenCalled()
})
