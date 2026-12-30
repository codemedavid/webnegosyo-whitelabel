/**
 * @jest-environment node
 *
 * POST /api/inventory/movement — a staff grant has to hold at the door.
 *
 * The route authorized on ROLE alone: `role === 'admin' && tenant_id matches`.
 * In this codebase every staff member of a tenant is `role='admin'` — that was
 * the deliberate choice recorded in the staff-management work, because a new
 * role string would have had to be taught to every existing admin check — and
 * per-feature reach lives in `app_users.permissions` instead.
 *
 * So a cashier holding only the `pos` grant passed this check. The web sidebar
 * hides inventory from them and the merchant app does not register the tab, but
 * neither of those is a boundary: both are UI, and this route is reachable with
 * the access token the app already holds. A cashier could receive stock, record
 * waste, and enter a stocktake — the last of which rewrites the shelf figure and
 * shows up in the daily report as someone else's shrinkage.
 *
 * The permission checked is `inventory` (Phase 0d: carved out of `menu`, which
 * keeps recipes and the ingredient list), the same key that gates the
 * inventory tab and the web sidebar entry, so the door and the UI agree.
 */

import { NextRequest } from 'next/server'

import { POST } from '@/app/api/inventory/movement/route'

const recordStockMovementWith = jest.fn(() =>
  Promise.resolve({ movement: { id: 'mv1' }, item: { id: 'i1' } }),
)

jest.mock('@/lib/inventory/stock-service', () => ({
  recordStockMovementWith: (...args: unknown[]) => recordStockMovementWith(...(args as [])),
}))

const rateLimit = jest.fn()
jest.mock('@/lib/distributed-rate-limit', () => ({
  checkRateLimit: (...args: unknown[]) => rateLimit(...args),
}))

const TENANT = 'tenant-1'

interface AppUserRow {
  role: string
  tenant_id: string | null
  permissions?: string[] | null
  is_owner?: boolean | null
}

let appUser: AppUserRow | null = null

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        single: async () =>
          table === 'app_users'
            ? { data: appUser, error: null }
            : { data: { inventory_enabled: true }, error: null },
      }
      chain.maybeSingle = chain.single
      return chain
    },
  }),
}))

function movementRequest(extra: Record<string, unknown> = {}): NextRequest {
  return new NextRequest('http://localhost/api/inventory/movement', {
    method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: JSON.stringify({
      tenantId: TENANT,
      inventory_item_id: 'item-1',
      reason: 'stocktake',
      quantity: 900,
      unit_id: 'unit-1',
      ...extra,
    }),
  })
}

async function post(user: AppUserRow | null, extra: Record<string, unknown> = {}) {
  appUser = user
  recordStockMovementWith.mockClear()
  rateLimit.mockReset()
  rateLimit.mockResolvedValue({ allowed: true, remaining: 10, retryAfterSec: 30 })
  return POST(movementRequest(extra))
}

describe('POST /api/inventory/movement — which branch the stock moves at', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }

  test('forwards the branch the caller chose', async () => {
    // The route built its input object without `outlet_id` at all, so the
    // choice was silently dropped. `resolveMovementBranch` is what makes
    // accepting it safe — a manager naming somebody else-s shop is refused —
    // and a store-wide owner receiving a delivery into North is an ordinary
    // thing to do. Without this an owner could only ever record into the
    // unbranched pool, so their deliveries and their manager-s piled up in two
    // different places for the same physical shelf.
    await post(OWNER as never, { outletId: 'outlet-north' })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ outlet_id: 'outlet-north' }),
      expect.anything(),
    )
  })

  test('sends nothing when no branch was named, leaving the service to decide', async () => {
    await post(OWNER as never)

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ outlet_id: undefined }),
      expect.anything(),
    )
  })

  test('ignores a branch that is not a string rather than passing it on', async () => {
    await post(OWNER as never, { outletId: { id: 'outlet-north' } })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ outlet_id: undefined }),
      expect.anything(),
    )
  })
})

