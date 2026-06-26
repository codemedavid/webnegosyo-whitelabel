/**
 * Decides whether the new-order alert host (`OrderAlerts`) may mount.
 *
 * This is a deliberate safety gate, not a cosmetic one. `OrderAlerts` lazily
 * constructs a native expo-audio player; allowing it onto the read-only demo
 * landing path is what caused the App Store 2.1(a) crash ("quits unexpectedly
 * during login with demo credentials") — the native audio module raced the
 * post-login iOS navigation transition and hard-crashed (SIGABRT).
 *
 * Rules (both must hold):
 *  - a real tenant `convexUrl` is present (a live merchant session), and
 *  - the session is NOT the read-only demo.
 *
 * Kept as a pure function so the invariant is unit-testable and a future edit
 * that drops a guard fails CI instead of shipping a reviewer-facing crash.
 */
export interface OrderAlertsVisibilityInput {
  convexUrl: string | null | undefined;
  isDemo?: boolean | null;
}

export function shouldMountOrderAlerts({
  convexUrl,
  isDemo,
}: OrderAlertsVisibilityInput): boolean {
  return Boolean(convexUrl) && !isDemo;
}
