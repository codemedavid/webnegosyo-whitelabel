# TDD Evidence — App Store 2.1(a): demo-login crash (webnegosyo-app)

**Date:** 2026-06-21
**Branch:** `feat/order-visibility-notifications`
**Rejection:** Guideline 2.1(a) — "quits unexpectedly during login attempt with
demo credentials (not a crash, no logs)" on iPad Air 11" (M3), iPadOS 26.5.

## Source plan

No `*.plan.md`. Journeys derived during this TDD run from the App Review report
and a codebase investigation of the demo-login → dashboard path.

## Diagnosis (what actually happened)

The crash was already root-caused and **fixed in committed code** before this
session:

- `c6d6c89 fix(webnegosyo-app): stop demo mode from force-closing the app`
- `29d16b7 feat(webnegosyo-app): order type + payment ref visibility, ringing notifications`

Layers of hardening already in place on the demo path:

1. **Lazy native audio** — `hooks/useOrderAlerts.ts` builds the expo-audio player
   with `createAudioPlayer()` only on the first *real* new order (inside an
   effect), never at render. The original SIGABRT was `useAudioPlayer()` at
   render racing the iOS `UINavigationController` transition.
2. **Demo guard** — `app/(main)/dashboard.tsx` only mounts `<OrderAlerts>` for a
   live merchant session, so no native audio code runs on the demo landing.
3. **Stable Convex tree** — `lib/convex-provider.tsx` keeps a `ConvexProvider`
   mounted at all times (placeholder client), so flipping `convexUrl`
   `null → url` on "Explore Demo" no longer unmounts/remounts the navigation
   stack mid-transition.
4. **Error boundaries** at root and `(main)` + a global JS error handler that
   swallows non-fatal async throws in production.

**Why Apple still saw the crash:** Apple's own note — *"ensure the binary you
are submitting is being uploaded to be published on the App Store"* — indicates
the binary attached to the App Store version under review predates these fixes
(the fix went to a TestFlight build, an older build is on the review version).
The primary remediation is therefore a release-process action (build fresh →
attach that build → resubmit), documented below.

## User journeys

- As an App Store reviewer, I tap "Explore Demo" and reach the dashboard without
  the app quitting — on iPad and iPhone.
- As the team, a future code change that re-exposes the native audio module on
  the demo path must fail CI rather than ship a reviewer-facing crash.

## Task report

**Lock the demo-mode audio guard as a tested invariant.**

- Extracted the dashboard's inline mount condition (`!!convexUrl && !isDemo`)
  into a pure, unit-tested predicate `shouldMountOrderAlerts(...)` in
  `webnegosyo-app/lib/order-alerts-visibility.ts`, and wired
  `app/(main)/dashboard.tsx` to call it.
- Validation command: `npx jest tests/unit/order-alerts-visibility.test.ts`
  - RED: `Cannot find module '../../webnegosyo-app/lib/order-alerts-visibility'`
    (compile-time RED — intended missing implementation).
  - GREEN: `Test Suites: 1 passed, Tests: 5 passed`.
- Guarantee: `OrderAlerts` (and thus every native audio touch) can never mount
  in demo mode or without a tenant `convexUrl`.

## Test specification

| # | What is guaranteed | Test | Type | Result | Evidence |
|---|--------------------|------|------|--------|----------|
| 1 | Demo mode never mounts OrderAlerts, even with a convex url (the crash path) | `order-alerts-visibility.test.ts` | unit | PASS | `npx jest tests/unit/order-alerts-visibility.test.ts` |
| 2 | No convex url → no mount | same | unit | PASS | same |
| 3 | Empty-string convex url → no mount | same | unit | PASS | same |
| 4 | Live merchant session (url + not demo) → mounts | same | unit | PASS | same |
| 5 | Missing `isDemo` treated as live when url present | same | unit | PASS | same |

## Coverage

`order-alerts-visibility.ts` — 100% stmts / branches / funcs / lines
(`npx jest ... --collectCoverageFrom='webnegosyo-app/lib/order-alerts-visibility.ts'`).

## Known gaps

- The native SIGABRT itself is not reproducible in Jest (it requires the iOS
  native navigation/audio runtime). The unit test guards the *logic* that keeps
  native audio off the demo path; full verification requires a device/simulator
  run of a release build.
- No automated test covers the `ConvexAuthProvider` stable-tree behavior (would
  need a React Native test renderer).

## Release remediation (required to clear the rejection)

1. Build a fresh production binary from current code:
   `cd webnegosyo-app && eas build -p ios --profile production`
   (eas.json `production.autoIncrement: true` bumps the build number).
2. In App Store Connect → the app version under review → **Build** section,
   select the new build (do not leave the old one attached).
3. Submit for review and reply to App Review noting the corrected binary.
4. Verify on a real iPad/simulator with a release build: launch → "Explore
   Demo" → dashboard loads, no quit.
