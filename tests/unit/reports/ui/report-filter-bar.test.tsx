/**
 * ReportFilterBar. next/navigation is mocked; jest.mock is NOT hoisted under
 * next/jest's SWC transform, so the component is imported lazily per test.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { installDomPolyfills, setWideScreen } from './dom-polyfills'
import type { ReportFilterValue } from '@/components/admin/reports/report-filter-bar'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/r',
  useSearchParams: () => new URLSearchParams(),
}))

installDomPolyfills()

const PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'custom', label: 'Custom' },
]
const BASE: ReportFilterValue = { preset: 'this_week', from: null, to: null, branch: null, compare: true }

function buildHref(next: ReportFilterValue): string {
  const params = new URLSearchParams()
  params.set('period', next.preset)
  if (next.from) params.set('from', next.from)
  if (next.to) params.set('to', next.to)
  if (next.branch) params.set('branch', next.branch)
  if (!next.compare) params.set('compare', '0')
  return `/r?${params.toString()}`
}

async function renderBar(overrides: Partial<React.ComponentProps<typeof import('@/components/admin/reports/report-filter-bar').ReportFilterBar>> = {}) {
  const { ReportFilterBar } = await import('@/components/admin/reports/report-filter-bar')
  return render(
    <ReportFilterBar
      presets={PRESETS}
      value={BASE}
      days={{ from: '2026-10-12', to: '2026-10-14' }}
      buildHref={buildHref}
      maxDays={92}
      today="2026-10-14"
      {...overrides}
    />,
  )
}

const lastHref = () => mockPush.mock.calls.at(-1)?.[0]

beforeEach(() => {
  mockPush.mockReset()
  // A router that lands: the address follows each push, so the bar's
  // check-and-retry stops at its first look.
  mockPush.mockImplementation((href: string) => window.history.pushState({}, '', href))
  window.history.replaceState({}, '', '/r')
  setWideScreen(true)
})

afterEach(() => {
  jest.useRealTimers()
})

describe('ReportFilterBar', () => {
  it('pushes a preset from the picker into the URL, clearing custom dates', async () => {
    const user = userEvent.setup()
    await renderBar({ value: { ...BASE, preset: 'custom', from: '2026-10-01', to: '2026-10-05' }, days: { from: '2026-10-01', to: '2026-10-05' } })
    await user.click(screen.getByTestId('report-period-button'))
    const panel = screen.getByRole('dialog', { name: 'Pick dates' })
    expect(within(panel).queryByRole('button', { name: /^Custom$/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(panel).getByRole('button', { name: 'Last week' }))
    expect(lastHref()).toBe('/r?period=last_week')
  })

  it('shows a custom range as Custom plus its days', async () => {
    await renderBar({ value: { ...BASE, preset: 'custom', from: '2026-10-01', to: '2026-10-05' }, days: { from: '2026-10-01', to: '2026-10-05' } })
    expect(screen.getByTestId('report-period-button')).toHaveTextContent('Custom')
    expect(screen.getByTestId('report-period-range')).toHaveTextContent('Oct 1 – 5')
  })

  it('shows a preset with the days it covers', async () => {
    await renderBar()
    expect(screen.getByTestId('report-period-button')).toHaveTextContent('This week')
    expect(screen.getByTestId('report-period-range')).toHaveTextContent('Oct 12 – 14')
  })

  it('picks any range on the calendar and applies it', async () => {
    const user = userEvent.setup()
    await renderBar()
    await user.click(screen.getByTestId('report-period-button'))
    await user.click(screen.getByTestId('report-period-day-2026-10-01'))
    expect(mockPush).not.toHaveBeenCalled()
    await user.click(screen.getByTestId('report-period-day-2026-10-05'))
    await user.click(screen.getByTestId('report-period-apply'))
    expect(lastHref()).toBe('/r?period=custom&from=2026-10-01&to=2026-10-05')
  })

  it('a picked range that matches a preset becomes that preset', async () => {
    const user = userEvent.setup()
    await renderBar()
    await user.click(screen.getByTestId('report-period-button'))
    await user.click(screen.getByTestId('report-period-day-2026-10-13'))
    await user.click(screen.getByTestId('report-period-apply'))
    expect(lastHref()).toBe('/r?period=yesterday')
  })

  it('days after today and ranges longer than the limit cannot be picked', async () => {
    const user = userEvent.setup()
    await renderBar({ maxDays: 10 })
    await user.click(screen.getByTestId('report-period-button'))
    expect(screen.getByTestId('report-period-day-2026-10-15')).toBeDisabled()
    await user.click(screen.getByTestId('report-period-day-2026-10-10'))
    expect(screen.getByTestId('report-period-day-2026-09-30')).toBeDisabled()
    expect(screen.getByTestId('report-period-day-2026-10-01')).toBeEnabled()
  })

  it('changes branch, and "All branches" clears it', async () => {
    const user = userEvent.setup()
    const branches = [
      { value: 'b1', label: 'Makati' },
      { value: 'unassigned', label: 'Unassigned' },
    ]
    const { rerender } = await renderBar({ branches })
    await user.click(screen.getByRole('combobox', { name: 'Branch' }))
    await user.click(await screen.findByRole('option', { name: 'Unassigned' }))
    expect(lastHref()).toBe('/r?period=this_week&branch=unassigned')

    const { ReportFilterBar } = await import('@/components/admin/reports/report-filter-bar')
    rerender(
      <ReportFilterBar
        presets={PRESETS}
        value={{ ...BASE, branch: 'b1' }}
        days={{ from: '2026-10-12', to: '2026-10-14' }}
        branches={branches}
        buildHref={buildHref}
        maxDays={92}
        today="2026-10-14"
      />,
    )
    await user.click(screen.getByRole('combobox', { name: 'Branch' }))
    await user.click(await screen.findByRole('option', { name: 'All branches' }))
    expect(lastHref()).toBe('/r?period=this_week')
  })

  it('has no branch control without branches', async () => {
    await renderBar({ branches: null })
    expect(screen.queryByRole('combobox', { name: 'Branch' })).not.toBeInTheDocument()
  })

  it('toggles compare', async () => {
    const user = userEvent.setup()
    await renderBar()
    const compare = screen.getByRole('switch', { name: 'Compare' })
    expect(compare).toBeChecked()
    await user.click(compare)
    expect(lastHref()).toBe('/r?period=this_week&compare=0')
  })

  it('a branch account sees a locked chip, not a picker', async () => {
    await renderBar({ isBranchLocked: true, lockedBranchLabel: 'Makati', branches: [{ value: 'b1', label: 'Makati' }] })
    expect(screen.queryByRole('combobox', { name: 'Branch' })).not.toBeInTheDocument()
    expect(screen.getByText(/Your branch · Makati/)).toHaveTextContent('Your branch · Makati (locked)')
  })

  it('on a phone: Filters · N opens a sheet holding branch and Compare', async () => {
    const user = userEvent.setup()
    setWideScreen(false)
    await renderBar({ value: { ...BASE, branch: 'b1', compare: false }, branches: [{ value: 'b1', label: 'Makati' }] })

    await user.click(screen.getByRole('button', { name: 'Filters · 2' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filters' })
    expect(within(sheet).getByRole('combobox', { name: 'Branch' })).toHaveTextContent('Makati')
    expect(within(sheet).getByRole('switch', { name: 'Compare' })).not.toBeChecked()
    await user.click(within(sheet).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument()
  })

  it('keeps branch and Compare when the dates change', async () => {
    const user = userEvent.setup()
    await renderBar({ value: { ...BASE, branch: 'b1', compare: false }, branches: [{ value: 'b1', label: 'Makati' }] })
    await user.click(screen.getByTestId('report-period-button'))
    await user.click(within(screen.getByRole('dialog', { name: 'Pick dates' })).getByRole('button', { name: 'Today' }))
    expect(lastHref()).toBe('/r?period=today&branch=b1&compare=0')
  })

  describe('a quick pick the router drops (QA: 5 of 6 lost on Sales)', () => {
    // The full-load step after the second miss is pinned in
    // tests/unit/staff-management/navigate-with-retry.test.ts.
    it('asks again for the same dates', async () => {
      jest.useFakeTimers()
      mockPush.mockImplementation(() => {})
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await renderBar()
      await user.click(screen.getByTestId('report-period-button'))
      await user.click(within(screen.getByRole('dialog', { name: 'Pick dates' })).getByRole('button', { name: 'Yesterday' }))
      expect(mockPush).toHaveBeenCalledTimes(1)
      expect(lastHref()).toBe('/r?period=yesterday')

      await jest.advanceTimersByTimeAsync(2500)
      expect(mockPush).toHaveBeenCalledTimes(2)
      expect(mockPush.mock.calls[1][0]).toBe('/r?period=yesterday')
    })

    it('stops at one push when the page changed', async () => {
      jest.useFakeTimers()
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await renderBar()
      await user.click(screen.getByTestId('report-period-button'))
      await user.click(within(screen.getByRole('dialog', { name: 'Pick dates' })).getByRole('button', { name: 'Yesterday' }))
      await jest.advanceTimersByTimeAsync(6000)
      expect(mockPush).toHaveBeenCalledTimes(1)
    })

    it('branch and Compare changes are checked the same way', async () => {
      jest.useFakeTimers()
      mockPush.mockImplementation(() => {})
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await renderBar()
      await user.click(screen.getByRole('switch', { name: 'Compare' }))
      expect(mockPush).toHaveBeenCalledTimes(1)
      await jest.advanceTimersByTimeAsync(2500)
      expect(mockPush).toHaveBeenCalledTimes(2)
      expect(mockPush.mock.calls[1][0]).toBe(mockPush.mock.calls[0][0])
    })
  })
})

