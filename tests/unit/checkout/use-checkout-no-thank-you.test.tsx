/**
 * "No thank-you page" (`confirmation_redirect = 'off'`, owner 2026-11-12).
 *
 * The Complete Order button keeps loading until the order is SAVED, then the
 * checkout replaces itself with tracking — the thank-you page never renders.
 * Before this, "Skip it" still flashed the thank-you page while the order
 * saved, and a failed save left the customer on "Order placed!" with an empty
 * cart. Now a refused/failed save keeps them on the checkout WITH their cart.
 *
 * Renders the real hook (same harness as use-checkout-submit.test.tsx).
 */
import { act, renderHook } from '@testing-library/react'
import type { CheckoutConfig } from '@/lib/checkout/checkout-config'
import type { CartItem, CustomerFormField, OrderType, PaymentMethod, Tenant } from '@/types/database'

const LINE = {
  id: 'l1',
  menu_item: { id: 'm1', name: 'Adobo', price: 100 },
  selected_addons: [],
  quantity: 2,
  subtotal: 200,
} as unknown as CartItem

const cartState = { items: [LINE] as CartItem[], total: 200 }
const NO_ITEMS: CartItem[] = []
// Empties the cart the way the real one does, so the hook sees an empty cart next render.
const clearCart = jest.fn(() => {
  cartState.items = NO_ITEMS
  cartState.total = 0
})
const NO_BUNDLES: never[] = []

jest.mock('@/hooks/useCart', () => ({
  useCart: () => ({
    isHydrated: true,
    items: cartState.items,
    bundleItems: NO_BUNDLES,
    total: cartState.total,
    clearCart,
    orderType: 'pickup',
    setOrderType: jest.fn(),
    messengerPsid: null,
  }),
}))

const ROUTER = { push: jest.fn(), replace: jest.fn(), back: jest.fn() }
const SEARCH_PARAMS = new URLSearchParams()
jest.mock('next/navigation', () => ({
  useRouter: () => ROUTER,
  useSearchParams: () => SEARCH_PARAMS,
  usePathname: () => '/acme/checkout',
}))

jest.mock('@/lib/outlets/outlets-client', () => ({ fetchActiveOutlets: async () => [] }))
jest.mock('@/app/actions/orders', () => ({ createOrderAction: jest.fn() }))
jest.mock('@/app/actions/vouchers', () => ({ validateVoucherAction: jest.fn() }))
jest.mock('@/app/actions/checkout-stock', () => ({ preflightCheckoutStockAction: jest.fn() }))
jest.mock('@/app/actions/presell-checkout', () => ({ preflightPresellAction: jest.fn() }))
jest.mock('@/app/actions/analytics', () => ({ trackAnalyticsEventAction: jest.fn() }))
jest.mock('@/app/actions/lalamove', () => ({ createQuotationAction: jest.fn() }))
jest.mock('@/app/actions/delivery', () => ({ calculateDistanceDeliveryFeeAction: jest.fn() }))
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }))

const tenantWith = (extra: Record<string, unknown> = {}): Tenant =>
  ({
    id: 'tenant-1',
    slug: 'acme',
    name: 'Acme',
    enable_order_management: true,
    order_backend: 'platform',
    facebook_page_id: 'fb-page-row',
    messenger_username: null,
    messenger_page_id: null,
    messenger_redirect_mode: 'prefill',
    confirmation_redirect: 'off',
    confirmation_redirect_seconds: 5,
    ...extra,
  }) as unknown as Tenant

const CASH = { id: 'cash', name: 'Cash', details: null, qr_code_url: null } as unknown as PaymentMethod
const field = (fieldName: string): CustomerFormField =>
  ({ id: `pickup-${fieldName}`, order_type_id: 'pickup', field_name: fieldName, field_label: fieldName, field_type: 'text' }) as unknown as CustomerFormField

const configWith = (pickup: Partial<OrderType> = {}): CheckoutConfig => ({
  orderTypes: [{ id: 'pickup', type: 'pickup', name: 'Pickup', ...pickup } as unknown as OrderType],
  formFieldsByOrderType: { pickup: [field('customer_name')] },
  paymentMethodsByOrderType: { pickup: [CASH] },
  outlets: null,
  facebookPageId: 'acme.page',
})

import { useCheckout } from '@/hooks/useCheckout'
import { createOrderAction } from '@/app/actions/orders'
import { preflightCheckoutStockAction } from '@/app/actions/checkout-stock'
import { toast } from 'sonner'
import { ACTIVE_ORDERS_STORAGE_PREFIX } from '@/lib/checkout/active-orders-storage'

type OrderReply = Awaited<ReturnType<typeof createOrderAction>>
const SAVED = { success: true, data: { id: 'order-77' }, orderToken: 'order-token', trackingToken: 'track+token' } as unknown as OrderReply
const TRACKING = '/acme/order/order-77?t=track%2Btoken'

beforeEach(() => {
  jest.clearAllMocks()
  window.localStorage.clear()
  cartState.items = [LINE]
  cartState.total = 200
  global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch
  jest.mocked(preflightCheckoutStockAction).mockResolvedValue({ ok: true })
  jest.mocked(createOrderAction).mockResolvedValue(SAVED)
})

async function mountAndFill(tenant: Tenant, config: CheckoutConfig) {
  const hook = renderHook(() => useCheckout({ tenantSlug: 'acme', initialTenant: tenant, config }))
  await act(async () => {
    hook.result.current.setCustomerData({ customer_name: 'Juan' })
  })
  return hook
}

