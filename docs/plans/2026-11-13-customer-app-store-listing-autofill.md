# Customer app: store listing filled from templates, sent by API

Status: APPROVED 2026-11-13 (owner: "ok Philippines, app studio, ok, automatic, leave alcohol out"). Phase A1 built on feat/customer-app-store-listing; A2 (sending by API) and B (screenshots) next.
Goal "Customer app: one codebase…", after P9 (build pipeline, merged #138).

## Goal

After the one-time manual step per store (create the app record in App Store
Connect and in Play Console, Play's first upload), everything a store asks for
is filled by us: App Studio drafts it from templates + the store's own data, the
superadmin reads it over, and **Send to stores** writes it through the official
APIs. An iOS release is then: Build → (TestFlight) → **Submit for review** →
**Release**.

## What the APIs can and can't fill (checked 2026-11-13)

| Item | iOS (ASC API key, set) | Android (Play service account, set) |
|---|---|---|
| Create the app record | **No** (API refuses create) — manual, once | **No** — manual, once |
| First upload | — | **No** — manual, once (Play rule) |
| Name, subtitle / short description, description, keywords, promo text | Yes (appInfoLocalizations, appStoreVersionLocalizations) | Yes (edits.listings) |
| Support, marketing, privacy policy links; contact email/phone | Yes | Yes (edits.details) |
| Category, content rights, age rating questionnaire | Yes (appInfos, ageRatingDeclarations) | Category yes; **content rating questionnaire no** |
| Screenshots, icon, feature graphic | Yes (screenshot sets) | Yes (edits.images) |
| Price (free) + countries | Yes (appPriceSchedules, appAvailabilities) | Countries per track yes |
| Privacy labels ("App Privacy" / "Data safety") | **No** (fastlane needs an Apple ID session) — manual, once; we print the exact answers | **Yes** (applications.dataSafety, CSV) |
| App Review contact + demo sign-in + notes | Yes (appStoreReviewDetails) — uses the P3 review number | App access: **no** (Console only) — we print it |
| Target audience, ads, news, government, financial declarations | n/a | **No** — manual, once; we print the answers |
| Attach build + submit for review | Yes (reviewSubmissions) | Yes (edits.tracks + commit) |
| Release after approval | Yes (manual release via API) | Yes (track promotion) |

So the leftovers are once per app and are copy-the-answer jobs: Apple App Privacy (~3 min),
Play "App content" (content rating, target audience, ads, app access, declarations ~10 min).
App Studio shows each with our answers and a link straight to the page.

## Templates (one set, per-store values filled in)

`src/lib/app-store-listing/templates.ts` (pure, tested): every field from store
data, never invented. Tokens: `{store}`, `{city}`, `{order_types}` (only those
on offer), `{top_dishes}` (best sellers, ≤3), `{has_loyalty}`, `{has_delivery}`,
`{payment_methods}`. English (store search is English), light, no prices, no
claims ("best", "#1", ratings, years) — same honesty gate as launch-copy.ts.

- Subtitle ≤30, promo ≤170, keywords ≤100 (store name, city, cuisine words,
  "order", "delivery", "pickup", "rewards" — no competitor names), description ≤4000.
- Play short description ≤80, full ≤4000.
- Copyright `2026 {legal name}`; category Food & Drink.
- Age rating: all "none" → 4+ / Everyone (no alcohol flag unless the menu has
  an alcohol category → 17+? see decision 5).
- Review notes: how to sign in with the review number, what to try, who to call.
- Data safety CSV + Apple privacy answers: generated from what the app really
  collects (phone, name, order history, push token, approximate location only
  for delivery pins, loyalty), "not sold", "not used for tracking", "deletion
  available" — one source (`privacy-facts.ts`) so both stores and our policy page
  say the same thing.

Stored in `tenant_apps.listing` (already exists, jsonb) — extended schema; a
blank field falls back to the template at send time, so a store never sends empty.

## Pages the stores require (we host them)

- **Privacy policy for the app**: `https://<store>.webnegosyo.com/app/privacy` —
  built from `privacy-facts.ts`, store as seller, WebNegosyo as processor. Wording
  needs the owner's OK (decision 3).
- **Account deletion (Play requires a web link)**: `/app/delete-account` — sign in
  with the phone code (P3 OTP), confirm, same delete as the app's Account tab.
- **Support**: `/app/support` — store contact + order help.

## Screenshots

Rendered from the real app screens in App Studio's phone preview (the same
components the app uses), with the store's menu, colours and logo, captured by
headless Chrome in the build workflow at the stores' sizes (iPhone 6.9"
1320×2868; Play phone 1080×1920; Play feature graphic 1024×500 from the
brand + logo). 5 shots: Home, Menu, Item, Rewards, Order tracking. Optional
caption band per shot from a template. (Decision 2.)

