/**
 * New clients pay ₱999 a month (JAD, 2026-12-16). Existing clients keep the
 * price saved on their own subscription row, so the standard price is only a
 * default: it must never replace a stored price.
 */
import { MONTHLY_PRICE_PHP } from '@/lib/billing/plan'
import { DEFAULT_MONTHLY_PRICE_PHP } from '../../../webnegosyo-app/lib/subscription'

describe('new-client price', () => {
  it('is ₱999 on the web', () => {
    expect(MONTHLY_PRICE_PHP).toBe(999)
  })

  it('is the same in the SmartMenu app', () => {
    expect(DEFAULT_MONTHLY_PRICE_PHP).toBe(MONTHLY_PRICE_PHP)
  })
})
