/**
 * Launch heroes for a store WITH a brand kit (owner D4, 2026-11-16): the
 * gallery heroes recoloured in the kit, plus the two logo heroes. A store
 * without a kit never reaches this file and launches exactly as before
 * (`launch-heroes.ts`, pinned by tests/unit/onboarding/launch-golden.test.ts).
 *
 * Pure.
 */

import type { BrandKit } from '@/lib/brand-kit/kit'
import { MOODS } from '@/lib/brand-kit/catalog'
import { readableOn } from '@/lib/brand-kit/color'
import { heroPaletteFromKit, recolorLaunchHero, recoloredBandHeader } from '@/lib/brand-theme/hero-colors'
import { buildBrandSplit, buildLogoStage } from '@/lib/brand-theme/logo-heroes'
import { readableButton } from '@/lib/brand-theme/theme'
import type { HeroDesignV5 } from '@/lib/hero-builder/types'
import type { TemplateCopy, TemplateHighlight } from '@/lib/hero-builder/template-copy'
import { plainWords, type LaunchCopy } from './launch-copy'
import {
  LAUNCH_HEROES,
  availableLaunchHeroes,
  buildLaunchHero,
  hasOwnPalette,
  hoursLine,
  isLogoHero,
  launchHeroGuide,
  launchHeroHeader,
  type LaunchHero,
  type LaunchHeroId,
  type LaunchHeroInput,
  type LogoHero,
} from './launch-heroes'

export interface KitHeroInput extends LaunchHeroInput {
  kit: BrandKit
  /** The stored logo (https). Logo heroes need one. */
  logoUrl: string | null
}

const LOGO_HERO_GUIDES: Record<LogoHero, string> = {
  'logo-stage': 'the store\'s own logo big in the middle of a deep band in its brand colour, the headline under it, order buttons and real hours; no photos, made for the brand itself',
  'brand-split': 'headline and buttons on the brand\'s light page beside a brand-colour panel holding the logo and their best sellers with real prices; no photos, clean and modern',
}

const RADIUS = { sharp: 4, soft: 12, round: 999 } as const
const MAX_FAVORITES = 4
const ORDER_LABELS: Record<string, string> = { dine_in: 'Dine in', pickup: 'Pickup', delivery: 'Delivery' }

function hasLogo(input: KitHeroInput): input is KitHeroInput & { logoUrl: string } {
  return typeof input.logoUrl === 'string' && /^https:\/\//.test(input.logoUrl)
}

/** Every hero this store can have: logo heroes first when it has a logo, then the gallery's. */
export function availableKitHeroes(input: KitHeroInput): LaunchHeroId[] {
  return [...(hasLogo(input) ? (['logo-stage', 'brand-split'] as const) : []), ...availableLaunchHeroes(input)]
}

export function kitHeroGuide(hero: LaunchHeroId): string {
  return isLogoHero(hero) ? LOGO_HERO_GUIDES[hero] : launchHeroGuide(hero)
}

/** Guides for every hero id, for the design AI's prompt. */
export function allHeroGuides(): Array<{ id: LaunchHeroId; guide: string }> {
  return [...LAUNCH_HEROES, 'logo-stage' as const, 'brand-split' as const].map((id) => ({ id, guide: kitHeroGuide(id) }))
}

/**
 * The hero the kit's mood calls for, among the ones the store can have.
 * A monochrome kit prefers templates with their own palette (they bring the colour).
 */
export function pickKitHero(kit: BrandKit, available: readonly LaunchHeroId[]): LaunchHeroId | null {
  const wanted = MOODS[kit.mood].heroes.filter((id): id is LaunchHeroId => available.includes(id as LaunchHeroId))
  if (kit.isMonochrome) {
    const rich = wanted.find((id) => !isLogoHero(id) && hasOwnPalette(id as LaunchHero))
    if (rich) return rich
  }
  return wanted[0] ?? null
}

function peso(amount: number): string {
  return `₱${Number.isInteger(amount) ? amount : amount.toFixed(2)}`
}

function factHighlights(input: KitHeroInput): TemplateHighlight[] {
  const ways = input.orderTypes.map((type) => ORDER_LABELS[type]).filter(Boolean)
  return [
    { icon: 'Clock', label: hoursLine(input.hours) },
    ...(ways.length > 0 ? [{ icon: 'ShoppingBag', label: ways.join(' · ') }] : []),
  ]
}

function favoriteLines(input: KitHeroInput): TemplateHighlight[] {
  return input.favorites
    .filter((item) => item.price > 0)
    .slice(0, MAX_FAVORITES)
    .map((item) => ({ icon: 'Star', label: `${plainWords(item.name).slice(0, 48)} — ${peso(item.price)}` }))
}

function logoCopy(copy: LaunchCopy, highlights: TemplateHighlight[]): TemplateCopy {
  return { kicker: copy.kicker, headline: copy.headline, body: copy.body, highlights, primaryCta: copy.primaryCta, secondaryCta: 'View menu', photos: [] }
}

/** The hero design for this store in its kit's colours. */
export function buildKitHero(hero: LaunchHeroId, input: KitHeroInput, copy: LaunchCopy): HeroDesignV5 {
  if (isLogoHero(hero)) {
    if (!hasLogo(input)) throw new Error(`Hero "${hero}" needs a logo`)
    const palette = heroPaletteFromKit(input.kit)
    const shared = { logoUrl: input.logoUrl, storeName: plainWords(input.storeName), palette, radius: RADIUS[input.kit.roundness] }
    const design = hero === 'logo-stage'
      ? buildLogoStage({ ...shared, copy: logoCopy(copy, factHighlights(input)) })
      : buildBrandSplit({ ...shared, copy: logoCopy(copy, factHighlights(input)), favorites: favoriteLines(input) })
    return { ...design, theme: { ...design.theme, colors: { primary: readableButton(input.kit.roles.primary).color } } }
  }
  return recolorLaunchHero(hero, buildLaunchHero(hero, input, copy), input.kit)
}

/** Header colours that join the storefront header to the hero's top band. */
export function kitHeroHeader(hero: LaunchHeroId, input: KitHeroInput): Record<string, string> {
  if (hero === 'logo-stage') {
    const { band, bandInk } = heroPaletteFromKit(input.kit)
    return { header_color: band, header_font_color: bandInk, menu_main_header_text_color: bandInk }
  }
  if (hero === 'brand-split') {
    const { light, lightInk } = heroPaletteFromKit(input.kit)
    return { header_color: light, header_font_color: readableOn(lightInk, light, 4.5), menu_main_header_text_color: readableOn(lightInk, light, 4.5) }
  }
  const header = launchHeroHeader(hero)
  if (!header.header_color) return {}
  return recoloredBandHeader({ background: header.header_color, title: header.header_font_color }, hero, input.kit)
}
