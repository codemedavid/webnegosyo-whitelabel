# Brand kit: design the whole SmartMenu from the logo (onboarding)

Status: PLAN, awaiting owner OK + decisions D1–D5. No code written.
Date: 2026-11-16

## 1. Why

Today a set-up link reads **one colour** out of the logo (`logo-color.ts`
`pickBrandColor`) and everything else is derived from that one hex
(`generatePaletteFromColor`) or picked from small fixed catalogs:

| Part of the store | Today | Problem |
|---|---|---|
| Colours | 1 hex from the logo → generated palette | A two-colour logo (red + gold, green + cream) loses its second colour; header, prices, badges all become shades of one hue |
| Mood / type | Store type decides (`STORE_TYPES[type].fontPair`, 4 font pairs) | A rustic hand-lettered logo and a sleek sans logo get the same fonts |
| Layout + cards | AI picks 1 of 6 `STORE_LOOKS` from the menu shape | Never looks at the logo |
| Hero | AI picks 1 of 10 gallery templates; templates with their own palette keep it (press quote = oxblood + gold for everyone) | Hero colours often clash with the logo |
| Header | Matches the hero band only for 5 templates | |
| Cart + checkout | Not touched: `checkout_*` colours fall back to the generic palette, standard layout | Looks like every other store |
| Thank-you + tracking + loyalty card | Not touched (`tracking_style` blank) | Same |
| Flash screen | Button colour + logo | OK |

Goal: the logo (and anything else the owner gives us) becomes a **brand kit**,
and one theme engine paints **every** surface from that kit — menu, header,
hero, cards, cart, checkout, thank-you, order tracking, loyalty card, flash
screen — so the store looks designed for that brand, not filled in.

## 2. What the owner sees (sign-up link)

Brand step (`wizard-steps-setup.tsx`) becomes:

1. **Upload logo** (same as today).
2. **"Reading your brand…"** (≈3–6 s, the menu read pattern): pixels + a
   vision model look at the logo.
3. **Your brand kit** card:
   - 3–5 swatches with their job underneath (Main · Accent · Text · Background),
     tap a swatch to swap jobs; "+ add a colour" keeps today's colour picker.
   - Mood words read from the logo ("warm · handmade · rustic") with 3 alternative
     moods as chips (tap = re-style, no AI call).
   - Font sample in the chosen pairing, 2 alternatives.
   - Light / dark store toggle (default from the logo).
4. Optional (D5): "Add a photo of your place or best dish" — one more image
   the vision read uses for vibe and the hero photo.
5. Live phone preview gets **tabs: Menu · Cart · Checkout · Order status**,
   all rendered with the real components and the kit's theme (Page Designer
   samples already render checkout/tracking with sample data).

Reveal adds a "Your brand kit" moment: the kit card + the 4 screens side by side.

## 3. The brand kit (new, pure + tested)

`src/lib/brand-kit/`

- `extract-swatches.ts` — upgrade of `pickBrandColor`: bucket → merge similar
  buckets (ΔE in OKLab) → up to 6 swatches with share, chroma, lightness;
  also reports the logo's own background (transparent / light / dark) and
  whether it is monochrome. Pure over raw pixels like today; `pickBrandColor`
  stays as a thin wrapper so nothing else changes.
- `read-logo.ts` — one vision call (OpenRouter, D1) with the logo (+ optional
  photo): returns ONLY catalog values — mood ids, type style
  (serif / script / sans / display / rounded / hand-lettered), shape
  (rounded / sharp), suggested mode, and **which extracted swatch** plays which
  role. The model can never invent a hex: roles point at swatch indexes,
  anything off-catalog is dropped field by field (the `proposals.ts` /
  `launch-copy.ts` pattern). Timeout → rules decide from the pixels.
- `kit.ts` — `BrandKit` type + zod schema + `buildBrandKit(swatches, read, overrides)`:
  roles (primary, secondary, accent, ink, surface, background), mode, mood,
  fontPair, radius, source per field (`logo` / `ai` / `owner` / `rules`).
- Stored in `store_onboardings.assets.brandKit` (jsonb, server-only, through
  `publicAssets` like `menuRead`), computed at logo upload next to today's
  `assets.logoColor`. Owner edits go into `answers.brandKit` overrides
  (optional in the schema so old drafts still submit). No migration.

Rules kept: a black-and-white logo stays monochrome (ink = brand, colour comes
from the hero/accent only if the logo has one); onboarding never launches on
`menuboard`; no invented claims in any copy.

## 4. The theme engine (new, pure + tested)

`src/lib/brand-theme/` — `themeFromKit(kit, storeType, menuShape)` returns ONE
object covering every surface:

