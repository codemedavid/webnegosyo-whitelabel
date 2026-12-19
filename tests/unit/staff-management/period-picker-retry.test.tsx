/**
 * The staff profile, staff list and Cash pages use PeriodPicker, which leaves
 * navigation to the shared picker. A quick pick the router drops is asked
 * again (QA's Show-tap report). next/navigation is mocked; the component is
 * imported lazily because jest.mock is not hoisted under next/jest's SWC.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { installDomPolyfills, setWideScreen } from '../reports/ui/dom-polyfills'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/kape/admin/staff/u1',
  useSearchParams: () => new URLSearchParams('tab=drawers'),
}))

installDomPolyfills()

const PERIOD = { preset: 'today' as const, from: '2026-12-18', to: '2026-12-18', today: '2026-12-18' }

async function renderPicker() {
  const { PeriodPicker } = await import('@/components/admin/date-range-picker/period-picker')
  return render(<PeriodPicker period={PERIOD} defaultPreset="today" dropParams={['drawer', 'wd']} testId="profile-period" />)
}

async function pickYesterday(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('profile-period-button'))
  await user.click(within(screen.getByRole('dialog', { name: 'Pick dates' })).getByRole('button', { name: 'Yesterday' }))
}

beforeEach(() => {
  mockPush.mockReset()
  window.history.replaceState({}, '', '/kape/admin/staff/u1?tab=drawers')
  setWideScreen(true)
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('PeriodPicker on the staff profile', () => {
  it('asks again when the first pick was dropped', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await renderPicker()
    await pickYesterday(user)
    expect(mockPush).toHaveBeenCalledTimes(1)
    const href = mockPush.mock.calls[0][0] as string
    expect(href).toContain('period=yesterday')
    expect(href).toContain('tab=drawers')
    await jest.advanceTimersByTimeAsync(2500)
    expect(mockPush).toHaveBeenCalledTimes(2)
    expect(mockPush.mock.calls[1][0]).toBe(href)
  })

  it('pushes once when the page changed', async () => {
    mockPush.mockImplementation((href: string) => window.history.pushState({}, '', href))
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await renderPicker()
    await pickYesterday(user)
    await jest.advanceTimersByTimeAsync(6000)
    expect(mockPush).toHaveBeenCalledTimes(1)
  })
})
