---
name: qa-full-pass
description: "Full end-to-end QA pass for WebNegosyo on a disposable QA store with its own logins: build the store (seeded with 14 days of real-shaped data), walk the changed feature end to end, run the 'what happens if…' scenarios (orders, payments, vouchers, cancels, branches, stock, loyalty) that check every screen still agrees with every other screen and with the database, then sweep every screen × role × phone/desktop and click every safe button. Use for EVERY testing pass of a new feature or fix, before release, or when asked to 'test everything', 'check nothing looks disconnected', 'go through every screen', or 'what will analytics show if…'."
---

# qa-full-pass

One testing pass = **usual tests + your own store + the feature walked end to end + scenarios + sweep**.
Green Jest is not the finish line; a pass is done when the report says so, with evidence.

All commands from the repo root. Dev server: `:3100`, webpack (never `--turbopack` in a worktree).

## 0. Finish condition (write it down first)

Before testing, state in one line what "done" means for THIS change, e.g. *"a 10% voucher order shows
the same net sales on Reports, Dashboard and the report SQL, phone and desktop, and the cashier still
can't open Reports"*. The final reply quotes it and says met / not met / inconclusive.

## 1. Usual tests

```bash
npm run verify                     # lint + types + SQL runners + Jest for what changed
```

## 2. Your own store (seeders)

```bash
npm run qa:store -- create --who <you>     # ~2 min: store + 5 logins + 14 days of history
npm run qa:store -- info                   # print logins + links again
npm run qa:store -- list                   # every QA store in the DB (and which ones this machine has logins for)
```

What you get (`scripts/qa-store/data.ts`): `QA · <You>'s Kitchen`, slug `qa-<you>-<mmdd>-<4>`, platform
backend, 2 branches (Main, Branch B with its own Iced Coffee price), dine-in/pickup/delivery, Cash + GCash,
14 dishes (variations, add-ons, a ₱0 inclusion, Halo-Halo sold out, Leche Flan with 3 left), 6 ingredients
with recipes and opening stock per branch, vouchers `QA10OFF` / `QA50PESO` / `QAHALFFRIES`, a live combo,
an upgrade, Boost pairings, a live stamp card, 8 regulars with stamps, ~45 orders over 14 days (every
status, both branches, web + POS, paid + unpaid), customers built by the real backfill.

Logins (`owner`, `manager` = legacy full access, `cashier`, `kitchen`, `branch` = locked to Branch B) work on
the web (`http://<slug>.localhost:3100/login`) AND in the merchant app. Passwords live only in
`scripts/qa-store/.stores/<slug>.json` (gitignored, 0600).

The store is built through the production writers (onboarding provisioning, menu importer, payment
service, launch branding, Boost autopilot, starter stamp card, checkout's stock depletion, loyalty
lifecycle, customer backfill), so a QA store that looks wrong usually means a real store would too:
report it.

## 3. Launch the app

```bash
READY_SLUG=<slug> READY_TEXT=Kitchen VERIFY_RUN_ID=<run> .claude/skills/verify-webnegosyo/bin/launch.sh
export EVIDENCE=test-results/verify/<run>
```

Check the machine first: `uptime` (load above ~20) and `sysctl vm.swapusage` (swap nearly full). Either one
makes webpack compiles take minutes to an HOUR (seen 2026-11-24: `/cart` compiled in 4,341 s with 20 GB swap
used) and every `page.goto` times out. The specs check the server before each scenario and fail with
`ENVIRONMENT: … INCONCLUSIVE` instead of blaming the app; close other dev servers / test runs and retry.
Warm the routes you will drive with curl.

## 4. Walk the changed feature (by hand or a spec)

