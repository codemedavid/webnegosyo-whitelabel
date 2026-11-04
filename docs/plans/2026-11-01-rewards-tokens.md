# Rewards tokens: stamps + points together, voucher wallet, Spin the Wheel, Scratch card

Status: **PLAN — awaiting owner approval. No code written.**
Date: 2026-11-01. Platform Supabase stores only (Convex / tenant-Supabase stores: switch refused, see §9).

Inputs: six parallel reviews — market research, Apple/Google Wallet research, loyalty code map,
voucher/order-hook code map, UI/UX design, system architecture. Sources are cited inline.

---

## 1. The idea in one paragraph

A **token** is anything a diner earns that brings them back: stamps, points, spins, scratch cards,
and the vouchers those games pay out. Diners "pay" for tokens with **their phone number** (and, later,
optionally name/birthday, each with its own consent). The merchant switches tokens on, sets the
prizes and odds, decides how tokens are earned ("every ₱100 = 1 spin", "+1 spin for any Milk Tea"),
and orders how they appear after the order. Diners see one calm rewards stack, keep won vouchers in
"My rewards", use them online or at the counter, and can put their card and each voucher in
Apple / Google Wallet — where a used voucher greys out and can't be used again.

## 2. What already exists (so we extend, not rebuild)

| Piece | Today | Implication |
|---|---|---|
| Stamps **and** points | Same loyalty tables; `loyalty_programs.earn_mode = 'stamp' \| 'points'`. Several programmes can be live at once; `planEarning` earns on all. | Points already work. But diner pages show only ONE (`selectLiveProgram`). |
| Earn path | `runLoyaltyForOrder` (lifecycle.ts) from 5 callers + `orders_loyalty_recovery` trigger → `loyalty_earning_jobs` → 1-min cron. Qualifies on online *fulfilled* / POS *paid*. Cancel = `reverse` row, unused rewards voided. | Games hook in **here**, get the recovery cron for free. |
| Points ledger manual entry | `correction` row with `request_id` cannot double-write. | A "50 points" prize credits through it. No new ledger kind. |
| Vouchers | Shared tenant-wide codes; `redeem_voucher`; `discount.ts` engine. **No per-person voucher.** | Wallet vouchers = per-person *instances* of a voucher *template*. Same engine. |
| Wallet passes | One `storeCard`/`LoyaltyObject` **per programme per member**; pg_net sync; hash watermarks. | Stamps + points today = **two passes**. Must become one card per store. |
| Tracking page | Status hero → Ring me → loyalty card (`loyalty_position`) → pickup → timeline → receipt. One phone field (`LoyaltyStampCard`). | The stack replaces the single loyalty slot. |
| Games | Nothing (no spin/scratch/prize code anywhere). | Net new engine. |

