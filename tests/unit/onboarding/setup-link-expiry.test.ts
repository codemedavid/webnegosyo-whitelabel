import {
  ONBOARDING_LINK_TTL_DAYS,
  isOnboardingLinkOpen,
  onboardingLinkExpiry,
} from '@/lib/onboarding/token'

const NOW = Date.parse('2026-12-15T00:00:00.000Z')

describe('paid-customer set-up link expiry', () => {
  it('lasts two weeks from when it is made', () => {
    expect(ONBOARDING_LINK_TTL_DAYS).toBe(14)
    expect(onboardingLinkExpiry(NOW)).toBe('2026-12-29T00:00:00.000Z')
  })

  it('opens before its expiry and stops after', () => {
    const tokenExpiresAt = onboardingLinkExpiry(NOW)
    expect(isOnboardingLinkOpen({ status: 'awaiting_details', tokenExpiresAt }, NOW)).toBe(true)
    expect(isOnboardingLinkOpen({ status: 'awaiting_details', tokenExpiresAt }, NOW + 15 * 86_400_000)).toBe(false)
  })

  it('keeps links made before expiry existed working', () => {
    expect(isOnboardingLinkOpen({ status: 'awaiting_details', tokenExpiresAt: null }, NOW)).toBe(true)
    expect(isOnboardingLinkOpen({ status: 'awaiting_details' }, NOW)).toBe(true)
  })

  it('treats an unreadable date as expired', () => {
    expect(isOnboardingLinkOpen({ status: 'awaiting_details', tokenExpiresAt: 'soon' }, NOW)).toBe(false)
  })

  it('stays open once the buyer has handed in their details, so they can follow the build', () => {
    const expired = '2026-01-01T00:00:00.000Z'
    expect(isOnboardingLinkOpen({ status: 'building', tokenExpiresAt: expired }, NOW)).toBe(true)
  })
})
