import fs from 'fs'
import path from 'path'
import { resolveHandoffOrderType } from '@/lib/checkout/placed-order-type'
import { isMessengerEnabledForOrderType, isMessengerRedirectEnabledForOrderType } from '@/lib/messenger-availability'

const DINE_IN = { id: 'ot-dine', type: 'dine_in', messenger_enabled: true }
const DELIVERY = { id: 'ot-delivery', type: 'delivery', messenger_enabled: false }
const ORDER_TYPES = [DINE_IN, DELIVERY]

describe('resolveHandoffOrderType', () => {
  it('follows the live selection while the customer is still checking out', () => {
    expect(
      resolveHandoffOrderType({ isCheckoutComplete: false, placedOrderTypeId: null, selectedOrderType: DELIVERY, orderTypes: ORDER_TYPES }),
    ).toBe(DELIVERY)
  })

  it('keeps the placed order type after clearCart() emptied the selection', () => {
    // The production defect: after "Order placed" the cart's order type is
    // null, so Messenger read as off and the customer was never sent there.
    const placed = resolveHandoffOrderType({
      isCheckoutComplete: true,
      placedOrderTypeId: DINE_IN.id,
      selectedOrderType: undefined,
      orderTypes: ORDER_TYPES,
    })
    expect(placed).toBe(DINE_IN)
    expect(isMessengerEnabledForOrderType(placed)).toBe(true)
    expect(isMessengerRedirectEnabledForOrderType({ messenger_redirect_enabled: true }, placed)).toBe(true)
  })

  it('without the fix the cleared selection turns Messenger off (the bug)', () => {
    expect(isMessengerEnabledForOrderType(undefined)).toBe(false)
  })

  it('the placed type wins over whatever the selection became afterwards', () => {
    expect(
      resolveHandoffOrderType({ isCheckoutComplete: true, placedOrderTypeId: DINE_IN.id, selectedOrderType: DELIVERY, orderTypes: ORDER_TYPES }),
    ).toBe(DINE_IN)
  })

  it('falls back to the selection when the placed id is unknown', () => {
    expect(
      resolveHandoffOrderType({ isCheckoutComplete: true, placedOrderTypeId: 'gone', selectedOrderType: DELIVERY, orderTypes: ORDER_TYPES }),
    ).toBe(DELIVERY)
  })
})

describe('useCheckout wiring', () => {
  const SOURCE = fs.readFileSync(path.join(process.cwd(), 'src/hooks/useCheckout.ts'), 'utf8')

  it('gates Messenger on the placed order type, not the live (cleared) selection', () => {
    expect(SOURCE).toMatch(/isMessengerEnabledForOrderType\(handoffOrderTypeData/)
    expect(SOURCE).toMatch(/isMessengerRedirectEnabledForOrderType\(tenant, handoffOrderTypeData/)
  })

  it('captures the order type before clearCart() empties it', () => {
    const capture = SOURCE.indexOf('setPlacedOrderTypeId(orderType)')
    const clear = SOURCE.indexOf('clearCart()', capture)
    expect(capture).toBeGreaterThan(-1)
    expect(clear).toBeGreaterThan(capture)
  })
})