**Existing defects found on the way (fix in Phase 3, because won vouchers inherit them):**
1. A plain cancel (`updateOrderStatus`) never gives a voucher use back — only `execute_refund` does.
2. The POS never sends `customerKey`, so `usage_limit_per_customer` isn't enforced at the counter.
3. Checkout's `customer_key` is a bare `+63…`/email; loyalty's is `phone:+63…` (comment in `apply.ts:95` says they match — they don't).
4. Security note (separate ticket): `get_customer_order(uuid)` is granted to anon and returns the full order row.

## 3. Research — what we copy, what we avoid

**Copy**
- **Stamp Me's model**: a game isn't a separate programme the diner has to understand — it rides on ordering ("You earned 2 spins").
- **Shopee/Grab "My Vouchers"**: saved automatically, soonest-expiry first, "2 of 3 uses left", Used/Expired folded away, checkout suggests the best one.
- **Antavo/Gameball/Open Loyalty engines**: weighted slices, per-prize total + daily stock, a never-runs-out fallback prize, **server decides, client only animates**, a sold-out prize stays on the wheel greyed "Claimed".
- **Square clawback**: cancel/refund takes back *unplayed* spins and *unused* prizes; never claws back what was already used.
- **Starbucks rules**: fixed published earn ratio, play caps per day.

**Avoid**
- A "You won!" that then fails because stock ran out (Antavo's failure mode) — stock is checked *inside* the draw.
- Near-miss animation (pointer crawling past the jackpot). Land cleanly in the segment.
- Odds that aren't real (blank weight → equal slices). Integer weights, validated to 100%.
- Bundling SMS consent into "spin to play" (Data Privacy Act RA 10173 / NPC). Separate unticked box.
- Pop-ups on the menu. Games live after checkout, on the tracking page and in My rewards.
- **Selling spins** for money or bought points → gambling/lottery territory. Never.

**Legal (not legal advice — needs a PH lawyer / DTI regional office before launch)**
- RA 7394 Art. 116 / DTI DAO 10-02: chance-based sales promotions need a **DTI permit before launch**; the *merchant* is the sponsor (each store files). The in-store exemption very likely doesn't cover a public web storefront. McDonald's PH ran its 2026 in-app scratch card under "Per DTI Fair Trade Permit No. FTEB-257024".
- DTI reviews electronic promos' software and prize database → our draw must be auditable (frozen odds per version, stored random draw).
- Prizes claimable ≥ 60 days; won prizes honoured even if the promo is cancelled; mechanics changes need approval → **live versions are locked**.
- **Product consequence:** a game can't go **Live** without a permit number + promo dates; before that it runs in **Test mode** (staff phones only). We generate the public mechanics page (prizes, exact odds, earn ratio, dates, permit no.).

## 4. Diner experience

### 4.1 Rules of the stack (tracking page)
1. **Status always wins.** Header, status hero, Ring me stay first. When status is `ready`, the pickup code jumps **above** rewards.
2. **One lead card, the rest compact.** First enabled module renders full; others are 64px rows that expand in place. Max 1 full + 3 rows.
3. **One phone field per page**, in the lead card. Other rows show 🔒 "Unlocks with your number".
4. **Points live beside stamps** — a `⭐ 120 pts` chip in the stamp card's band, `+28 pts` next to `+1 stamp`. Points-only stores: points becomes the lead card with a progress bar.
5. **Prizes unlock when the order is done** (same rule as stamps). See decision D1.

Default order: Stamps (+points chip) → Game → My rewards peek. Merchant can drag to reorder.

```
390px, everything on
┌──────────────────────────────────────┐
│ [logo] Kape Kanto        #014 ● LIVE │
│ ▓▓ Preparing your order ▓▓▓▓▓▓▓▓▓▓▓▓ │
│ ▓▓ Hi Ana · ready in ~12 min ▓▓▓▓▓▓▓ │
│ ( 🔔 Ring me when it's ready )       │
│┌────────────────────────────────────┐│
││ STAMP CARD            ⭐ 120 pts   ││
││ ● ● ● ● ○ ○ ○ ○   4 of 8           ││
││ +1 stamp · +28 pts from this order ││
│└────────────────────────────────────┘│
│┌────────────────────────────────────┐│ ← fold
││ 🎡 You earned 2 spins   [Spin now] ││
│└────────────────────────────────────┘│
│┌────────────────────────────────────┐│
││ 🎟 2 rewards saved        [View ›] ││
│└────────────────────────────────────┘│
│ Pickup code · Timeline · Receipt     │
└──────────────────────────────────────┘
```

### 4.2 The info-for-token moment (no phone yet)
```
│ STAMP CARD                         │
│ ○ ○ ○ ○ ○ ○ ○ ○  Get 1 stamp + 2 spins
│ MOBILE NUMBER                      │
│ 🇵🇭 [ 0917 123 4567          ✅ ]  │
│ [   Save & unlock my rewards   ]   │
│ For your Kape Kanto rewards only.  │
│ ☐ Text me deals (STOP to quit)     │
```
Payoff before price ("Get 1 stamp + 2 spins"). One required field. Promo consent separate and unticked.
Birthday is asked **after the first win** in the reveal sheet ("Add your birthday for a treat 🎂 · Skip") — never two optional asks at once. Never a modal; never blocks status.

### 4.3 Spin the Wheel
```
│ 🎡 Spin the wheel   2 left   🔇    │
│              ▼                     │
│        ╱ ₱50 │ Free ╲              │  280px wheel, 4–12 segments
│      ╱Try ╲  │ drink ╲             │  brand accent + tints
│     │again ( SPIN ) ₱20│           │  72px hub button
│      ╲ 10% ╱ │ Fries ╱             │
│ Tap or flick · See prizes & odds   │
```
- Tap hub or flick (release > 0.6 px/ms). Request goes out with an idempotency key; the wheel winds up immediately to hide latency; the server returns the segment; land at N turns + segment centre ± 35% (never on a line). Ease-out ~3.4s, small 6° settle.
- Tick per segment; Android haptic `vibrate(8)` (capped), win `[20,40,20]`. Sound **off** by default.
- Error / >6s: wheel eases back, "Couldn't spin. Your spin is still here." (credit not spent).
- Reduced motion: no rotation — winning segment fades in, sheet opens.
- A11y: hub is a `button` ("Spin the wheel, 2 spins left"); `aria-live` announces the result; focus moves to the sheet.
- Sold-out prize: greyed "Claimed" on the wheel, never lands there.

**Reveal sheet**
```
│   🎉 You won ₱50 off!              │
│   Min. ₱200 · ends Nov 15          │
│   ✓ Saved to your rewards          │
│   Unlocks when your order is done  │
│ [   Use on my next order   ]       │
│ [  Add to Apple / Google Wallet ]  │
│ Spin again (1 left)                │
│ 🎂 Add your birthday for a treat › │
```
"Try again" with dignity: neutral icon, no red — "Not this time — your stamp still counts." / "Sa susunod! Bilang pa rin ang stamp mo."

### 4.4 Scratch card
Brand-gradient foil with logo pattern on a `<canvas>`, 300×170; finger brush 22px; `touch-action:none` only on the canvas (gutters keep the page scrollable); auto-reveal at 50% (sampled on a 24×24 grid); **"Reveal without scratching"** always visible (a11y). Outcome decided by the server when the card opens; scratching only reveals it. Collectibles keep their foil edge on a "Scratched" shelf.

### 4.5 My rewards (`/[tenant]/loyalty`)
```
│ My rewards                         │
│ READY TO USE (2)                   │
│┌──────────────╮┌──────────────────┐│
││  ₱50 OFF     ││ Min ₱200         ││  ticket shape
││  from a spin ◖◗ Ends in 5h  ⏱    ││
││              ││ 2 of 3 uses left ││
│└──────────────╯└──────────────────┘│
│ [Use online]  [Show at counter]    │
│ YOUR CARDS  ● ● ● ● ○ ○ ○ ○ ⭐120  │
│ USED & EXPIRED ▾                   │
│ ░ ₱20 off · Used Oct 28 ░          │
```
- Countdown flips to "Ends in 5h" under 24h. Used/expired: grayscale, dated stamp, folded.
- **Show at counter**: full-screen white QR + 6-char mono code ("turn up brightness").
- **Checkout**: "🎟 You have ₱50 off — [Apply]" suggests the best eligible one for this cart; "Change" lists the rest. Never auto-applied silently. The voucher engine stays the authority.

All diner strings are `storefront_labels` keys (`rewards.*`, EN + Taglish defaults). All colours via new `--trk-*` keys (`wheel_*`, `scratch_*`, `ticket_*`) under the tracking-theme contract test; Studio gets fields for them.

## 5. Apple / Google Wallet

**Decision: one member card per diner per store + one pass per won voucher.** Spins/scratch stay on the web (not passes).

| Situation | Apple | Google |
|---|---|---|
| Stamps + points | `storeCard`: header `POINTS 1,240`; strip = stamp grid (logo stamps); row `STAMPS 7/10 · NEXT ₱200 off · VOUCHERS 2` | `LoyaltyObject`: `loyaltyPoints` = Points 1240, `secondaryLoyaltyPoints` = Stamps 7/10 (made for this), hero = strip |
| Points only | `storeCard`: primary `POINTS 1,240` over a brand strip with a progress bar along the bottom edge ending in 🎁; row `TO GO 760 · NEXT Free latte · VOUCHERS 2` | `loyaltyPoints` only, hero = progress strip |
| Stamps only | today's card + `VOUCHERS n` once vouchers exist | today's object |
| Voucher active | `coupon`: header `EXPIRES 30 NOV`; primary `₱100 OFF` over ticket art; `MIN SPEND · WON ON Spin the Wheel`; `expirationDate`; branch `locations` (lock screen) | `OfferObject` with `validTimeInterval`, ticket hero, QR |
| Multi-use | header `USES LEFT 2/3`, ●●○ pips in the art, changeMessage "%@ uses left" | text module "Uses left 2 of 3" |
| Used | `voided: true`, header `USED 31 OCT`, grey hatched art, no barcode → Wallet files it under Expired | `state = COMPLETED` |

```
┌──────────────────────────────────┐   ┌──────────────────────────────────┐
│ [LOGO] Kape Ni Juan  POINTS 1,240│   │ [LOGO] Kape Ni Juan EXPIRES 30 NOV│
│ ◉ ◉ ◉ ◉ ◉ ◉ ◉ ○ ○ 🎁             │   │ ₱100 OFF                         │
│ STAMPS   NEXT REWARD    VOUCHERS │   │ ◖══════ ₱ ticket art ═════◗      │
│ 7/10     ₱200 off           2    │   │ MIN SPEND          WON ON        │
│            ▄▄▄▄▄▄▄ (QR)          │   │ ₱300               Spin the Wheel│
└──────────────────────────────────┘   │            ▄▄▄▄▄▄▄ (QR WNVC1)    │
                                       └──────────────────────────────────┘
```

- Art is server-rendered PNG (sharp), **no text in images** (Apple HIG; serverless fonts unreliable), brand colour + logo; Google hero 1032×336 via a signed, identity-free, cacheable `/api/loyalty/passes/art/...png?sig=` route.
- Back of every pass gets contact details (Apple requires them; today's back has none).
- **The server is the gate, not the pass.** A voided pass is cosmetic; redemption checks `uses_left` atomically.
- Migration of existing passes: re-key `loyalty_wallet_passes` to `(tenant_id, customer_key)` with `kind member|voucher`. Existing serials keep their row (Apple updates by serial). A member holding two old programme passes keeps the oldest as the combined card; the other is pushed once as voided with "Moved to your Kape Ni Juan card" on the back.
- Google: member card also lists live vouchers in `linkedOfferIds` (bonus; the win screen's "Add to Wallet" is the real path).
- Second Apple pass type id for coupons (`APPLE_WALLET_VOUCHER_PASS_TYPE_ID`, falls back to the loyalty one); `apple-ws-handler` accepts both.

## 6. Merchant experience (web admin)

The Loyalty section becomes **Rewards** (same `loyalty_manage` permission, same route `/[tenant]/admin/loyalty`; existing Members/Activity tabs stay). Boost Sales house style: one list, one `EditorShell` sheet per row, live previews that render the real diner components.

```
│ Rewards                 [Preview]  │
│ What diners see after ordering     │
│ ≡ ● Stamp card     4 live    [On]  │
│ ≡ ● Points         ⭐ chip    [On]  │
│ ≡ ○ Spin the wheel  Test mode [Edit]│
│ ≡ ○ Scratch card               [Off]│
│ Drag to reorder — top shows first  │
├─ Spin the wheel ───────────────────┤
│ PRIZES          Chance  ≈1 in  Stock│
│ ₱50 off         [ 5 %]   20    [50]│
│ Free drink      [10 %]   10    [∞ ]│
│ ₱20 off         [25 %]    4    [  ]│
│ Try again       [60 %]  ~2   (fallback)
│ ⚠ Total 95% — [Put 5% on Try again]│
│ (live wheel preview)               │
│ HOW THEY EARN SPINS                │
│ Every ₱[100] spent = [1] spin      │
│ + [1] spin when they order [Pick ▾]│
│ Max [3] per order · [5] per day    │
│ BUDGET  Stop prizes after ₱[2,000]/mo
│ COST  ~780 spins/mo → ₱1,200–2,000 │
│       (~1.4% of last 30 days' sales)│
│ GO LIVE  DTI permit no. [________] │
│          Dates [Nov 1]–[Dec 31]    │
│ [Save]   [Go live]                 │
```
- Odds shown as % and "about 1 in N"; total ≠ 100% warns with a one-tap fix; "Try again" > 60% warns ("most spins win nothing — diners may stop playing").
- Prizes: points (needs a live points programme), voucher (pick or create a **wallet-only** voucher template — reuses the voucher editor), free item (a template = 100% off one unit of the dish), collectible, nothing.
- Cost estimate from the last 30 days of paged platform orders.
- Once live, editing creates a new version (DTI: mechanics changes need approval; the UI says so).
- Manual "Give a voucher" from a member's page (support/goodwill), audited.

## 7. System design

### 7.1 Tables (new; RLS on; all writes service-role or definer RPC)
- `reward_games(id, tenant_id, kind wheel|scratch, name, status draft|test|active|paused|ended, current_version_id, starts_at, ends_at, dti_permit_no, …)`
- `reward_game_versions(id, game_id, version, earn_rules jsonb, odds_hash)` — immutable (copy `loyalty_program_versions_immutable`).
- `reward_game_prizes(id, version_id, slot_key, weight int > 0, kind points|voucher|free_item|collectible|nothing, payload jsonb, is_fallback, cap_total, cap_per_day, sort)` — exactly one fallback per version (partial unique).
- `reward_prize_counters(game_id, slot_key, period 'total'|'YYYY-MM-DD' Manila, used)`.
- `reward_game_credit_grants(…, customer_key, source order|manual, order_backend, external_order_id, request_id, granted, remaining, expires_at, reversed_at)` — unique per (game, order); unique request_id. **Grants, not a balance**: each play records the grant it spent, so clawback is exact and nothing goes negative.
- `reward_game_plays(…, idempotency_key, funded_by_grant_id, picked_slot, awarded_slot, draw_r, draw_total, out_of_stock[], reward_id, ip_hash)` — unique (tenant, customer, idempotency_key). Audit trail.
- `customer_rewards(id, tenant_id, customer_key, customer_id, kind, source play|manual|birthday, source_play_id unique, voucher_id → template, code, uses_total, uses_left, status active|pending|used|expired|voided|pending_credit|credited, expires_at, collectible_id, terms jsonb snapshot)` — **the wallet**.
- `customer_reward_uses(reward_id, order_backend, order_id, amount_centavos, channel, reversed_at)` unique (reward, order).
- `vouchers.audience 'public'|'wallet'` — wallet templates can't be typed at checkout (`findByCodes … audience='public'`).
- `loyalty_store_settings.reward_modules jsonb` — ordered `[{kind: stamps|points|game|wallet, ref?}]`.
- `customer_consents(tenant_id, customer_id, purpose, text_version, granted_at, source)` + `customers.birthday date` (Phase 5).
- `loyalty_wallet_passes`: + `kind`, nullable `program_id`, `customer_reward_id`, stored Google ids; re-keyed unique indexes.

One customer identity everywhere: `customer_key = 'phone:+63…'` (and fix checkout's mismatch).

### 7.2 The draw — `play_reward_game` (definer, **service role only**)
Called by `POST /api/rewards/play`, which derives `customer_key` itself from a tracking token or a verified wallet session — **never a typed phone**. In one transaction under a per-(game, customer) advisory lock:
1. Idempotency replay returns the same outcome.
2. Rate limits (per customer, per IP hash, per tenant).
3. Game active (or test + staff phone), version = current.
4. Spend 1 credit from the soonest-expiring live grant; none → `no_credits`.
5. Draw with `gen_random_bytes` (rejection sampling, no modulo bias) over the **full advertised weights**.
6. Stock: conditional `used < cap` update on total + today; sold out → fallback prize. (Published odds stay true upper bounds.)
7. Write play + reward; return only `{slot, label, reward{kind, code, expiresAt}}` — never weights or ids.
Pure TS twin `src/lib/reward-games/draw.ts`, pinned to the SQL by a property test.

### 7.3 Earning
`src/lib/reward-games/earn.ts` (pure): `floor(netCentavos / perSpend) × creditsPerStep` + item/category bonuses on paid units, capped per order; per-day cap enforced in `grant_reward_game_credits`. Hooked by a new `runCustomerRewardsForOrder` (loyalty first, then games) that the 5 existing callers switch to — the recovery cron covers games automatically.
Cancel/refund (`reverse_reward_game_order`): grant's remaining → 0; unused prizes it funded → voided (points prize reversed by correction); used prizes kept and listed in "Needs a look".

### 7.4 Redeeming a wallet voucher
- `VoucherLookup.findWalletRewards(tenant, codes, customerKey)` maps an instance onto a normal `Voucher` (template rules + instance code/expiry). Online: honoured only if the order's phone owns it (`not_yours` otherwise). POS: scanning its pass/QR (`WNVC1.<serial>`) proves possession.
- `redeem_wallet_reward` (definer, affected-rows checked): `uses_left − 1` (→ `used` at 0) + `customer_reward_uses` + a `voucher_redemptions` row on the template, so reports keep **one** definition.
- `discount.ts` untouched. Old registers only see wallet rewards when they send `X-Voucher-Features: units,wallet`.
- Cancel gives the use back (`reverse_order_voucher_uses`, 7-day grace if it expired meanwhile) — and fixes the same gap for public vouchers.

### 7.5 Permissions
No new staff key: setup/odds/manual grants/voids = `loyalty_manage`; winners list (phones) = `customers`; counter redemption = like vouchers today. If the owner later wants separate access, add `games_manage` (implied by `loyalty_manage`) across the 4 registries.

## 8. Phases (each ships on its own)

| # | Phase | Ships | Needs |
|---|---|---|---|
| 1 | **Rewards stack + points beside stamps** | Tracking page + My rewards show every live programme; points chip; merchant reorders modules; `reward_modules` | Web only, 1 migration |
| 2 | **One combined Wallet card** | Stamps+points card, points-only card, pass re-key + migration of existing passes, art route, back-of-pass contact | Web + migration; test on real iPhone/Android |
| 3 | **Voucher wallet** | Wallet-only templates, `customer_rewards`, manual "Give a voucher", redeem online + POS lookup, cancel reversal (fixes existing gap), customer_key fix | Web + migration; app needs OTA for `wallet` header |
| 4 | **Spin the Wheel** | Engine, earn rules, play route, wheel + reveal sheet, admin editor, Test mode, DTI gate, mechanics page | Web + migrations |
| 5 | **Scratch card + collectibles + birthday** | Scratch UI on the same engine, collectible shelf, consent table, birthday ask | Web + migration |
| 6 | **Voucher Wallet passes** | Apple coupon + Google offer, uses-left, voided/COMPLETED on use, `WNVC1` scan at POS | Web + migration; second Apple pass type id |
| 7 | **Merchant app + Owl + reports** | App Rewards config, POS scan-to-apply, Owl `get_reward_games`/propose status, odds expected-vs-actual & prize-cost report | EAS/OTA |

Every phase: TDD; PGlite SQL runner per new RPC asserting affected rows as anon / authenticated / service role; `draw.property.test.ts` (distribution + SQL↔TS parity); opt-in live probe on the demo store; migrations **applied and probed** on platform Supabase and types regenerated before "done".

## 9. Out of scope / explicit non-goals
- Convex and per-tenant-Supabase stores: switching games or wallet vouchers on is refused unless `resolveOrderBackend(tenant) === 'platform'`.
- Buying spins with money or points. Ever.
- Pop-up games on the menu.
- A second discount formula.

## 10. Risks
- **DTI**: needs a lawyer's answer before any store goes Live; until then Test mode only.
- **Odds honesty**: immutable versions, stored random draw, published odds = stored weights.
- **Stock races**: conditional counter updates under lock.
- **Abuse**: credits only on completed/paid orders, one grant per order, per-phone daily cap, rate limits, credits expire, codes bound to the owner's phone.
- **Shared DB load**: plays are rare and index-bound; locks are per customer; lists page past 1000 rows; live probes use `statement_timeout`.
- **Wallet migration**: re-keying passes touches devices that already hold cards — staged with the voided "moved" pass, tested on hardware first.

## 11. Decisions for the owner
- **D1 — When can a diner spin?** (a) right after ordering; the prize is "locked until your order is done" and voided if cancelled — *recommended, it's the moment they're waiting and engaged*; or (b) only once the order is completed (simpler, but most diners have left the page).
- **D2 — Wallet cards**: one combined card per store (recommended) — existing holders of two programme passes get one "moved" notice.
- **D3 — Go-live gate**: require a DTI permit number + dates to go Live, Test mode before (recommended); or a checkbox "I have a DTI permit".
- **D4 — Start with Phase 1** (stack + points beside stamps), then 2 → 3 → 4?
