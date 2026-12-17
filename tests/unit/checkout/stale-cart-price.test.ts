/**
 * A cart saved before a price drop pays TODAY's menu price at checkout.
 *
 * The server used to keep any submitted price at or above its own, so a cart
 * holding an older, higher price was charged that price: an option that got
 * cheaper, an add-on the dish no longer has, a sale that started. The owner's
 * call (2026-12-15): the customer pays the current menu price.
 */
import { describe, it, expect } from '@jest/globals'
import { priceOrderLines, type PriceableOrderLine } from '@/lib/checkout/price-order-lines'
import { STALE_CART_LINES, seedStaleCartMenu } from '../../seeders/bugs/stale-cart-price'

function charge(line: PriceableOrderLine) {
  const result = priceOrderLines<PriceableOrderLine>([line], seedStaleCartMenu())
  if (!result.ok) throw new Error(result.error)
  return { price: result.lines[0].price, subtotal: result.lines[0].subtotal, itemsSubtotal: result.itemsSubtotal }
}

describe('a saved cart with an older, higher price', () => {
  it('charges the linked Coke at today\'s ₱45, not the ₱60 the cart kept', () => {
    expect(charge(STALE_CART_LINES.burgerWithOldCoke)).toEqual({ price: 244, subtotal: 244, itemsSubtotal: 244 })
  })

  it('charges nothing for an add-on the dish no longer has', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    expect(charge(STALE_CART_LINES.burgerWithRemovedCheese)).toEqual({ price: 234, subtotal: 468, itemsSubtotal: 468 })
    warn.mockRestore()
  })

  it('charges the sale price once a sale has started', () => {
    expect(charge(STALE_CART_LINES.latteBeforeSale)).toEqual({ price: 120, subtotal: 360, itemsSubtotal: 360 })
  })

  it('still charges today\'s price when the cart holds a lower, out-of-date one', () => {
    expect(charge({ ...STALE_CART_LINES.latteBeforeSale, price: 99, subtotal: 297 })).toEqual({ price: 120, subtotal: 360, itemsSubtotal: 360 })
  })
})
