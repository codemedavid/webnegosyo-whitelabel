/**
 * The Staff management date picker's period: presets on the store's business
 * day (Asia/Manila, with its cutoff), custom ranges up to 93 days, old links,
 * stepping and links.
 */
import type { CutoffSchedule } from '@/lib/business-day/trading-day'
import {
  customRangeProblem,
  namePickedDays,
  parsePickerQuery,
  queryOf,
  rangeLabel,
  resolvePickerPeriod,
  stepPickerPeriod,
  withPickerQuery,
} from '@/lib/date-picker/picker-period'

const FOUR_AM: CutoffSchedule = [{ effectiveFrom: '2026-01-01', cutoffMinutes: 240 }]
/** Thu Dec 17 2026, 3:00 PM in Manila. */
const AFTERNOON = Date.parse('2026-12-17T07:00:00.000Z')
/** Fri Dec 18 2026, 2:00 AM in Manila: still Thursday's business day on a 4 AM cutoff. */
const AFTER_MIDNIGHT = Date.parse('2026-12-17T18:00:00.000Z')

const resolve = (raw: Record<string, string>, now = AFTERNOON, schedule?: CutoffSchedule) =>
  resolvePickerPeriod(parsePickerQuery(raw, 'today'), now, { defaultPreset: 'today', schedule })

describe('picker presets', () => {
  it.each([
    ['today', '2026-12-17', '2026-12-17'],
    ['yesterday', '2026-12-16', '2026-12-16'],
    ['last_7_days', '2026-12-11', '2026-12-17'],
    ['last_30_days', '2026-11-18', '2026-12-17'],
    ['this_month', '2026-12-01', '2026-12-17'],
    ['last_month', '2026-11-01', '2026-11-30'],
  ])('%s covers %s to %s', (preset, from, to) => {
    const { period, error } = resolve({ period: preset })
    expect(error).toBeNull()
    expect([period.preset, period.from, period.to]).toEqual([preset, from, to])
  })

  it('today is the business day, not the last 24 hours', () => {
    const { period } = resolve({}, AFTERNOON)
    expect(period.from).toBe('2026-12-17')
    // Manila midnight on Dec 17 is 16:00Z on Dec 16.
    expect(period.start).toBe(Date.parse('2026-12-16T16:00:00.000Z'))
    expect(period.isPartial).toBe(true)
    expect(period.end).toBe(AFTERNOON)
  })

  it('at 2 AM on a 4 AM-cutoff store, today is still the day before', () => {
    const midnight = resolve({}, AFTER_MIDNIGHT)
    expect(midnight.period.today).toBe('2026-12-18')
    const cutoff = resolve({}, AFTER_MIDNIGHT, FOUR_AM)
    expect(cutoff.period.today).toBe('2026-12-17')
    // Thursday's business day runs 4 AM Thu to 4 AM Fri Manila time.
    expect(cutoff.period.start).toBe(Date.parse('2026-12-16T20:00:00.000Z'))
  })

  it('a past range ends at the cutoff after its last day', () => {
    const { period } = resolve({ period: 'custom', from: '2026-12-01', to: '2026-12-03' }, AFTERNOON, FOUR_AM)
    expect(period.start).toBe(Date.parse('2026-11-30T20:00:00.000Z'))
    expect(period.end).toBe(Date.parse('2026-12-03T20:00:00.000Z'))
    expect(period.isPartial).toBe(false)
    expect(period.dayCount).toBe(3)
  })
})

describe('custom ranges', () => {
  it('accepts any day or range up to 93 days, ending today', () => {
    expect(resolve({ period: 'custom', from: '2026-12-05', to: '2026-12-05' }).period).toMatchObject({
      preset: 'custom', from: '2026-12-05', to: '2026-12-05', dayCount: 1, presetLabel: '', rangeLabel: 'Sat, Dec 5',
    })
    expect(resolve({ period: 'custom', from: '2026-09-16', to: '2026-12-17' }).period.dayCount).toBe(93)
  })

  it('falls back to the default with a reason when the range cannot be shown', () => {
    const tooLong = resolve({ period: 'custom', from: '2026-09-15', to: '2026-12-17' })
    expect(tooLong.error).toBe('Pick up to 93 days at a time. Showing today instead.')
    expect(tooLong.period.preset).toBe('today')
    expect(resolve({ period: 'custom', from: '2026-12-10', to: '2026-12-18' }).error).toMatch(/haven’t happened yet/)
    expect(resolve({ period: 'custom', from: '2026-12-10', to: '2026-12-01' }).error).toMatch(/first day comes after/)
    expect(resolve({ period: 'custom', from: '2026-02-30', to: '2026-03-01' }).error).toMatch(/can’t be read/)
  })

  it('a custom range with only from is that one day', () => {
    expect(parsePickerQuery({ period: 'custom', from: '2026-12-05' }, 'today')).toEqual({
      preset: 'custom', from: '2026-12-05', to: '2026-12-05',
    })
  })

  it('checks the limit it is given', () => {
    expect(customRangeProblem('2026-12-01', '2026-12-10', '2026-12-17', 9)).toBe('Pick up to 9 days at a time.')
    expect(customRangeProblem('2026-12-01', '2026-12-09', '2026-12-17', 9)).toBeNull()
  })
})

