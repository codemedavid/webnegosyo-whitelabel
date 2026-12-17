# Full end-to-end testing flow: your own QA store, every screen, every button

Status: **PLAN, awaiting owner OK** (2026-11-24). Nothing built yet.

## Goal

Every testing pass, not only the usual unit/SQL tests, also:

1. **Creates a fresh store with its own accounts** (owner + staff) that a person or an agent can log into and use
   like a real merchant and a real diner.
2. **Walks the new feature end to end** on that store (diner → merchant → reports/stock), phone and desktop.
3. **Sweeps everything else**: every web screen loads and every safe button is clicked, as each staff role,
   so a change that breaks some other screen is caught before it ships.

## What exists today (reused, not rebuilt)

| Piece | Where | Limit |
|---|---|---|
| QA seed for ONE fixed store | `scripts/seed/sample-demo-qa.ts` (+ teardown) | only `sample-demo`; shared by everyone; no accounts of your own |
| Browser QA journey | `tests/e2e/sample-demo-qa.spec.ts`, `playwright.qa.config.ts` | 5 journeys, hard-coded to sample-demo |
| Verify skill | `.claude/skills/verify-webnegosyo/` (launch/doctor/drive/evidence/cleanup, `drive/lib.ts` `watch()`) | refuses every tenant but sample-demo; feature recipes only, no sweep |
| Admin login without email | `tests/e2e/admin-session.ts` (service-role magic link → cookies) | one user |
| Merchant app flows | `webnegosyo-app/.maestro/` (8 flows) | Maestro CLI not installed; no account to log into |
| Role rules | `ADMIN_SECTION_PERMISSIONS` / `OPEN_ADMIN_SECTIONS` | not exercised in a browser |

Gaps: no store/accounts of your own, no "every screen + every button" pass, no role matrix in a browser,
app flows never run.

## Design

### 1. QA store seeder: `scripts/seed/qa-store.ts`

```bash
npm run qa:store -- create --who david            # → qa-david-1124-k3f9 (+ prints logins)
npm run qa:store -- list                          # your QA stores, age, accounts
npm run qa:store -- reset qa-david-1124-k3f9      # put the seeded data back after testing
npm run qa:store -- destroy qa-david-1124-k3f9    # delete store + accounts + everything it made
npm run qa:store -- destroy --stale 7d            # sweep forgotten ones
```

**Identity + guard.** A QA store is `slug LIKE 'qa-%'` AND its owner's email ends in `@webnegosyo.test`.
Every write/destroy refuses a store that fails either test, so it can never touch a real store. A unique
slug per run (never a fixed slug, per CLAUDE.md). Platform backend only (`resolveOrderBackend = 'platform'`,
no Convex URL).

**Accounts** (Supabase auth admin, email confirmed, random password printed once and saved to the
gitignored `scripts/seed/.qa-stores/<slug>.json`):

| Account | Role | Proves |
|---|---|---|
| `owner+<slug>@webnegosyo.test` | owner | everything |
| `manager+…` | staff, `permissions: null` (full) | legacy full access |
| `cashier+…` | `pos`, `orders`, `payments` | register path, no reports/costs |
| `kitchen+…` | `orders` only | kitchen screen, no money |
| `branch+…` | branch-locked to Branch B | branch scoping |

You log in at `http://<slug>.localhost:3100/login` (web) or the merchant app with the same email/password.

