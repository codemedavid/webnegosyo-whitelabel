/**
 * @jest-environment node
 *
 * A transient menu failure must never wipe a chat cart. `loadStoreBundle`
 * builds the store with no dishes when the menu read fails; pricing the cart
 * against that store dropped every line and WROTE the emptied cart back (a
 * customer tapping View cart, or staff tools polling, lost their dishes).
 */

jest.mock('server-only', () => ({}))

const updates: unknown[] = []
let cartRow: { cart_data: unknown; cart_version: number } | null = null
let menuResult: unknown = null
let menuThrows = false

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {}
      query.select = () => query
      query.eq = () => query
      query.order = () => query
      query.limit = async () => ({ data: [], error: null })
      query.update = (patch: unknown) => { updates.push(patch); return query }
      query.maybeSingle = async () => {
        if (table === 'messenger_sessions') return { data: cartRow, error: null }
        if (table === 'tenants') return { data: { id: 't1', slug: 'karamotan', name: 'Karamotan Grill', domain: null }, error: null }
        return { data: null, error: null }
      }
      return query
    },
  }),
}))
jest.mock('@/lib/storefront/storefront-menu', () => ({
  getStorefrontMenu: async () => {
    if (menuThrows) throw new Error('menu read timed out')
    return menuResult
  },
}))

import { changeChatCart } from '@/lib/messenger/chat-cart-store'
import { loadStoreBundle } from '@/lib/messenger/load-store'
import { NOW, sampleStore } from './sample-store'

const CART = [{ itemId: 'drink-1', qty: 2, name: 'Iced Tea' }]

beforeEach(() => {
  updates.length = 0
  cartRow = { cart_data: CART, cart_version: 3 }
  menuResult = null
  menuThrows = false
  process.env.PLATFORM_ROOT_DOMAIN = 'webnegosyo.app'
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

it('a store whose menu did not load reads the cart as unreadable and never writes it', async () => {
  const store = { ...sampleStore(), items: [], categories: [], isMenuReady: false }

  expect(await changeChatCart({ sessionId: 's1', op: null, store })).toBeNull()
  expect(await changeChatCart({ sessionId: 's1', op: { kind: 'add', itemId: 'drink-1' }, store })).toBeNull()
  expect(updates).toEqual([])
})

it('a store with its menu still prices the cart (and writes nothing when nothing changed)', async () => {
  const view = await changeChatCart({ sessionId: 's1', op: null, store: { ...sampleStore(), isMenuReady: true } })

  expect(view?.priced.itemCount).toBe(2)
  expect(updates).toEqual([])
})

it('loadStoreBundle marks the store menu-less when the menu read fails or errors', async () => {
  menuThrows = true
  const failed = await loadStoreBundle('t1', NOW)
  expect(failed?.store).toMatchObject({ items: [], isMenuReady: false })

  menuThrows = false
  menuResult = { status: 'error', categories: [], menuItems: [] }
  const errored = await loadStoreBundle('t1', NOW)
  expect(errored?.store).toMatchObject({ isMenuReady: false })

  // And the cart those stores reach is left alone.
  expect(await changeChatCart({ sessionId: 's1', op: null, store: errored!.store! })).toBeNull()
  expect(updates).toEqual([])
})

it('loadStoreBundle marks a loaded menu ready', async () => {
  menuResult = { status: 'ready', categories: [], menuItems: [] }
  expect((await loadStoreBundle('t1', NOW))?.store).toMatchObject({ isMenuReady: true })
})
