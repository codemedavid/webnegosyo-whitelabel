/**
 * The one rule for a branch's opening hours (src/lib/outlets/branch-hours.ts).
 */

import { describe, test, expect } from '@jest/globals'
import {
  branchHoursSource,
  getCombinedOpenStatus,
  hasOwnBranchHours,
  storefrontHoursSources,
  validateBranchHours,
} from '@/lib/outlets/branch-hours'
import { normalizeOutletWrite, OutletValidationError } from '@/lib/outlets/outlet-repository'
import { buildOutletCard } from '@/lib/outlets/outlet-card'

const week = (open: string, close: string, closed = false) =>
  Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((day) => [day, { closed, open, close }]))

const OPEN_9_TO_5 = week('09:00', '17:00')
const ALWAYS_CLOSED = week('09:00', '17:00', true)

// Wednesday 2026-11-25 12:00 in Manila.
const NOON_MANILA = new Date('2026-11-25T04:00:00.000Z')

const store = {
  operating_hours: ALWAYS_CLOSED,
  timezone: 'Asia/Manila',
  enforce_operating_hours: true,
  is_prelaunch: false,
}

describe('hasOwnBranchHours', () => {
  test('NULL or unusable hours mean "Same as store hours"', () => {
    expect(hasOwnBranchHours(null)).toBe(false)
    expect(hasOwnBranchHours({ operating_hours: null })).toBe(false)
    expect(hasOwnBranchHours({ operating_hours: 'nope' })).toBe(false)
    expect(hasOwnBranchHours({ operating_hours: OPEN_9_TO_5 })).toBe(true)
  })
})

describe('branchHoursSource', () => {
  test('no branch = the store, unchanged', () => {
    expect(branchHoursSource(store, null)).toEqual(store)
  })

  test('a branch on "Same as store" follows the store week and timezone', () => {
    expect(branchHoursSource(store, { operating_hours: null, timezone: 'Asia/Tokyo' })).toEqual(store)
  })

  test('a branch with its own week uses it; the switch and pre-launch stay the store\'s', () => {
    const source = branchHoursSource({ ...store, is_prelaunch: true }, { operating_hours: OPEN_9_TO_5, timezone: null })
    expect(source.operating_hours).toBe(OPEN_9_TO_5)
    expect(source.timezone).toBe('Asia/Manila')
    expect(source.enforce_operating_hours).toBe(true)
    expect(source.is_prelaunch).toBe(true)
  })

  test('a branch timezone applies only to its own week', () => {
    expect(branchHoursSource(store, { operating_hours: OPEN_9_TO_5, timezone: 'Asia/Tokyo' }).timezone).toBe('Asia/Tokyo')
    expect(branchHoursSource(store, { operating_hours: OPEN_9_TO_5, timezone: '  ' }).timezone).toBe('Asia/Manila')
  })
})

describe('storefront status with branches', () => {
  test('a chosen branch with its own open week is open while the store is closed', () => {
    const sources = storefrontHoursSources({ store, selectedOutlet: { operating_hours: OPEN_9_TO_5 } })
    expect(getCombinedOpenStatus(sources, NOON_MANILA).isOrderingBlocked).toBe(false)
  })

  test('a chosen branch on "Same as store" is closed with the store', () => {
    const sources = storefrontHoursSources({ store, selectedOutlet: { operating_hours: null } })
    expect(getCombinedOpenStatus(sources, NOON_MANILA).isOrderingBlocked).toBe(true)
  })

  test('a chosen branch with its own closed week is closed while the store is open', () => {
    const sources = storefrontHoursSources({
      store: { ...store, operating_hours: OPEN_9_TO_5 },
      selectedOutlet: { operating_hours: ALWAYS_CLOSED },
      outlets: [{ operating_hours: OPEN_9_TO_5 }],
    })
    expect(sources).toHaveLength(1)
    expect(getCombinedOpenStatus(sources, NOON_MANILA).isOrderingBlocked).toBe(true)
  })

  test('before a branch is chosen, any branch with its own open week keeps the menu open', () => {
    const sources = storefrontHoursSources({
      store,
      outlets: [{ operating_hours: null }, { operating_hours: OPEN_9_TO_5 }],
    })
    expect(sources).toHaveLength(2)
    const status = getCombinedOpenStatus(sources, NOON_MANILA)
    expect(status.isOrderingBlocked).toBe(false)
    expect(status.closesAt).toBe('5:00 PM')
  })

  test('without branch hours anywhere, the answer is exactly the store\'s', () => {
    const sources = storefrontHoursSources({ store, outlets: [{ operating_hours: null }] })
    expect(sources).toEqual([store])
    expect(getCombinedOpenStatus(sources, NOON_MANILA).reason).toBe('closed_day')
  })

  test('the store not enforcing hours = open, whatever the branch says', () => {
    const sources = storefrontHoursSources({
      store: { ...store, enforce_operating_hours: false },
      selectedOutlet: { operating_hours: ALWAYS_CLOSED },
    })
    expect(getCombinedOpenStatus(sources, NOON_MANILA).isOrderingBlocked).toBe(false)
  })
})

describe('validateBranchHours', () => {
  test('null and empty mean "Same as store hours"', () => {
    expect(validateBranchHours(null)).toBeNull()
    expect(validateBranchHours(undefined)).toBeNull()
    expect(validateBranchHours({})).toBeNull()
  })

  test('keeps a valid week, overnight windows included', () => {
    expect(validateBranchHours({ '1': { closed: false, open: '18:00', close: '02:00' } })).toEqual({
      '1': { closed: false, open: '18:00', close: '02:00' },
    })
  })

  test('a closed day needs no times', () => {
    expect(validateBranchHours({ '0': { closed: true, open: '', close: '' } })).toEqual({
      '0': { closed: true, open: '09:00', close: '21:00' },
    })
  })

  test.each([
    ['unknown day', { '7': { closed: false, open: '09:00', close: '17:00' } }],
    ['missing time', { '1': { closed: false, open: '09:00', close: '' } }],
    ['bad time', { '1': { closed: false, open: '25:00', close: '17:00' } }],
    ['same open and close', { '1': { closed: false, open: '09:00', close: '09:00' } }],
    ['not an object', 'Mon-Fri 9-5'],
    ['an array', []],
  ])('refuses %s', (_label, raw) => {
    expect(() => validateBranchHours(raw)).toThrow()
  })

  test('every outlet write runs it, as a message the form can show', () => {
    expect(() => normalizeOutletWrite({ operating_hours: { '1': { closed: false, open: 'x', close: '17:00' } } }))
      .toThrow(OutletValidationError)
    expect(normalizeOutletWrite({ operating_hours: null }).operating_hours).toBeNull()
    expect(normalizeOutletWrite({ name: 'BGC' })).not.toHaveProperty('operating_hours')
  })
})

describe('branch picker card', () => {
  const card = {
    id: 'b1', slug: 'b1', name: 'BGC', address: null, image_url: null, latitude: null, longitude: null,
    operating_hours: null, timezone: null,
  }

  test('a branch on "Same as store" shows the store\'s hours, not open all day', () => {
    expect(buildOutletCard(card, NOON_MANILA).isOpen).toBe(true)
    expect(buildOutletCard(card, NOON_MANILA, store).isOpen).toBe(false)
  })

  test('a branch with its own week shows its own', () => {
    const own = buildOutletCard({ ...card, operating_hours: OPEN_9_TO_5 }, NOON_MANILA, store)
    expect(own.isOpen).toBe(true)
    expect(own.closesAt).toBe('5:00 PM')
  })
})