describe('old links and unknown values', () => {
  it('opens old staff links', () => {
    expect(parsePickerQuery({ period: '7d' }, 'today').preset).toBe('last_7_days')
    expect(parsePickerQuery({ period: '30d' }, 'today').preset).toBe('last_30_days')
  })
  it('an unknown period is the default', () => {
    expect(parsePickerQuery({ period: 'forever' }, 'last_30_days').preset).toBe('last_30_days')
  })
})

describe('naming and labels', () => {
  it('names a picked range that is a preset', () => {
    expect(namePickedDays('2026-12-17', '2026-12-17', '2026-12-17')).toBe('today')
    expect(namePickedDays('2026-12-16', '2026-12-16', '2026-12-17')).toBe('yesterday')
    expect(namePickedDays('2026-11-01', '2026-11-30', '2026-12-17')).toBe('last_month')
    expect(namePickedDays('2026-12-10', '2026-12-12', '2026-12-17')).toBe('custom')
  })
  it('labels ranges in a month, across months and across years', () => {
    expect(rangeLabel('2026-12-11', '2026-12-17')).toBe('Dec 11 – 17')
    expect(rangeLabel('2026-11-28', '2026-12-04')).toBe('Nov 28 – Dec 4')
    expect(rangeLabel('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026 – Jan 3, 2027')
  })
})

describe('stepping', () => {
  it('a day moves a day, and today has no later day', () => {
    const today = { from: '2026-12-17', to: '2026-12-17', today: '2026-12-17' }
    expect(stepPickerPeriod(today, -1)).toEqual({ preset: 'yesterday', from: null, to: null })
    expect(stepPickerPeriod(today, 1)).toBeNull()
  })
  it('today on the 1st steps to yesterday, not to last month', () => {
    const firstOfMonth = { from: '2026-12-01', to: '2026-12-01', today: '2026-12-01' }
    expect(stepPickerPeriod(firstOfMonth, -1)).toEqual({ preset: 'yesterday', from: null, to: null })
    expect(stepPickerPeriod({ from: '2026-11-01', to: '2026-11-01', today: '2026-12-17' }, -1)).toEqual({
      preset: 'custom', from: '2026-10-31', to: '2026-10-31',
    })
  })
  it('a month moves a month', () => {
    const thisMonth = { from: '2026-12-01', to: '2026-12-17', today: '2026-12-17' }
    expect(stepPickerPeriod(thisMonth, -1)).toEqual({ preset: 'last_month', from: null, to: null })
    expect(stepPickerPeriod({ from: '2026-11-01', to: '2026-11-30', today: '2026-12-17' }, -1)).toEqual({
      preset: 'custom', from: '2026-10-01', to: '2026-10-31',
    })
  })
  it('a range moves by its length and never past today', () => {
    const week = { from: '2026-12-08', to: '2026-12-14', today: '2026-12-17' }
    expect(stepPickerPeriod(week, -1)).toEqual({ preset: 'custom', from: '2026-12-01', to: '2026-12-07' })
    expect(stepPickerPeriod(week, 1)).toEqual({ preset: 'custom', from: '2026-12-11', to: '2026-12-17' })
  })
})

describe('links', () => {
  it('keeps other params and leaves the default out', () => {
    const base = new URLSearchParams('tab=shifts&branch=b1&period=last_7_days&from=x')
    expect(withPickerQuery(base, { preset: 'today', from: null, to: null }, 'today').toString()).toBe('tab=shifts&branch=b1')
    expect(withPickerQuery(base, { preset: 'custom', from: '2026-12-01', to: '2026-12-05' }, 'today').toString()).toBe(
      'tab=shifts&branch=b1&period=custom&from=2026-12-01&to=2026-12-05',
    )
  })
  it('queryOf reproduces a period', () => {
    expect(queryOf({ preset: 'custom', from: '2026-12-01', to: '2026-12-05' })).toEqual({ preset: 'custom', from: '2026-12-01', to: '2026-12-05' })
    expect(queryOf({ preset: 'this_month', from: '2026-12-01', to: '2026-12-17' })).toEqual({ preset: 'this_month', from: null, to: null })
  })
})