| Surface | Writes | Notes |
|---|---|---|
| Storefront | the 40+ `tenants` colour columns, `font_pair`, `card_template`, `page_layout`, `card_*` knobs, category nav style | multi-role palette instead of one seed; dark stores supported |
| Header | `header_color`, `menu_main_header_text_color`… | always matches the hero band |
| Hero | v5 design from a gallery template **recoloured with the kit** | see §5 |
| Cart + checkout | `checkout_*` + `checkout_modal_*` colours, `cart_template`/`checkout_template` (Studio layouts) | D2 decides whether a Page Designer family is published |
| Thank-you + tracking + loyalty | `tracking_style` keys (strict zod, `tracking-style/keys.ts`) | loyalty stamps in the accent colour |
| Flash screen | as today, from the kit's primary | |

- Font pairs: add 3–4 pairings to `FONT_PAIRS` (script/hand-lettered,
  rounded/friendly, retro/condensed, clean geometric) so the logo's type style
  has a real match. Additive: existing stores unchanged.
- **Contrast contract test**: for a corpus of kits (including random ones via
  fast-check), `listTenantContrastIssues` on the result must be empty and every
  text/background pair ≥ AA. This is the guard that makes "use the logo's
  colours everywhere" safe.
- Golden test: a store built without a kit (no logo) produces exactly today's
  `buildLaunchBranding` output.

## 5. Hero

- Gallery templates gain an optional colour parameter (like `TemplateCopy`):
  `TemplateColors` (band, ink, accent, button). No param = the gallery's own
  colours, unchanged (pinned by the existing template tests).
- Two new logo-led launch heroes: **"Logo stage"** (big logo on the primary
  band, secondary pattern, order buttons) and **"Brand split"** (logo + best
  sellers on surface/accent). Both work with no photos.
- The design AI picks the hero knowing the kit's mood (rustic → chalkboard /
  bakery, luxe → fine dining / press quote, playful → logo stage…), and the
  engine recolours it. Header always matches the band.

## 6. Build changes

- `branding` step: `themeFromKit` instead of `buildLaunchBranding` when a kit
  exists (else unchanged).
- `design` step: prompt gains the kit (mood, type style, mode); AI still picks
  look + hero + writes copy; engine recolours.
- New cosmetic step `pages` (after `design`): checkout/cart/thank-you/tracking
  colours + `tracking_style` (+ the family per D2). Failure never fails the build
  (same as design: "We kept the standard checkout look").
- Everything through `saveBrandingWithClient` (service role), one write per step.

## 7. Phases

| # | Work | Proof |
|---|---|---|
| P0 | Golden snapshots of today's launch branding/hero outputs | tests |
| P1 | Swatch extraction + vision read + `BrandKit` + upload route stores it | unit + live read of ~15 real logos (read-only, current stores' logo URLs) |
| P2 | Theme engine for storefront + header + new font pairs | contrast property test, golden |
| P3 | Hero recolour + 2 logo heroes | template tests, screenshots |
| P4 | Cart/checkout/thank-you/tracking/loyalty theming (+ family per D2) | Page Designer parts tests, screenshots |
| P5 | Wizard brand-kit card + preview tabs | browser walk |
| P6 | Build + reveal wiring, funnel events (`brand_kit_ready`, `brand_kit_edited`) | E2E: QA paid lead → set-up link → live store on platform, screenshots of all 4 surfaces, then delete QA data |
| P7 (D3) | "Restyle from my logo" in Branding Studio for existing stores (preview + undo, never automatic) | browser walk |

## 8. Decisions for the owner

- **D1 Vision model** for the logo read. Recommend: OpenRouter Gemini Flash-class
  vision (≈₱0.05 per logo), with pixel rules as the fallback. Alt: pixels only
  (free, no mood/type reading).
- **D2 Checkout/cart depth.** Recommend: brand colours + Studio layout on the
  standard cart/checkout, and publish a matching Page Designer **family** for
  thank-you + tracking only. Checkout via Page Designer stays an owner opt-in
  (it replaces the order-taking page; a bad launch there costs orders).
  Alt: publish the family on checkout too.
- **D3 Existing stores** ("Restyle from my logo" in Studio): now (P7) or later.
  Recommend later, after onboarding proves it.
- **D4 Hero**: recoloured templates + 2 new logo heroes (recommended) vs an
  AI-composed free-form hero (more unique, much harder to keep readable).
- **D5 Extra input**: optional "photo of your place / best dish" on the brand
  step. Recommend yes (optional, one photo).

## 9. Not changing

Paid-first link rules, menu read, Boost/loyalty/campaign steps, auto go-live,
Start here. Storefronts of existing stores (all changes additive; no live
data repairs). Diner storefronts stay white-labelled (no Owl).
