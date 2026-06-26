import {
  shouldMountOrderAlerts,
} from '../../webnegosyo-app/lib/order-alerts-visibility'

/**
 * Regression guard for the App Store 2.1(a) rejection: the merchant app
 * "quits unexpectedly during login attempt with demo credentials".
 *
 * Root cause was the native expo-audio player (OrderAlerts) constructing on the
 * post-login dashboard mount and racing the iOS navigation transition (SIGABRT).
 * The fix keeps OrderAlerts — and therefore every native audio touch — OFF the
 * read-only demo landing path. This locks that invariant so a future edit that
 * drops the `!isDemo` (or the `convexUrl`) guard fails CI instead of shipping a
 * reviewer-facing crash.
 */
describe('shouldMountOrderAlerts', () => {
  it('never mounts in demo mode, even with a convex url (the crash path)', () => {
    expect(
      shouldMountOrderAlerts({ convexUrl: 'https://demo.convex.cloud', isDemo: true }),
    ).toBe(false)
  })

  it('does not mount without a convex url', () => {
    expect(shouldMountOrderAlerts({ convexUrl: null, isDemo: false })).toBe(false)
  })

  it('does not mount when convex url is an empty string', () => {
    expect(shouldMountOrderAlerts({ convexUrl: '', isDemo: false })).toBe(false)
  })

  it('mounts only for a real, live merchant session with a convex url', () => {
    expect(
      shouldMountOrderAlerts({ convexUrl: 'https://tenant.convex.cloud', isDemo: false }),
    ).toBe(true)
  })

  it('treats missing isDemo as non-demo (live) when a url is present', () => {
    expect(
      shouldMountOrderAlerts({ convexUrl: 'https://tenant.convex.cloud' }),
    ).toBe(true)
  })
})
