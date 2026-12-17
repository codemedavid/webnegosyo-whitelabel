/**
 * @jest-environment node
 *
 * The QA-store seed (scripts/qa-store): the identity guard that keeps it off real
 * stores, and the seeded history the scenario pass relies on.
 */
import { BRANCH_B_PRICE, GUESTS, MANUALLY_SOLD_OUT, MENU, SCARCE_DISH, buildHistory, linePrice, manilaInstant, orderTotal } from '../../../scripts/qa-store/data'
import { fakePhone, isQaEmail, judgeQaStore, newPassword, newQaSlug, qaEmail, qid, seededRandom } from '../../../scripts/qa-store/lib'

const NOW = new Date('2026-11-24T09:30:00.000Z') // 17:30 Manila

describe('QA store identity guard', () => {
  const slug = 'qa-claude-1124-ab12'
  const store = { slug, name: "QA · Claude's Kitchen" }

  test('a QA store passes only with all three marks', () => {
    expect(judgeQaStore(store, [qaEmail('owner', slug), qaEmail('cashier', slug)]).ok).toBe(true)
  })

  test.each([
    ['real slug', { slug: 'karamotan-grill', name: "QA · Claude's Kitchen" }, [qaEmail('owner', slug)]],
    ['real name', { slug, name: 'Karamotan Grill' }, [qaEmail('owner', slug)]],
    ['a real login on it', store, [qaEmail('owner', slug), 'someone@gmail.com']],
    ['no logins', store, []],
  ] as const)('refuses: %s', (_label, tenant, emails) => {
    expect(judgeQaStore(tenant, emails).ok).toBe(false)
  })

  test('refuses a missing store', () => {
    expect(judgeQaStore(null, []).ok).toBe(false)
  })

  test('slugs are never fixed: prefix, tester, date, random tail', () => {
    const a = newQaSlug("Claude's", NOW, () => Buffer.from([1, 2, 3, 4]))
    const b = newQaSlug("Claude's", NOW, () => Buffer.from([9, 9, 9, 9]))
    expect(a).toMatch(/^qa-claudes-\d{4}-[0-9a-f]{4}$/)
    expect(a).not.toBe(b)
  })

  test('logins live on the reserved .test domain', () => {
    expect(qaEmail('owner', slug)).toBe(`owner+${slug}@webnegosyo.test`)
    expect(isQaEmail('OWNER+x@WebNegosyo.test')).toBe(true)
    expect(isQaEmail('owner@webnegosyo.com')).toBe(false)
  })

  test('phones are the fake 0900 000 range', () => {
    expect(fakePhone(7)).toBe('+639000000007')
    for (const guest of GUESTS) expect(guest.phone).toMatch(/^\+639000000\d{3}$/)
  })

  test('ids are stable per store and valid v5-shaped UUIDs', () => {
    expect(qid(slug, 'outlet:a')).toBe(qid(slug, 'outlet:a'))
    expect(qid(slug, 'outlet:a')).not.toBe(qid('qa-other-1124-0000', 'outlet:a'))
    expect(qid(slug, 'outlet:a')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  test('passwords are long and unguessable', () => {
    expect(newPassword()).toMatch(/^Qa-[A-Za-z2-9]{14}$/)
    expect(newPassword()).not.toBe(newPassword())
  })
})

describe('QA store history', () => {
  const slug = 'qa-claude-1124-ab12'
  const history = buildHistory(slug, NOW)

  test('deterministic per store, different across stores', () => {
    expect(buildHistory(slug, NOW)).toEqual(history)
    expect(buildHistory('qa-claude-1124-ffff', NOW)).not.toEqual(history)
    const r1 = seededRandom('x')
    const r2 = seededRandom('x')
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()])
  })

  test('today has six orders across every live status, none in the future', () => {
    const today = manilaInstant(NOW, 0, 0, 0)
    const todays = history.filter((order) => order.createdAt >= today)
    expect(todays).toHaveLength(6)
    expect(new Set(todays.map((order) => order.status))).toEqual(new Set(['pending', 'confirmed', 'preparing', 'ready', 'delivered']))
    for (const order of history) expect(new Date(order.createdAt).getTime()).toBeLessThanOrEqual(NOW.getTime())
  })

  test('older days are finished: delivered + paid, or cancelled + unpaid with a reason', () => {
    const today = manilaInstant(NOW, 0, 0, 0)
    for (const order of history.filter((entry) => entry.createdAt < today)) {
      expect(['delivered', 'cancelled']).toContain(order.status)
      expect(order.paid).toBe(order.status === 'delivered')
      expect(order.cancelReason !== null).toBe(order.status === 'cancelled')
    }
  })

  test('history never sells the sold-out dish, the scarce dish or the ₱0 inclusion', () => {
    const sold = new Set(history.flatMap((order) => order.lines.map((line) => line.dish)))
    expect(sold.has(MANUALLY_SOLD_OUT)).toBe(false)
    expect(sold.has(SCARCE_DISH)).toBe(false)
    for (const item of MENU.items.filter((entry) => entry.price === 0)) expect(sold.has(item.name)).toBe(false)
  })

  test('both branches, every order type, walk-ins and named guests', () => {
    expect(new Set(history.map((order) => order.branch))).toEqual(new Set(['a', 'b']))
    expect(new Set(history.map((order) => order.type))).toEqual(new Set(['dine_in', 'pickup', 'delivery']))
    expect(history.some((order) => order.guest === null)).toBe(true)
    expect(history.some((order) => order.guest !== null)).toBe(true)
  })

  test('line prices follow the menu, options, add-ons and the Branch B price', () => {
    expect(linePrice('Chicken Inasal', { variation: ['Large', 'Pecho (breast)'], addons: ['Java sauce'] })).toBe(189 + 40 + 15 + 15)
    expect(linePrice(BRANCH_B_PRICE.dish, {}, 'b')).toBe(BRANCH_B_PRICE.price)
    expect(linePrice(BRANCH_B_PRICE.dish, {}, 'a')).toBe(120)
    expect(() => linePrice('Not a dish')).toThrow()
    for (const order of history) {
      for (const line of order.lines) if (line.dish === BRANCH_B_PRICE.dish && order.branch === 'b' && !line.addons.length && line.variation === '12 oz') expect(line.unitPrice).toBe(130)
    }
  })

  test('order total = lines + delivery fee (delivery only)', () => {
    for (const order of history) {
      const lines = order.lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)
      expect(orderTotal(order)).toBe(lines + (order.type === 'delivery' ? 49 : 0))
    }
  })
})