**Data** (deterministic ids `QA:<slug>:<key>`, so `reset` updates instead of duplicating; built from the
sample-demo seed's shapes):

- 2 branches, hours, tables, order types dine-in / pickup / delivery (flat fee, no Lalamove).
- Payments: cash, GCash (QR image), "pay later".
- Menu: 4 categories, ~14 dishes covering legacy variations, grouped variations, add-on groups, sold-out,
  a per-branch price, a dish with a recipe by size, a ₱0 "served with".
- Inventory: 5 ingredients with receipts (frozen costs), recipes, one that runs out (auto-86).
- Boost Sales on: 1 combo, 1 upgrade, 1 pairing, cart last call.
- Vouchers: % off, ₱ off with minimum, one-item unit-limited.
- Loyalty: active stamp card; 3 members with stamps (fake phones).
- Checkout questions per order type (all optional), Page Designer left unpublished (default pages).
- ~40 historic orders over 14 days, both branches, every status and payment method, so Reports, Customers,
  Product Analytics and Start here all have numbers. Stock spent through checkout's own depletion.
- Subscription `paid_through` +30 days (no hold screen).

**No side effects on real people:** no `push_tokens`, no Messenger page, no SMS device, `sms_consent = false`,
phones `+63 900 000 0xxx`, SMS automations off, Meta pixel off.

### 2. Screen sweep: `tests/e2e/sweep/`

- **Route inventory is generated**, not typed: walks `src/app/[tenant]/**/page.tsx` (76 pages today, 60
  admin) and fills `[itemId]`, `[orderId]`, `[course]`… from the store's manifest. A unit test fails when a
  new page has no param mapping, so **every new screen joins the sweep automatically** (same trick as the
  `ADMIN_SECTION_PERMISSIONS` guardrail).
- **Per page × phone (390×844) + desktop (1280×800):** loads without the error boundary, "not found" or a
  bounce to login; no console errors, page errors, failed or ≥500 requests (via `drive/lib.ts` `watch()`);
  no sideways scroll on phone; screenshot saved.
- **Every button:** on each page, list visible buttons / links / tabs / switches / menu items in the main
  area, click each from a fresh load, then check for a crash, an error toast, a console error or a dead
  click (nothing changed). Dialogs/sheets that open are screenshotted and closed. Because the store is
  disposable, saves and publishes ARE clicked; skipped only: sign out, delete store/account, external
  links, real payment providers, anything that texts or messages a person. Skips are listed in the report,
  never silent.
- **Role matrix:** the route pass runs as owner, cashier, kitchen and branch-locked staff. Allowed pages must
  load; forbidden ones must show the no-access screen (not a crash, not the data). Expected access is read
  from `ADMIN_SECTION_PERMISSIONS`, so the test can't drift from the code.
- **Scope switch:** `--only "reports/**"` or `--changed` (routes whose files changed since `origin/main`, plus
  their layout's siblings) for quick passes; the full sweep before a release.
- **Report:** `test-results/verify/<run>/sweep/report.html` + `.json` — page × viewport × role grid, each
  button's outcome, screenshots linked, failures first.

### 3. Journeys (the "experience it end to end" part): `tests/e2e/journeys/`

Short, real-path specs on the QA store, each asserting the DB afterwards:

1. Diner dine-in: grouped variation + add-ons + voucher → place → thank-you → tracking.
2. Diner pickup with combo + after-add pairing + cart last call.
3. Diner delivery (flat fee) with address + rider note.
4. Loyalty: order with a member phone → stamp earned → card on tracking page.
5. Merchant: new order shows in Orders → confirm → preparing → ready → tracking page follows.
6. Money: Reports today = the orders placed (centavo-exact vs `report_sales_summary`), stock deducted per recipe.
7. Staff: cashier can't open Reports/costs; branch account sees only Branch B orders.

The existing sample-demo journeys move onto the same helpers and take the store from an env var, so they
run on a QA store too.

### 4. Merchant app (simulator)

- Install the Maestro CLI (one-time, `curl -Ls https://get.maestro.mobile.dev | bash`).
- `npm run app:e2e -- <slug>`: logs into the iOS simulator app with the QA owner from the manifest, runs the
  8 existing flows, then the same with the cashier account. Screens + Maestro report into the evidence dir.
- The app on a QA store registers a push token for that store only, so it rings only the simulator.

### 5. The flow itself (written into CLAUDE.md + the verify skill)

Every testing pass, in order, reported as a table with commands + output:

1. **Usual:** `npm run verify` (lint, types, SQL, Jest for what changed).
2. **Fresh store:** `npm run qa:store -- create` (or `reset` your existing one).
3. **Feature walk:** the changed feature driven end to end on that store, phone + desktop, every button of
   the changed screens, DB read-back (prove-it-works).
4. **Sweep:** `npm run qa:sweep -- --changed` for normal changes; `npm run qa:sweep` (full, all roles) before a
   release or for anything touching layout, navigation, auth, permissions or shared components.
5. **App:** `npm run app:e2e` when `webnegosyo-app/` changed.
6. **Cleanup:** `destroy` (or keep it for manual testing; stale ones are swept after 7 days).

Anything not run is reported **inconclusive**. A new screen or feature ships with its journey (or a
param mapping) or the guard test fails.

The verify skill's tenant guard widens from "sample-demo only" to "sample-demo OR a QA store that passes
the identity check", and gains `bin/sweep.sh` + the journeys. `.claude/` is tracked, so it reaches worktrees.

## Owner additions (2026-11-24, approved)

"Go through all the scenarios — what analytics will look like if this happens, what happens if that — make
it a skill, and make sure it doesn't look disconnected." Decisions accepted as recommended: disposable QA
stores on the shared platform DB; Maestro on this Mac; hide `qa-` stores from superadmin (later, optional).

### 6. Scenarios: `tests/e2e/qa-store/scenarios.spec.ts`

Each scenario acts THROUGH THE UI (diner on a phone context, merchant on desktop), then reads every place the
effect shows up and checks two things:

1. **Expected change per surface** (`delta`): report SQL as the owner (`report_sales_summary`, RLS real),
   per branch, as the Branch B login, stock per branch shelf, dish availability, customers, loyalty stamps.
2. **Coherence** (`coherence`): each screen against ITS OWN definition, computed from the rows with the
   product's own functions (Reports Net sales = SQL; Dashboard tiles = `isCompletedSale`; the live strip =
   `summarizeOrderStats`; Main + Branch B = store; Branch B login = owner filtered to B), plus a `!` note
   whenever the same day reads as different "sales" numbers on different screens — correct by definition,
   but what an owner would call disconnected.

S0 baseline · S1 guest orders online (unpaid) · S2 owner confirms + marks paid · S3 10% voucher · S4 cancel ·
S5 Branch B order (branch price, branch shelf, branch login) · S6 last Leche Flan sells (auto 86) ·
S7 a regular earns a stamp. Output: `scenarios.jsonl` → "What happens if…" tables in `report.html`.
A new feature adds its scenario (template in the skill).

### 7. The skill: `.claude/skills/qa-full-pass/SKILL.md`

Finish condition → usual tests → your own store → walk the feature → scenarios → sweep → app (Maestro) →
report → cleanup. Linked from CLAUDE.md "Verification on every change".

## Files (as built)

`scripts/qa-store/{lib,data,build,cli}.ts` (+ `.stores/` gitignored manifests with logins),
`tests/e2e/qa-store/{qa,routes,truth,scenarios.spec,sweep.spec,report}.ts`, `playwright.qa-store.config.ts`,
`tests/unit/qa-store/{route-inventory,qa-store-data}.test.ts`, `webnegosyo-app/scripts/maestro-qa.sh`,
`webnegosyo-app/.maestro/helpers/sign-in-qa-store.yaml`, `.claude/skills/qa-full-pass/SKILL.md`.
Changed: `package.json` (`qa:*` scripts), `.gitignore`, `CLAUDE.md`, verify-webnegosyo `launch.sh`
(`READY_SLUG`/`READY_TEXT`). No migration.

## Files (original plan)

New: `scripts/seed/qa-store.ts`, `scripts/seed/qa-store-lib.ts` (+ `qa-store-data.ts`),
`tests/e2e/sweep/{routes.ts,sweep.spec.ts,buttons.ts,report.ts}`, `tests/e2e/journeys/*.spec.ts`,
`playwright.sweep.config.ts`, `tests/unit/e2e/route-inventory.test.ts`, `webnegosyo-app/scripts/maestro-qa.sh`.
Changed: `package.json` scripts, `tests/e2e/admin-session.ts` (any user), verify skill (`SKILL.md`, `doctor.sh`,
`db.mjs` guard, `features/README.md`), `scripts/seed/README.md`, `CLAUDE.md` (Verification section), `.gitignore`.
No migration.

## Risks

- **Writes go to the shared production database.** Kept small (one store ≈ a few hundred rows), guarded by
  the slug + email check, destroyed after use, stale sweep after 7 days. Triggers still fire (push, wallet
  sync, Messenger order update) but have no recipient.
- **QA stores appear in superadmin lists/analytics** until destroyed. Optional: hide `qa-%` slugs there.
- **Full sweep is slow on a dev server** (~76 pages × 2 sizes × 4 roles + clicks: est. 40-90 min). Hence
  `--changed` for everyday passes. Runs serially, one browser, so DB load stays low.
- **Dead-click detection is heuristic**; first runs will need an allow-list for buttons that legitimately
  do nothing visible. Those go in the report, reviewed once.

## Phases

1. Seeder + accounts + `list/reset/destroy` (proved: create, log in as each account, destroy leaves 0 rows).
2. Route inventory + page sweep + guard test.
3. Button pass + report.
4. Role matrix.
5. Journeys (+ port the sample-demo ones).
6. Maestro wiring for the app.
7. CLAUDE.md, verify skill, README, memory.

## Decisions for the owner

1. **Disposable QA stores on the shared platform DB (recommended)** vs a Supabase branch database (fully
   isolated, but costs per hour and its schema would differ from production because of unapplied
   migrations, so a pass there proves less).
2. Install the Maestro CLI on this Mac for app flows? (recommended yes)
3. Hide `qa-%` stores from superadmin lists/analytics? (recommended yes, small change)