Drive the change as the people who use it: the diner on a phone (390×844) and the merchant on desktop
(1280×800), every button on the changed screens, then read back the rows it wrote
(`npx tsx tests/e2e/qa-store/truth.ts` prints the store's numbers as the owner sees them through RLS).
Chrome MCP is fine for a look: open `http://<slug>.localhost:3100/...` and sign in with the manifest login.

**A new feature ships with its scenario.** Add one to `tests/e2e/qa-store/scenarios.spec.ts`:

```ts
test('S8 <what the person does>', async ({ browser }, info) => {
  const before = await snapshot('s8-before')                 // DB truth + what the screens show
  /* act through the UI: placeOrder(...) as a diner, openOrder()/chooseInSelect() as the merchant */
  await waitForTruth((t) => /* the effect landed */)
  const after = await snapshot('s8-after')
  finish(info, 'S8', '<title>', '<the business rule in one sentence: expect …>', [
    delta('<measure>', '<surface>', before.truth.x, after.truth.x, <expected change>),
    ...coherence(after.truth, after.screens),                // every screen still agrees
  ])
})
```

The `story` is the answer to "what will it look like if this happens" — write it so the owner can read it.
If the feature adds a number to a screen, add it to `readScreens` and to `coherence()` against the SQL.

## 5. Scenarios ("what happens if…")

```bash
npx playwright test -c playwright.qa-store.config.ts scenarios --project=desktop
```

S0 baseline · S1 new guest orders (unpaid) · S2 owner confirms + marks paid · S3 10% voucher · S4 cancel ·
S5 Branch B order (branch price, branch shelf, branch login) · S6 last Leche Flan sells (auto 86) ·
S7 a regular earns a stamp. Each checks the expected change per surface AND the coherence checks:
Reports Net sales = Dashboard Sales = `report_sales_summary` as the owner; Main + Branch B = store; the
Branch B login sees exactly Branch B; Dashboard order count = SQL. Scenarios are stateful and serial:
run them on a fresh or `reset` store, before the sweep (the sweep clicks Save/Publish).

## 6. Sweep (every screen, every role, every safe button)

```bash
QA_ONLY=reports,orders npx playwright test -c playwright.qa-store.config.ts sweep    # what you changed
npx playwright test -c playwright.qa-store.config.ts sweep                           # everything (release; 1-2 h on a dev server)
```

- Screens come from `src/app/[tenant]/**/page.tsx` (`tests/e2e/qa-store/routes.ts`); a new dynamic page
  must get a `PARAM_FILL` entry — `tests/unit/qa-store/route-inventory.test.ts` fails otherwise.
- Roles: guest (storefront) + `QA_ROLES` (default `owner,cashier,kitchen,branch`). Expected access comes
  from `ADMIN_SECTION_PERMISSIONS` + the branch rules, so a refusal that should happen is a pass.
- Phone pass = owner + guest (layout, sideways scroll); role checks on desktop.
- Click pass (owner + guest; `QA_CLICKS=0` turns it off, `QA_MAX_CLICKS` per page): every visible button,
  link, tab, switch in `<main>`, from a settled page. Never clicked: sign out, delete/remove/archive,
  refunds/voids/cancel order, anything that sends a text or a message, payments, printing, external links.
  They are listed as skipped in the report, never silent.

## 7. Merchant app (when `webnegosyo-app/` changed)

```bash
webnegosyo-app/scripts/maestro-qa.sh           # signs in as owner, then cashier; runs .maestro/*.yaml
```

Needs Java (`brew install openjdk`), Maestro (`~/.maestro/bin/maestro`) and a booted simulator with the app.
Exit 3 = a prerequisite is missing → report the app pass **inconclusive**, never passed.

## 8. Evidence + report

`$EVIDENCE/qa/report.html` (built automatically after each Playwright run; rebuild with
`npx tsx tests/e2e/qa-store/report.ts`): scenarios as before → after tables, problems with screenshots,
buttons that broke, the screen × role grid, dead clicks, skips. Raw: `scenarios.jsonl`, `pages.jsonl`,
`findings.jsonl`, `shots/`.

The final reply carries a table: layer · command · result (pass / N problems / inconclusive + why), the
finish condition verdict, and every product bug found (reported, NOT fixed inside the QA run).

## 9. Cleanup

```bash
npm run qa:store -- destroy <slug>        # store + logins + every row (verified: 0 rows in 17 tables)
npm run qa:store -- destroy --stale 7     # forgotten ones
.claude/skills/verify-webnegosyo/bin/cleanup.sh   # stops only the server launch.sh started
```

Keep the store if you'll test again today; `reset` replaces it with a fresh one (new slug + logins, because
caches are keyed by slug).

## Hard rules

- **QA stores only.** Every write/destroy checks slug `qa-…` + name `QA · …` + every login
  `@webnegosyo.test`; never point these specs at a real store. sample-demo stays the verify-webnegosyo store.
- Phones are fake (`+63 900 000 0xxx`). Never type a real number: SMS automations and loyalty codes text people.
- The database is the shared production platform DB. One store at a time per tester, serial specs, live
  probes take `set local statement_timeout = '5s'`.
- A behaviour that depends on an unapplied migration is **inconclusive**, never passed.
- Bugs found are reported with evidence; fixing them is a separate, planned change.