describe('POST /api/inventory/movement — who may move stock', () => {
  test('refuses a staff member who does not hold the inventory grant', async () => {
    // Arrange — a cashier. Same role as the owner; only the grants differ.
    const response = await post({
      role: 'admin',
      tenant_id: TENANT,
      permissions: ['pos', 'orders'],
      is_owner: false,
    })

    // Assert — and, critically, nothing was written.
    expect(response.status).toBe(403)
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })

  test('admits a staff member who holds the inventory grant', async () => {
    const response = await post({
      role: 'admin',
      tenant_id: TENANT,
      permissions: ['inventory'],
      is_owner: false,
    })

    expect(response.status).toBe(200)
    expect(recordStockMovementWith).toHaveBeenCalled()
  })

  test('refuses a menu-only account, saying which grant to ask for', async () => {
    // `menu` keeps recipes and the ingredient list; it no longer records stock.
    const response = await post({
      role: 'admin',
      tenant_id: TENANT,
      permissions: ['menu'],
      is_owner: false,
    })

    expect(response.status).toBe(403)
    expect((await response.json()).error).toMatch(/Inventory permission/)
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })

  test('admits the owner regardless of the grants on their row', async () => {
    // An owner's reach does not depend on the permission array.
    const response = await post({
      role: 'admin',
      tenant_id: TENANT,
      permissions: [],
      is_owner: true,
    })

    expect(response.status).toBe(200)
  })

  test('admits a legacy admin whose permissions were never set', async () => {
    // `permissions: null` predates staff management and means full access.
    // Treating it as "no grants" would lock every pre-existing merchant out of
    // their own inventory.
    const response = await post({
      role: 'admin',
      tenant_id: TENANT,
      permissions: null,
      is_owner: false,
    })

    expect(response.status).toBe(200)
  })

  test('admits a superadmin', async () => {
    const response = await post({ role: 'superadmin', tenant_id: null, permissions: [] })

    expect(response.status).toBe(200)
  })

  test('still refuses an admin of another tenant', async () => {
    // The pre-existing boundary must survive the new one.
    const response = await post({
      role: 'admin',
      tenant_id: 'someone-else',
      permissions: ['inventory'],
      is_owner: true,
    })

    expect(response.status).toBe(403)
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })

  test('refuses a caller with no app_users row at all', async () => {
    const response = await post(null)

    expect(response.status).toBe(403)
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })
})

describe('POST /api/inventory/movement — filing a count under its session', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }

  test('forwards the count session a stocktake belongs to', async () => {
    // Without this the phone can open and close a count but every entry made
    // during it arrives untagged, so a fully counted shelf reports as
    // completely uncounted — worse than having no session at all, because the
    // report would then actively assert that nobody looked.
    await post(OWNER as never, { inventory_count_id: 'count-1' })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ inventory_count_id: 'count-1' }),
      expect.anything(),
    )
  })

  test('ignores a session id that is not a string rather than passing it on', async () => {
    await post(OWNER as never, { inventory_count_id: { id: 'count-1' } })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ inventory_count_id: undefined }),
      expect.anything(),
    )
  })

  test('hands a delivery that names a count straight to the layer that refuses it', async () => {
    // NOT asserted as a 400 here, though that is what the merchant gets: the
    // refusal lives in `stockMovementInputSchema`, which this suite mocks away,
    // so a 400 could only be produced by adding a fourth copy of the rule at
    // the door. What this pins is that the route does not quietly DROP the
    // pairing — silently stripping it would turn a client bug into a movement
    // that looks accepted and a count that never grew.
    //
    // The refusal itself is pinned against the real schema in
    // tests/unit/inventory-count-attach.test.ts ("refuses a delivery that names
    // a count session"), and again by the database trigger in migration
    // 20260812120000.
    await post(OWNER as never, { reason: 'receive', inventory_count_id: 'count-1' })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ reason: 'receive', inventory_count_id: 'count-1' }),
      expect.anything(),
    )
  })
})

describe('POST /api/inventory/movement — the identity it already resolved', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }

  test('hands the service the user it authorized, so it need not ask again', () => {
    // `auth.getUser()` verifies the JWT against the auth server — a round trip,
    // not a local decode. The service made two more of them and re-read
    // app_users, all before writing, which is most of the spinner on the phone.
    return post(OWNER as never).then(() => {
      expect(recordStockMovementWith).toHaveBeenCalledWith(
        expect.anything(),
        TENANT,
        expect.anything(),
        expect.objectContaining({ userId: 'u1' }),
      )
    })
  })

  test('hands it a scope resolved from app_users, never from the request', () => {
    // The security property: a phone naming a branch is still bounded by what
    // the SERVER read about that account.
    return post({ ...OWNER, is_owner: false, outlet_id: 'outlet-north' } as never).then(() => {
      expect(recordStockMovementWith).toHaveBeenCalledWith(
        expect.anything(),
        TENANT,
        expect.anything(),
        expect.objectContaining({ scope: { kind: 'branch', outletId: 'outlet-north' } }),
      )
    })
  })
})

describe('POST /api/inventory/movement — retries and the audit trail', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }

  test('forwards the save attempt key so a retried save is recorded once', async () => {
    await post(OWNER as never, { clientRequestId: '88888888-8888-4888-8888-888888888888' })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ client_request_id: '88888888-8888-4888-8888-888888888888' }),
      expect.anything(),
    )
  })

  test('marks the movement as recorded from the merchant app', async () => {
    await post(OWNER as never)

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.anything(),
      expect.objectContaining({ source: 'merchant_app' }),
    )
  })
})