## Where it runs

A second workflow `store-listing.yml`, dispatched from App Studio exactly like
builds (one-time token + CI secret, same routes pattern). The Apple and Play
keys stay in GitHub secrets only (never in Vercel). It: fetches the listing
snapshot → renders screenshots → pushes iOS metadata + screenshots → pushes Play
listing + images + data safety → reports a per-item result (sent / refused +
the store's message) to App Studio.

## App Studio (Store tab)

1. **Listing** (prefilled from templates; edit any field; character counters).
2. **Send to stores** → per-item ticks.
3. **One-time checklist**: create app record (values to copy), Play first upload
   (download the .aab), Apple App Privacy answers, Play App content answers —
   each with a **Check** that asks the API (ASC app found → Apple ID saved
   automatically; Play app reachable).
4. After a build is in TestFlight / internal: **Submit for review** (picks the
   latest build, iOS) / **Send to production** (Android, once the closed-test
   rule is met), then **Release** after approval.

## Proof

- Jest: templates (limits, no invented claims, only real order types), CSV
  against Google's column list, listing schema.
- Live: send the listing to a real test app on both stores and read it back
  through the API; screenshots checked for size.
- Browser: Store tab on sample-demo.
- Inconclusive until a real review: Apple/Google acceptance of the copy and shots.

## Decisions (owner, 2026-11-13)

1. **Countries**: Philippines only.
2. **Screenshots**: rendered from App Studio. Caveat found while building: the App Studio phone is a
   schematic Home only, so Menu / Item / Rewards / Tracking shots need real screens (see Phase B).
3. **Privacy wording**: OK — store = seller, WebNegosyo runs the app. Contact `webnogosyo3@gmail.com`
   (the platform /privacy page's contact).
4. **After Apple approves**: release automatically (`releaseType AFTER_APPROVAL`).
5. **Alcohol**: kept out of every app's menu (catalog AND order check), not rated 17+. Detection by name
   (`src/lib/app-store-listing/alcohol.ts`, tuned on the real platform menus), corrected per app in App
   Studio › Menu (`tenant_apps.menu_rules`, migration 20261113160000, applied + probed). Web storefront untouched.

## Phase A1 (built)

- `alcohol.ts` + `tenant_apps.menu_rules`; `projectAppCatalog` and `draftToOrderLines` drop alcohol (linked
  options too, judged by their own section); App Studio › Menu lists what is hidden and why, with
  Not alcohol / Mark as alcohol / Undo.
- `templates.ts` (pure): subtitle, Play short, promo, description, keywords, copyright, review notes from
  the store's own facts; blank listing fields show it as grey text and send it.
- `privacy-facts.ts`: one list for the privacy page, Apple App Privacy and Play Data safety.
- Hosted pages `/app/privacy`, `/app/support`, `/app/delete-account` (404 for stores without an app); the
  delete page signs in with the texted code and calls the app's own `/api/app/v1` routes.
- Store listing tab: new fields (Play short description, marketing link, copyright, review notes) +
  "Once per app: store forms" with every manual answer written out.

