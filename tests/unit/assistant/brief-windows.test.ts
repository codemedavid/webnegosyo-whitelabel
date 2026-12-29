import { parseBriefWindowParam, resolveOperatingWindow, WINDOW_META } from '@/lib/assistant/brief/windows'

describe('operational brief windows (Asia/Manila)', () => {
  test('maps Manila morning (05:00-10:59) to pre_open', () => {
    // 08:30 Asia/Manila == 00:30 UTC
    expect(resolveOperatingWindow(new Date('2026-12-11T00:30:00Z'), 'auto')).toBe('pre_open')
    // 05:00 Asia/Manila == 21:00 UTC previous day
    expect(resolveOperatingWindow(new Date('2026-12-10T21:00:00Z'), 'auto')).toBe('pre_open')
  })

  test('maps Manila lunch/afternoon/dinner (11:00-19:59) to mid_service', () => {
    // 12:15 Asia/Manila == 04:15 UTC
    expect(resolveOperatingWindow(new Date('2026-12-11T04:15:00Z'), 'auto')).toBe('mid_service')
    // 19:45 Asia/Manila == 11:45 UTC
    expect(resolveOperatingWindow(new Date('2026-12-11T11:45:00Z'), 'auto')).toBe('mid_service')
  })

  test('maps Manila night/late hours (20:00-04:59) to day_close', () => {
    // 22:00 Asia/Manila == 14:00 UTC
    expect(resolveOperatingWindow(new Date('2026-12-11T14:00:00Z'), 'auto')).toBe('day_close')
    // 02:30 Asia/Manila == 18:30 UTC previous day
    expect(resolveOperatingWindow(new Date('2026-12-10T18:30:00Z'), 'auto')).toBe('day_close')
  })

  test('honors explicit window overrides and rejects invalid query values safely', () => {
    const anyTime = new Date('2026-12-11T04:15:00Z')
    expect(resolveOperatingWindow(anyTime, 'weekly_growth')).toBe('weekly_growth')
    expect(resolveOperatingWindow(anyTime, 'day_close')).toBe('day_close')
    expect(parseBriefWindowParam('weekly_growth')).toBe('weekly_growth')
    expect(parseBriefWindowParam('invalid')).toBe('auto')
    expect(parseBriefWindowParam(null)).toBe('auto')
    expect(WINDOW_META.pre_open.label).toBe('Pre-Open Prep')
  })
})
