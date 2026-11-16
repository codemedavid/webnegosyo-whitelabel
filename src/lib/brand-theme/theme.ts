/**
 * One brand kit → every colour, font and knob of a store: menu, header,
 * cards, pop-ups, cart, checkout, the upsell sheet, the flash screen, the
 * order-tracking page and the loyalty card.
 *
 * Every text colour is placed against the colour it sits on and moved along
 * its own lightness only as far as WCAG needs (`readableOn`), so "use the
 * logo's colours everywhere" can never produce unreadable text: the property
 * test runs `listTenantContrastIssues` over random kits.
 *
 * Pure and browser-safe (the wizard preview paints with the same values).
 * The result goes through the normal `saveBrandingWithClient` writer.
 */

import { contrast, hexToOklch, inkOn, oklchToHex, readableOn, withLightness } from '@/lib/brand-kit/color'
import { MOODS, type KitRoundness } from '@/lib/brand-kit/catalog'
import type { BrandKit } from '@/lib/brand-kit/kit'

/** WCAG AA body text / large text, prices and icons. */
const AA = 4.5
const AA_LARGE = 3
const MAX_DARKEN_STEPS = 40

export interface ThemeColors {
  background: string
  surface: string
  text: string
  textSecondary: string
  textMuted: string
  border: string
  /** The brand colour as readable text on the cards (prices, links, active tabs). */
  brandText: string
  button: string
  buttonInk: string
  /** A soft brand tint (secondary buttons, summary panels). */
  tint: string
  tintInk: string
  accent: string
  accentInk: string
  /** Accent as readable text on the page (kickers, badges). */
  accentText: string
  /** A deep brand band (hero, loyalty band, status banner) and its ink. */
  band: string
  bandEnd: string
  bandInk: string
}

/**
 * A button close to the brand whose label is readable: the brand itself when
 * white or dark ink reads on it, else the brand darkened (same hue) until
 * white does — the same rule as the pre-kit launch, in OKLCH.
 */
export function readableButton(brand: string): { color: string; ink: string } {
  const ink = inkOn(brand)
  if (contrast(brand, ink) >= AA) return { color: brand, ink }
  const { l, c, h } = hexToOklch(brand)
  for (let step = 1; step <= MAX_DARKEN_STEPS; step++) {
    const color = oklchToHex({ l: l - (l * step) / MAX_DARKEN_STEPS, c, h })
    if (contrast(color, '#ffffff') >= AA) return { color, ink: '#ffffff' }
  }
  return { color: '#111111', ink: '#ffffff' }
}

function bandOf(color: string, isDark: boolean): string {
  const { l } = hexToOklch(color)
  // A band should feel like the brand at full strength; only very light brands are deepened.
  if (!isDark && l > 0.72) return withLightness(color, 0.42)
  if (isDark && l < 0.3) return withLightness(color, 0.36)
  return color
}

export function themeColors(kit: BrandKit): ThemeColors {
  const isDark = kit.mode === 'dark'
  const { background, surface } = kit.roles
  const { c, h } = hexToOklch(kit.roles.primary)
  const text = readableOn(kit.roles.ink, surface, 7)
  const button = readableButton(kit.roles.primary)
  const tint = isDark
    ? oklchToHex({ l: 0.3, c: Math.min(c, 0.05), h })
    : oklchToHex({ l: 0.945, c: Math.min(c, 0.045), h })
  const accentFill = kit.roles.accent
  // The band carries text, so it must read with one ink like a button does.
  const banded = readableButton(bandOf(kit.roles.primary, isDark))
  const band = banded.color
  const bandInk = banded.ink
  const secondaryBand = kit.roles.secondary ? bandOf(kit.roles.secondary, isDark) : null
  const bandEnd = secondaryBand && contrast(bandInk, secondaryBand) >= AA
    ? secondaryBand
    // One colour: a deeper (or, under dark ink, lighter) shade, which only adds contrast.
    : oklchToHex({ ...hexToOklch(band), l: hexToOklch(band).l + (bandInk === '#ffffff' ? -0.08 : 0.06) })
  return {
    background,
    surface,
    text,
    textSecondary: readableOn(oklchToHex({ l: isDark ? 0.78 : 0.45, c: Math.min(c, 0.03), h }), surface, AA),
    textMuted: readableOn(oklchToHex({ l: isDark ? 0.68 : 0.56, c: Math.min(c, 0.025), h }), surface, AA_LARGE),
    border: oklchToHex({ l: isDark ? 0.33 : 0.9, c: Math.min(c, 0.03), h }),
    brandText: readableOn(kit.roles.primary, surface, AA),
    button: button.color,
    buttonInk: button.ink,
    tint,
    tintInk: readableOn(kit.roles.primary, tint, AA),
    accent: accentFill,
    accentInk: inkOn(accentFill),
    accentText: readableOn(accentFill, background, AA_LARGE),
    band,
    bandEnd,
    bandInk,
  }
}

const TRACKING_CORNERS: Record<KitRoundness, 'rounded' | 'soft' | 'square'> = { round: 'rounded', soft: 'soft', sharp: 'square' }
const STAMP_SHAPES: Record<KitRoundness, 'circle' | 'rounded' | 'square'> = { round: 'circle', soft: 'rounded', sharp: 'square' }

