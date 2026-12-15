import {
  buildReceiptPath,
  isReceiptContentType,
  isReceiptPathFor,
  splitReceiptPath,
} from '@/lib/billing/subscription-receipts'

const TENANT = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const FILE = '44444444-4444-4444-8444-444444444444'

describe('subscription receipt paths', () => {
  it('accepts only photo types', () => {
    expect(isReceiptContentType('image/jpeg')).toBe(true)
    expect(isReceiptContentType('image/png')).toBe(true)
    expect(isReceiptContentType('image/webp')).toBe(true)
    expect(isReceiptContentType('application/pdf')).toBe(false)
    expect(isReceiptContentType('image/svg+xml')).toBe(false)
  })

  it("files a receipt under its client's folder with a random name", () => {
    expect(buildReceiptPath(TENANT, 'image/png', FILE)).toBe(`${TENANT}/${FILE}.png`)
    expect(buildReceiptPath(TENANT, 'image/jpeg', FILE)).toBe(`${TENANT}/${FILE}.jpg`)
  })

  it("refuses another client's receipt or a path that escapes the folder", () => {
    const path = buildReceiptPath(TENANT, 'image/webp', FILE)
    expect(isReceiptPathFor(TENANT, path)).toBe(true)
    expect(isReceiptPathFor(OTHER, path)).toBe(false)
    expect(isReceiptPathFor(TENANT, `${TENANT}/../${OTHER}/${FILE}.png`)).toBe(false)
    expect(isReceiptPathFor(TENANT, `${TENANT}/${FILE}.html`)).toBe(false)
  })

  it('splits a path into folder and file for a storage lookup', () => {
    expect(splitReceiptPath(`${TENANT}/${FILE}.png`)).toEqual({ folder: TENANT, name: `${FILE}.png` })
  })
})