describe('POST /api/inventory/movement — delivery price from the phone', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }

  test('forwards the price per unit a delivery was bought at', async () => {
    // Without it a delivery recorded on the phone never moves the moving-average
    // cost, so the stock value and every dish cost drift from what was paid.
    await post(OWNER as never, { unit_cost: 52.5 })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ unit_cost: 52.5 }),
      expect.anything(),
    )
  })

  test('leaves the cost unchanged when the phone sends none or garbage', async () => {
    // Omitted means "unchanged", never "free".
    await post(OWNER as never, { unit_cost: 'cheap' })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ unit_cost: undefined }),
      expect.anything(),
    )
  })
})

describe('POST /api/inventory/movement — a delivery price needs costs (Phase 0d review H1)', () => {
  const CLERK = { role: 'admin', tenant_id: TENANT, permissions: ['inventory'], is_owner: false }
  const BUYER = { role: 'admin', tenant_id: TENANT, permissions: ['inventory', 'costs'], is_owner: false }

  test('drops the price from a clerk without costs: a priced receive rewrites the ingredient cost', async () => {
    // 1 g at ₱9,999 on an empty shelf would set the ingredient's cost outright,
    // and every dish cost and sale cost after it.
    await post(CLERK as never, { reason: 'receive', unit_cost: 9999 })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ unit_cost: undefined }),
      expect.anything(),
    )
  })

  test('keeps the price for an account holding costs', async () => {
    await post(BUYER as never, { reason: 'receive', unit_cost: 52.5 })

    expect(recordStockMovementWith).toHaveBeenCalledWith(
      expect.anything(),
      TENANT,
      expect.objectContaining({ unit_cost: 52.5 }),
      expect.anything(),
    )
  })

  test('never hands a clerk without costs the cost the ledger froze', async () => {
    recordStockMovementWith.mockImplementationOnce(() =>
      Promise.resolve({ movement: { id: 'mv1', unit_cost: 0.33 }, item: { id: 'i1', unit_cost: 0.33 } } as never),
    )
    appUser = CLERK as never
    const response = await POST(movementRequest({ reason: 'waste', quantity: 5 }))
    const body = await response.json()

    expect(body.movement).not.toHaveProperty('unit_cost')
    expect(body.item).not.toHaveProperty('unit_cost')
  })
})


describe('POST /api/inventory/movement — what a failure tells the caller', () => {
  const OWNER = { role: 'admin', tenant_id: TENANT, permissions: null, is_owner: true }
  const secret = 'duplicate key value violates unique constraint "stock_movements_pkey" (db-host-7)'

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => jest.restoreAllMocks())

  test('never echoes a database error, and logs it server-side', async () => {
    recordStockMovementWith.mockRejectedValueOnce({ message: secret, code: '23505' } as never)
    const response = await post(OWNER as never)
    const body = await response.json()
    expect(response.status).toBe(500)
    expect(JSON.stringify(body)).not.toContain('stock_movements_pkey')
    expect(body.error).toMatch(/could not be recorded/i)
    expect(console.error).toHaveBeenCalled()
  })

  test('never echoes the text of an unexpected Error', async () => {
    recordStockMovementWith.mockRejectedValueOnce(new Error(secret) as never)
    const response = await post(OWNER as never)
    expect(JSON.stringify(await response.json())).not.toContain('db-host-7')
  })

  test('still tells the merchant the two refusals written for them', async () => {
    recordStockMovementWith.mockRejectedValueOnce(new Error('The movement unit could not be resolved for this ingredient') as never)
    const response = await post(OWNER as never)
    expect(response.status).toBe(400)
    expect((await response.json()).error).toBe('The movement unit could not be resolved for this ingredient')
  })

  test('answers 429 per person once the allowance is spent, before any write', async () => {
    appUser = OWNER as never
    recordStockMovementWith.mockClear()
    rateLimit.mockReset()
    rateLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterSec: 9 })
    const response = await POST(movementRequest())
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('9')
    expect(rateLimit.mock.calls[0][0]).toBe('inventory-movement:u1')
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })
})

describe('prep batches go through the inventory gate as one operation', () => {
  test('a cashier cannot preview or post a batch', async () => {
    const response = await post({ role: 'admin', tenant_id: TENANT, permissions: ['pos'] },
      { reason: 'prep_batch', unit_id: undefined })
    expect(response.status).toBe(403)
    expect(recordStockMovementWith).not.toHaveBeenCalled()
  })

  test('even an owner cannot post an individual prep leg', async () => {
    for (const reason of ['prep_in', 'prep_out']) {
      const response = await post({ role: 'admin', tenant_id: TENANT, is_owner: true }, { reason })
      expect(response.status).toBe(400)
      expect(recordStockMovementWith).not.toHaveBeenCalled()
    }
  })
})
