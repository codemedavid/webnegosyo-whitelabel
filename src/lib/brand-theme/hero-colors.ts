/**
 * Launch heroes in the store's own colours (owner D4, 2026-11-16).
 *
 * Gallery templates with their own palette (press quote = oxblood + gold for
 * everyone) are recoloured AFTER they are built: every literal colour a
 * template uses is mapped to a job (the dark band, the light text on it, the
 * accent on it; or the light page, its ink and its accent) and replaced with
 * the kit's colour for that job, alpha kept (`rgba(246,238,227,0.7)` → the
 * new cream at 0.7). The templates' own code is untouched, so the gallery
 * shows them exactly as before.
 *
 * A black-and-white kit is NOT recoloured: the brand stays monochrome and the
 * template supplies the colour (the Karamotan reference, owner 2026-10-10).
 *
 * Pure.
 */

import { contrast, hexToOklch, hexToRgb, oklchToHex, readableOn, rgba } from '@/lib/brand-kit/color'
import type { BrandKit } from '@/lib/brand-kit/kit'
import type { HeroDesignV5 } from '@/lib/hero-builder/types'
import { themeColors, readableButton } from './theme'

export interface HeroPalette {
  /** A deep brand band that carries light text. */
  band: string
  /** Light text on the band. */
  bandInk: string
  /** The accent, readable as small text on the band. */
  bandAccent: string
  /** A light brand page and its ink + accent (bakery, masthead). */
  light: string
  lightInk: string
  lightAccent: string
}

const AA = 4.5

/** Dark enough for cream text at AA, keeping the hue (a yellow brand becomes a deep mustard). */
function deepBand(color: string): string {
  const { c, h } = hexToOklch(color)
  let l = Math.min(hexToOklch(color).l, 0.36)
  let band = oklchToHex({ l, c, h })
  while (contrast(band, '#f7f1e8') < 7 && l > 0.08) {
    l -= 0.02
    band = oklchToHex({ l, c, h })
  }
  return band
}

export function heroPaletteFromKit(kit: BrandKit): HeroPalette {
  const t = themeColors(kit)
  const band = deepBand(kit.roles.primary)
  const { c, h } = hexToOklch(kit.roles.primary)
  const bandInk = readableOn(oklchToHex({ l: 0.955, c: Math.min(c, 0.025), h }), band, 7)
  const accentSource = kit.roles.accent !== kit.roles.primary ? kit.roles.accent : (kit.roles.secondary ?? kit.roles.accent)
  const bandAccent = readableOn(accentSource, band, AA)
  const light = kit.mode === 'dark' ? oklchToHex({ l: 0.96, c: Math.min(c, 0.03), h }) : t.background
  const lightInk = readableOn(kit.mode === 'dark' ? oklchToHex({ l: 0.22, c: Math.min(c, 0.03), h }) : t.text, light, 7)
  return { band, bandInk, bandAccent, light, lightInk, lightAccent: readableOn(kit.roles.primary, light, AA) }
}

type Role = keyof HeroPalette

/** Each own-palette template's literal colours and the job each one does. */
const TEMPLATE_ROLES: Readonly<Record<string, Readonly<Record<string, Role>>>> = {
  'press-quote': { '#3b0d14': 'band', '#f6eee3': 'bandInk', '#e0b44c': 'bandAccent' },
  chalkboard: { '#1f2a24': 'band', '#f5f1e8': 'bandInk', '#fde68a': 'bandAccent' },
  'fine-dining': { '#0c0a09': 'band', '#c9a96e': 'bandAccent' },
  'full-bleed-photo': { '#fbbf24': 'bandAccent' },
  'masthead-panorama': { '#f4efe6': 'light', '#1c1a17': 'lightInk', '#4d5b3a': 'lightAccent' },
  bakery: { '#fbf3e6': 'light', '#3b2a1a': 'lightInk' },
}

/** True when the template paints literal colours the kit can take over. */
export function isRecolorable(hero: string): boolean {
  return Object.prototype.hasOwnProperty.call(TEMPLATE_ROLES, hero)
}

const HEX_IN_TEXT = /#[0-9a-f]{6}\b/gi
const RGBA_IN_TEXT = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/gi

function rgbKey(hex: string): string {
  const { r, g, b } = hexToRgb(hex)
  return `${r},${g},${b}`
}

/** A copy of `design` with every colour in `map` (lower-case hex → hex) replaced, alphas kept. */
export function recolorDesign(design: HeroDesignV5, map: Readonly<Record<string, string>>): HeroDesignV5 {
  const byRgb = new Map(Object.entries(map).map(([from, to]) => [rgbKey(from), to]))
  const swap = (value: string) => value
    .replace(HEX_IN_TEXT, (match) => map[match.toLowerCase()] ?? match)
    .replace(RGBA_IN_TEXT, (match, r, g, b, a) => {
      const to = byRgb.get(`${Number(r)},${Number(g)},${Number(b)}`)
      return to ? rgba(to, Number(a)) : match
    })
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return swap(node)
    if (Array.isArray(node)) return node.map(walk)
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]))
    return node
  }
  return walk(design) as HeroDesignV5
}

/** The template's colour map for this kit; empty for templates that follow the store already. */
export function heroColorMap(hero: string, palette: HeroPalette): Record<string, string> {
  const roles = TEMPLATE_ROLES[hero]
  if (!roles) return {}
  return Object.fromEntries(Object.entries(roles).map(([from, role]) => [from, palette[role]]))
}

/**
 * The built launch hero in the kit's colours, plus the theme tokens the
 * store-following templates read (`@primary`, `@secondary`). Monochrome kits
 * come back unchanged.
 */
export function recolorLaunchHero(hero: string, design: HeroDesignV5, kit: BrandKit): HeroDesignV5 {
  if (kit.isMonochrome) return design
  const t = themeColors(kit)
  const recolored = recolorDesign(design, heroColorMap(hero, heroPaletteFromKit(kit)))
  // A gradient template (how it works) runs primary → secondary under white text.
  const gradientEnd = t.bandInk === '#ffffff' ? t.bandEnd : undefined
  const button = readableButton(kit.roles.primary)
  return {
    ...recolored,
    theme: {
      ...recolored.theme,
      colors: { ...recolored.theme.colors, primary: button.color, ...(gradientEnd ? { secondary: gradientEnd } : {}), accent: t.accent },
    },
  }
}

/** The header colours that join the storefront header to a recoloured band (same shape as `launchHeroHeader`). */
export function recoloredBandHeader(band: { background: string; title: string }, hero: string, kit: BrandKit): Record<string, string> {
  if (kit.isMonochrome) return { header_color: band.background, header_font_color: band.title, menu_main_header_text_color: band.title }
  const map = heroColorMap(hero, heroPaletteFromKit(kit))
  const background = map[band.background.toLowerCase()] ?? band.background
  const title = readableOn(map[band.title.toLowerCase()] ?? band.title, background, AA)
  return { header_color: background, header_font_color: title, menu_main_header_text_color: title }
}
