import {
  collectionsTotalPhp,
  filterCollections,
  isDayKey,
  parseCollectionsFilter,
  resolveCollectionWindow,
} from '@/lib/billing/collections-filter'
import type { RosterRow } from '@/lib/billing/subscription-roster'

// 2026-12-15 is a Tuesday.
const TODAY = '2026-12-15'

function row(overrides: Partial<RosterRow>): RosterRow {
  return {
    tenantId: overrides.tenantId ?? 't',
    name: 'Store',
    slug: 'store',
    isActive: true,
    state: 'active',
    isBlocked: false,
    daysOverdue: 0,
    daysUntilDue: null,
    isDueSoon: false,
    isUnbilled: false,
    manualBlock: null,
    paidThroughDayKey: '2026-12-14',
    monthlyPricePhp: 649,
    joinedDayKey: null,
    anchorDayKey: null,
    ...overrides,
  } as RosterRow
}

describe('resolveCollectionWindow', () => {
  it('has no limit for "all"', () => {
    expect(resolveCollectionWindow({ preset: 'all' }, TODAY)).toBeNull()
    expect(resolveCollectionWindow({}, TODAY)).toBeNull()
  })

  it('covers just today', () => {
    expect(resolveCollectionWindow({ preset: 'today' }, TODAY)).toEqual({ fromDayKey: TODAY, toDayKey: TODAY })
  })

  it('runs this week Monday to Sunday', () => {
    expect(resolveCollectionWindow({ preset: 'this_week' }, TODAY)).toEqual({
      fromDayKey: '2026-12-14',
      toDayKey: '2026-12-20',
    })
  })

  it('treats a Sunday as the end of its week', () => {
    expect(resolveCollectionWindow({ preset: 'this_week' }, '2026-12-20')).toEqual({
      fromDayKey: '2026-12-14',
      toDayKey: '2026-12-20',
    })
  })

  it('covers the whole month, across a year end', () => {
    expect(resolveCollectionWindow({ preset: 'this_month' }, TODAY)).toEqual({
      fromDayKey: '2026-12-01',
      toDayKey: '2026-12-31',
    })
    expect(resolveCollectionWindow({ preset: 'this_month' }, '2027-02-10')).toEqual({
      fromDayKey: '2027-02-01',
      toDayKey: '2027-02-28',
    })
  })

  it('takes a custom range as given', () => {
    expect(resolveCollectionWindow({ preset: 'custom', from: '2026-11-01', to: '2026-11-30' }, TODAY)).toEqual({
      fromDayKey: '2026-11-01',
      toDayKey: '2026-11-30',
    })
  })

  it('refuses a custom range that is incomplete, backwards, impossible or too long', () => {
    expect(() => resolveCollectionWindow({ preset: 'custom', from: '2026-11-01' }, TODAY)).toThrow(/both/)
    expect(() => resolveCollectionWindow({ preset: 'custom', from: '2026-12-02', to: '2026-12-01' }, TODAY)).toThrow(/after/)
    expect(() => resolveCollectionWindow({ preset: 'custom', from: '2026-02-30', to: '2026-03-01' }, TODAY)).toThrow()
    expect(() => resolveCollectionWindow({ preset: 'custom', from: '2024-01-01', to: '2026-01-01' }, TODAY)).toThrow(/year/)
  })
})

describe('filterCollections', () => {
  const late30 = row({ tenantId: 'late30', paidThroughDayKey: '2026-11-14', daysOverdue: 30 })
  const late1 = row({ tenantId: 'late1', paidThroughDayKey: '2026-12-13', daysOverdue: 1 })
  const dueToday = row({ tenantId: 'today', paidThroughDayKey: '2026-12-14' })
  const dueSaturday = row({ tenantId: 'sat', paidThroughDayKey: '2026-12-18' })
  const dueNextMonth = row({ tenantId: 'jan', paidThroughDayKey: '2027-01-09' })
  const paused = row({ tenantId: 'paused', manualBlock: 'paused', paidThroughDayKey: '2026-12-01' })
  const unbilled = row({ tenantId: 'unbilled', isUnbilled: true, paidThroughDayKey: null })
  const off = row({ tenantId: 'off', isActive: false })
  const all = [dueNextMonth, dueSaturday, dueToday, late1, late30, paused, unbilled, off]
  const ids = (rows: RosterRow[]) => rows.map((r) => r.tenantId)

  it('leaves out stores that are off, never billed, or paused on purpose', () => {
    expect(ids(filterCollections(all, { preset: 'all' }, TODAY))).toEqual(['late30', 'late1', 'today', 'sat', 'jan'])
  })

  it('lists only the clients due today', () => {
    expect(ids(filterCollections(all, { preset: 'today' }, TODAY))).toEqual(['today'])
  })

  it('lists this week with the most overdue first', () => {
    expect(ids(filterCollections(all, { preset: 'this_week' }, TODAY))).toEqual(['late1', 'today', 'sat'])
  })

  it('includes clients who lapsed earlier this month', () => {
    expect(ids(filterCollections(all, { preset: 'this_month' }, TODAY))).toEqual(['late1', 'today', 'sat'])
  })

  it('combines a window with a lateness floor', () => {
    expect(ids(filterCollections(all, { preset: 'all', minDaysOverdue: 7 }, TODAY))).toEqual(['late30'])
    expect(ids(filterCollections(all, { preset: 'this_week', minDaysOverdue: 1 }, TODAY))).toEqual(['late1'])
  })

  it('totals what the listed clients owe for a month', () => {
    expect(collectionsTotalPhp([late1, row({ monthlyPricePhp: 999 })])).toBe(1648)
  })
})

describe('parseCollectionsFilter', () => {
  it('falls back to all and no lateness on junk', () => {
    expect(parseCollectionsFilter({ due: 'yesterday', overdue: 'lots' })).toEqual({
      preset: 'all',
      from: null,
      to: null,
      minDaysOverdue: 0,
    })
  })

  it('reads a custom range and caps the lateness', () => {
    expect(parseCollectionsFilter({ due: 'custom', from: '2026-12-01', to: '2026-12-31', overdue: '99999' })).toEqual({
      preset: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
      minDaysOverdue: 3650,
    })
  })
})

describe('isDayKey', () => {
  it('accepts a real date only', () => {
    expect(isDayKey('2026-12-15')).toBe(true)
    expect(isDayKey('2026-02-29')).toBe(false)
    expect(isDayKey('15/12/2026')).toBe(false)
  })
})