/** The order page and loyalty card in the brand (tracking-style/keys.ts). */
export function trackingStyleFromKit(kit: BrandKit, colors: ThemeColors = themeColors(kit)): Record<string, string> {
  const stampMark = inkOn(colors.accent)
  return {
    page_background: colors.background,
    card_background: colors.surface,
    card_border: colors.border,
    text: colors.text,
    muted_text: colors.textSecondary,
    accent: colors.brandText,
    header_background: colors.surface,
    header_text: colors.text,
    hero_color: colors.band,
    hero_color_end: colors.bandEnd,
    hero_text: colors.bandInk,
    alert_background: colors.band,
    alert_text: colors.bandInk,
    alert_button: colors.bandInk,
    alert_button_text: colors.band,
    timeline_done: colors.brandText,
    timeline_current: readableOn(colors.accent, colors.surface, AA_LARGE),
    summary_total: colors.text,
    loyalty_background: colors.surface,
    loyalty_border: colors.border,
    loyalty_text: colors.text,
    loyalty_muted_text: colors.textSecondary,
    band_color: colors.band,
    band_color_end: colors.bandEnd,
    band_text: colors.bandInk,
    stamp_color: colors.accent,
    stamp_mark: stampMark,
    loyalty_button: colors.button,
    loyalty_button_text: colors.buttonInk,
    loyalty_link: colors.brandText,
    corners: TRACKING_CORNERS[kit.roundness],
    stamp_shape: STAMP_SHAPES[kit.roundness],
    band_style: kit.roles.secondary ? 'gradient' : 'solid',
    // Set, never inherited: a restyled store may have saved 'soft' / 'outline', which put hero_text on a pale tint.
    hero_style: kit.roles.secondary ? 'gradient' : 'solid',
  }
}

/** Studio layouts for the standard cart/checkout (owner D2: colours + layout, no Page Designer on checkout). */
function pageTemplate(kit: BrandKit): 'classic' | 'minimal' {
  return kit.mood === 'modern' || kit.mood === 'elegant' || kit.mood === 'fresh' ? 'minimal' : 'classic'
}

/**
 * Every column the kit decides. Layout (card template, page layout, hero
 * words) is NOT here: the launch keeps choosing those from the menu.
 */
export function themeFromKit(kit: BrandKit): Record<string, unknown> {
  const t = themeColors(kit)
  const mood = MOODS[kit.mood]
  return {
    // Palette
    brand_color: kit.roles.primary,
    accent_color: kit.roles.primary,
    primary_color: t.brandText,
    secondary_color: t.textSecondary,
    background_color: t.background,
    border_color: t.border,
    text_primary_color: t.text,
    text_secondary_color: t.textSecondary,
    text_muted_color: t.textMuted,
    link_color: t.brandText,
    // Buttons
    button_primary_color: t.button,
    button_primary_text_color: t.buttonInk,
    button_secondary_color: t.tint,
    button_secondary_text_color: t.tintInk,
    // Knobs
    font_pair: kit.fontPair,
    card_roundness: kit.roundness,
    category_nav_style: mood.categoryNav,
    // Header (the hero step repaints it to match a hero band)
    header_color: t.surface,
    header_font_color: t.text,
    menu_main_header_text_color: t.text,
    menu_main_header_subtitle_color: t.textSecondary,
    header_tagline_color: t.textSecondary,
    menu_cart_badge_background_color: t.button,
    menu_cart_badge_text_color: t.buttonInk,
    // Category navigation
    menu_category_active_color: t.brandText,
    menu_category_inactive_color: t.textSecondary,
    menu_category_header_color: t.text,
    // Simple hero
    hero_title_color: readableOn(t.text, t.background, AA),
    hero_description_color: readableOn(t.textSecondary, t.background, AA),
    hero_kicker_color: t.accentText,
    hero_cta_primary_color: t.button,
    hero_cta_primary_text_color: t.buttonInk,
    hero_cta_secondary_text_color: readableOn(t.text, t.background, AA),
    // Cards + pop-ups
    cards_color: t.surface,
    cards_border_color: t.border,
    card_title_color: t.text,
    card_price_color: t.brandText,
    card_description_color: t.textSecondary,
    modal_background_color: t.surface,
    modal_title_color: t.text,
    modal_price_color: t.brandText,
    modal_description_color: t.textSecondary,
    // Cart
    cart_template: pageTemplate(kit),
    cart_background_color: t.background,
    cart_card_background_color: t.surface,
    cart_summary_background_color: t.surface,
    cart_text_color: t.text,
    cart_muted_text_color: t.textMuted,
    cart_accent_color: t.button,
    cart_button_color: t.button,
    cart_button_text_color: t.buttonInk,
    cart_border_color: t.border,
    cart_badge_background_color: t.accent,
    cart_badge_text_color: t.accentInk,
    // Checkout
    checkout_template: pageTemplate(kit),
    checkout_background_color: t.background,
    checkout_card_background_color: t.surface,
    checkout_summary_background_color: t.surface,
    checkout_text_color: t.text,
    checkout_muted_text_color: t.textMuted,
    checkout_accent_color: t.button,
    checkout_button_color: t.button,
    checkout_button_text_color: t.buttonInk,
    checkout_border_color: t.border,
    // "Before you go" sheet
    checkout_modal_background_color: t.surface,
    checkout_modal_title_color: t.text,
    checkout_modal_description_color: t.textSecondary,
    checkout_modal_price_color: t.brandText,
    checkout_modal_button_color: t.button,
    checkout_modal_button_text_color: t.buttonInk,
    checkout_modal_border_color: t.border,
    // Order status + loyalty card
    tracking_style: trackingStyleFromKit(kit, t),
    // Loading screen
    flash_screen_background_color: t.button,
    flash_screen_text_color: t.buttonInk,
  }
}
