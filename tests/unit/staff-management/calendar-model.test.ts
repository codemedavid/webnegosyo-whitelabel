import { calendarWeeks, monthTitle, pickDay, spanDays } from '@/components/admin/date-range-picker/calendar-model'

describe('calendar model', () => {
  it('lays out a month in Sunday-first weeks', () => {
    const weeks = calendarWeeks('2026-12-01')
    expect(monthTitle('2026-12-01')).toBe('December 2026')
    // Dec 1 2026 is a Tuesday.
    expect(weeks[0]).toEqual([null, null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
    expect(weeks.flat().filter(Boolean)).toHaveLength(31)
    expect(weeks.every((week) => week.length === 7)).toBe(true)
  })

  it('first tap starts a range, second ends it, an earlier second tap swaps', () => {
    let selection = pickDay({ from: null, to: null, editing: 'from' }, '2026-12-10')
    expect(selection).toEqual({ from: '2026-12-10', to: null, editing: 'to' })
    selection = pickDay(selection, '2026-12-14')
    expect(selection).toEqual({ from: '2026-12-10', to: '2026-12-14', editing: 'from' })
    selection = pickDay(selection, '2026-12-03')
    expect(selection).toEqual({ from: '2026-12-03', to: null, editing: 'to' })
    expect(pickDay(selection, '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-03', editing: 'from' })
  })

  it('tapping the same day twice picks one day', () => {
    expect(pickDay({ from: '2026-12-10', to: null, editing: 'to' }, '2026-12-10')).toEqual({ from: '2026-12-10', to: null, editing: 'from' })
  })

  it('counts both ends', () => {
    expect(spanDays('2026-12-01', '2026-12-01')).toBe(1)
    expect(spanDays('2026-12-10', '2026-12-01')).toBe(10)
  })
})
