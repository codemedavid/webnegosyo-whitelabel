import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProductTour } from '@/components/smartmenu-home/product-tour'
import { LoyaltyPreview } from '@/components/smartmenu-home/loyalty-preview'
import { ShiftDemo } from '@/components/smartmenu-home/shift-demo'
import { MerchantWall } from '@/components/smartmenu-home/merchant-wall'
import { Plans } from '@/components/smartmenu-home/plans'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkActionRateLimit } from '@/lib/action-rate-limit'
import { requestSetup } from '@/components/smartmenu-home/request-setup'

jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/action-rate-limit', () => ({ checkActionRateLimit: jest.fn() }))

const insert = jest.fn()
const from = jest.fn(() => ({ insert }))
beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(createAdminClient).mockReturnValue({ from } as unknown as ReturnType<typeof createAdminClient>)
  jest.mocked(checkActionRateLimit).mockResolvedValue({ allowed: true, retryAfterSec: 0 })
  insert.mockResolvedValue({ error: null })
})

afterEach(() => {
  delete window.fbq
})

it('offers 48 distinct named storefronts in the expandable gallery', async () => {
  const user = userEvent.setup()
  render(<MerchantWall />)
  await user.click(screen.getByRole('button', { name: 'See more merchants' }))
  expect(screen.getByRole('button', { name: 'Show fewer' }).getAttribute('aria-expanded')).toBe('true')
  const marks = screen.getAllByRole('img')
  expect(marks).toHaveLength(48)
  expect(new Set(marks.map((img) => img.getAttribute('alt'))).size).toBe(48)
  expect(new Set(marks.map((img) => img.getAttribute('src'))).size).toBe(48)
})

it('connects staff sales to stock and waits for confirmation before changing the sample menu', async () => {
  const user = userEvent.setup()
  render(<ShiftDemo />)
  const click = (name: string | RegExp) => user.click(screen.getByRole('button', { name }))
  expect(screen.getByRole('heading', { name: /Incoming orders/ })).toBeTruthy()
  expect(screen.getByText('₱12,480')).toBeTruthy()
  await click('Bestsellers')
  expect(screen.getByText('128 sold')).toBeTruthy()
  await click('Skip ahead 10 minutes')
  expect(screen.getByRole('heading', { name: /Completed orders/ })).toBeTruthy()
  for (const fact of ['₱13,560', '57 completed orders · ₱237.89 per order'])
    expect(screen.getByText(fact)).toBeTruthy()
  await click('Bestsellers')
  expect(screen.getByText('131 sold')).toBeTruthy()
  await click('Check stock')
  expect(screen.getByText('0 ml')).toBeTruthy()
  await click('Mark latte sold out')
  await click('Cancel')
  expect(screen.queryByText(/is marked sold out/)).toBeNull()
  await click('Mark latte sold out')
  await click('Confirm')
  expect(screen.getByText(/is marked sold out/)).toBeTruthy()
  await click('Replay demo')
  await click('Stock')
  expect(screen.getByText('600 ml')).toBeTruthy()
})

it.each([
  ['Monthly', '₱999 per month'],
  ['6 months + 1 free', '₱5,499 for 7 months'],
  ['Annual', '₱8,499 for 12 months'],
])('records the %s plan as an unpaid setup request', async (label, amount) => {
  const user = userEvent.setup()
  const pixel = jest.fn()
  window.fbq = pixel
  render(<Plans />)
  expect(screen.getAllByRole('article')).toHaveLength(3)
  expect(screen.queryByText(/due today|₱1,499|payment instructions/i)).toBeNull()
  expect(screen.getByText('Save ₱1,494 vs monthly')).toBeTruthy()
  expect(screen.getByText('Save ₱3,489 vs monthly')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Get started with ' + label }))
  await user.type(screen.getByLabelText('Your name'), 'Test Owner')
  await user.type(screen.getByLabelText('Business name'), 'Test Cafe')
  await user.type(screen.getByLabelText('Mobile number'), '+63 917 123 4567')
  await user.type(screen.getByLabelText('Email address'), 'Test@example.com')
  await user.click(screen.getByRole('button', { name: 'Request store setup' }))
  expect(await screen.findByText('We got your request.')).toBeTruthy()
  expect(pixel.mock.calls.map(([event, name]) => [event, name])).toEqual([
    ['trackCustom', 'SmartMenuPricing'],
    ['trackCustom', 'SmartMenuSetup'],
    ['trackCustom', 'SmartMenuSetup'],
    ['track', 'Lead'],
  ])
  expect(from).toHaveBeenCalledWith('app_signup_requests')
  expect(insert).toHaveBeenCalledTimes(1)
  expect(insert).toHaveBeenCalledWith({
    message: label + ' · ' + amount,
    status: 'new',
    source: 'smartmenu_home',
    contact_name: 'Test Owner',
    business_name: 'Test Cafe',
    email: 'test@example.com',
    phone: '09171234567',
  })
})

it('rejects bad signup inputs and throttled calls without writing', async () => {
  const form = new FormData()
  form.set('business_name', 'Test store')
  form.set('name', 'Owner')
  form.set('email', 'test@example.com')
  form.set('phone', '12345678')
  expect((await requestSetup('annual', form)).error).toBeTruthy()
  form.set('phone', '09171234567')
  expect((await requestSetup('unknown', form)).error).toBeTruthy()
  jest.mocked(checkActionRateLimit).mockResolvedValueOnce({ allowed: false, retryAfterSec: 100 })
  expect((await requestSetup('monthly', form)).error).toMatch(/too many/i)
  expect(insert).not.toHaveBeenCalled()
})

it('switches product details and the matching app preview together', async () => {
  const user = userEvent.setup()
  const pixel = jest.fn()
  window.fbq = pixel
  render(<ProductTour />)
  for (const [name, feature, screenName] of [
    ['POS', 'Kitchen display', '03-register'],
    ['Reports', 'Inventory & recipes', '06-reports'],
    ['Loyalty', 'Digital stamp cards', '07-loyalty'],
    ['Orders', 'Online menu & QR codes', '02-orders'],
  ]) {
    const choice = screen.getByRole('button', { name })
    await user.click(choice)
    expect(choice.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1)
    expect(screen.getByRole('heading', { name: feature })).toBeTruthy()
    expect(screen.getByRole('img').getAttribute('src')).toContain(screenName)
    expect(pixel).toHaveBeenLastCalledWith('trackCustom', 'SmartMenuTour', { action: name })
  }
  expect(screen.getByRole('link', { name: 'Compare plans' }).getAttribute('href')).toBe('#order')
})

it('earns and resets a sample reward without touching merchant records', async () => {
  const user = userEvent.setup()
  render(<LoyaltyPreview />)
  expect(screen.getByRole('status').textContent).toContain('7 of 8 stamps')
  await user.click(screen.getByRole('button', { name: 'Add the last stamp' }))
  expect(screen.getByRole('status').textContent).toContain('Free iced latte earned!')
  await user.click(screen.getByRole('button', { name: 'Reset card' }))
  expect(screen.getByRole('status').textContent).toContain('One stamp to go!')
  expect(createAdminClient).not.toHaveBeenCalled()
})
