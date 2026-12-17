import { parseProfileTab } from '@/components/admin/staff/staff-profile-tabs'

describe('staff profile tabs', () => {
  it('reads the tab, keeps old Shifts links on Drawers, and falls back', () => {
    expect(parseProfileTab('access', 'drawers')).toBe('access')
    expect(parseProfileTab('shifts', 'activity')).toBe('drawers')
    expect(parseProfileTab(undefined, 'activity')).toBe('activity')
    expect(parseProfileTab('nope', 'drawers')).toBe('drawers')
  })
})