async function submit(tenant: Tenant = tenantWith(), config: CheckoutConfig = configWith()) {
  const hook = await mountAndFill(tenant, config)
  await act(async () => {
    await hook.result.current.handleCheckout()
  })
  return hook
}

describe('thank-you page off — a saved order', () => {
  it('goes straight to tracking without ever showing the thank-you page', async () => {
    const { result } = await submit()

    expect(createOrderAction).toHaveBeenCalledTimes(1)
    expect(ROUTER.replace).toHaveBeenCalledTimes(1)
    expect(ROUTER.replace).toHaveBeenCalledWith(TRACKING)
    expect(result.current.checkoutComplete).toBe(false)
    expect(result.current.completedOrderData).toBeNull()
    expect(toast.success).toHaveBeenCalledWith('Order placed! 🎉')
  })

  it('keeps the button loading and the cart on screen while tracking opens', async () => {
    const { result } = await submit()

    // The real cart is emptied (the order is placed)…
    expect(clearCart).toHaveBeenCalledTimes(1)
    expect(cartState.items).toHaveLength(0)
    // …but the page keeps showing what was ordered, and the button keeps spinning.
    expect(result.current.items).toEqual([LINE])
    expect(result.current.total).toBe(200)
    expect(result.current.isProcessing).toBe(true)
    // The cart-empty guard never sends the customer back to the menu.
    expect(ROUTER.push).not.toHaveBeenCalled()
  })

  it('remembers the order for the menu’s “your order” banner', async () => {
    await submit()

    expect(window.localStorage.getItem(`${ACTIVE_ORDERS_STORAGE_PREFIX}acme`)).toContain('order-77')
  })
})

describe('thank-you page off — while the order is saving', () => {
  it('shows nothing but the loading button: no thank-you page, cart untouched', async () => {
    let finish: (reply: OrderReply) => void = () => {}
    jest.mocked(createOrderAction).mockReturnValue(new Promise<OrderReply>((resolve) => { finish = resolve }))
    const hook = await mountAndFill(tenantWith(), configWith())

    let submitting: Promise<void> = Promise.resolve()
    await act(async () => {
      submitting = hook.result.current.handleCheckout()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(createOrderAction).toHaveBeenCalledTimes(1)
    expect(hook.result.current.isProcessing).toBe(true)
    expect(hook.result.current.checkoutComplete).toBe(false)
    expect(clearCart).not.toHaveBeenCalled()
    expect(ROUTER.replace).not.toHaveBeenCalled()

    await act(async () => {
      finish(SAVED)
      await submitting
    })
    expect(ROUTER.replace).toHaveBeenCalledWith(TRACKING)
  })
})

describe('thank-you page off — an order that did not save', () => {
  it('a refusal keeps the customer on the checkout with their cart and the store’s sentence', async () => {
    jest.mocked(createOrderAction).mockResolvedValue({ success: false, refused: true, error: 'Adobo just sold out.' } as unknown as OrderReply)
    const { result } = await submit()

    expect(createOrderAction).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Adobo just sold out.', { duration: 12000 })
    expect(clearCart).not.toHaveBeenCalled()
    expect(result.current.checkoutComplete).toBe(false)
    expect(result.current.isProcessing).toBe(false)
    expect(ROUTER.replace).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a failure (every retry) says the cart is still there, and a second tap reuses the same order id', async () => {
    jest.mocked(createOrderAction).mockResolvedValue({ success: false, error: 'network' } as unknown as OrderReply)
    const hook = await submit()

    expect(createOrderAction).toHaveBeenCalledTimes(3)
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not confirm.*Your cart is still here/), { duration: 12000 })
    expect(clearCart).not.toHaveBeenCalled()
    expect(hook.result.current.isProcessing).toBe(false)

    jest.mocked(createOrderAction).mockResolvedValue(SAVED)
    await act(async () => {
      await hook.result.current.handleCheckout()
    })
    const ids = jest.mocked(createOrderAction).mock.calls.map((call) => (call as unknown[])[16])
    expect(new Set(ids).size).toBe(1)
    expect(ROUTER.replace).toHaveBeenCalledWith(TRACKING)
  }, 15000)
})

describe('thank-you page off — where the thank-you page still shows', () => {
  it('saved without a tracking link: the thank-you page says it went through', async () => {
    jest.mocked(createOrderAction).mockResolvedValue({ success: true, data: { id: 'order-77' } } as unknown as OrderReply)
    const { result } = await submit()

    expect(result.current.checkoutComplete).toBe(true)
    expect(clearCart).toHaveBeenCalledTimes(1)
    expect(ROUTER.replace).not.toHaveBeenCalled()
  })

  it('a Messenger order keeps the thank-you page (the customer sends the order from it)', async () => {
    const { result } = await submit(tenantWith(), configWith({ messenger_enabled: true }))

    expect(result.current.checkoutComplete).toBe(true)
    expect(result.current.completedOrderData?.messengerUrl).toMatch(/^https:\/\/m\.me\/acme\.page/)
  })

  it('a store without order management keeps the thank-you page (nothing is saved)', async () => {
    const { result } = await submit(tenantWith({ enable_order_management: false }))

    expect(createOrderAction).not.toHaveBeenCalled()
    expect(result.current.checkoutComplete).toBe(true)
  })

  it('“Show it briefly” (instant) is unchanged: thank-you page first, save behind it', async () => {
    const { result } = await submit(tenantWith({ confirmation_redirect: 'instant' }))

    expect(result.current.checkoutComplete).toBe(true)
    expect(clearCart).toHaveBeenCalledTimes(1)
  })
})
