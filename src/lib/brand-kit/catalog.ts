/**
 * The fixed vocabulary a brand kit is described in. The vision model may only
 * answer with these ids (anything else is dropped field by field), and every
 * id maps to concrete design choices here, so "rustic" always means the same
 * fonts, corners and hero on every store.
 *
 * Pure and browser-safe: the wizard's mood chips re-style from this table
 * without another AI call.
 */

import type { FontPair } from '@/lib/storefront-theme'

export const BRAND_MOODS = ['classic', 'modern', 'rustic', 'playful', 'elegant', 'bold', 'fresh', 'cozy'] as const
export type BrandMood = (typeof BRAND_MOODS)[number]

export const LOGO_TYPE_STYLES = ['serif', 'script', 'sans', 'display', 'rounded', 'hand', 'slab'] as const
export type LogoTypeStyle = (typeof LOGO_TYPE_STYLES)[number]

export const LOGO_SHAPES = ['rounded', 'sharp', 'mixed'] as const
export type LogoShape = (typeof LOGO_SHAPES)[number]

export type StoreMode = 'light' | 'dark'

export type KitFontPair = Exclude<FontPair, 'theme'>
export type KitRoundness = 'sharp' | 'soft' | 'round'
export type KitCategoryNav = 'pills' | 'chips' | 'underline'
/** Page Designer families (templates-looks.ts) a kit may dress thank-you + tracking in. */
export type KitPageFamily = 'delivery-app' | 'receipt-roll' | 'bold-blocks' | 'ticket-stub' | 'editorial' | 'chat'

export interface MoodDefinition {
  label: string
  /** Three words the owner sees under the kit ("warm · handmade · rustic"). */
  words: readonly [string, string, string]
  fontPair: KitFontPair
  roundness: KitRoundness
  categoryNav: KitCategoryNav
  family: KitPageFamily
  /** Launch heroes this mood suits, best first (ids from onboarding/launch-heroes.ts). */
  heroes: readonly string[]
  /** How far the page background leans into the brand hue (OKLCH chroma cap). */
  tint: number
}

export const MOODS: Readonly<Record<BrandMood, MoodDefinition>> = {
  classic: {
    label: 'Classic',
    words: ['trusted', 'homey', 'classic'],
    fontPair: 'warm editorial', roundness: 'soft', categoryNav: 'pills', family: 'editorial',
    heroes: ['logo-stage', 'split-photo', 'card-on-photo', 'cafe-minimal'],
    tint: 0.018,
  },
  modern: {
    label: 'Modern',
    words: ['clean', 'simple', 'modern'],
    fontPair: 'clean geometric', roundness: 'soft', categoryNav: 'underline', family: 'delivery-app',
    heroes: ['brand-split', 'split-photo', 'full-bleed-photo', 'how-it-works'],
    tint: 0.008,
  },
  rustic: {
    label: 'Rustic',
    words: ['warm', 'handmade', 'rustic'],
    fontPair: 'hand lettered', roundness: 'soft', categoryNav: 'chips', family: 'receipt-roll',
    heroes: ['chalkboard', 'bakery', 'press-quote', 'logo-stage'],
    tint: 0.03,
  },
  playful: {
    label: 'Playful',
    words: ['fun', 'friendly', 'playful'],
    fontPair: 'friendly rounded', roundness: 'round', categoryNav: 'pills', family: 'chat',
    heroes: ['logo-stage', 'brand-split', 'how-it-works', 'full-bleed-photo'],
    tint: 0.03,
  },
  elegant: {
    label: 'Elegant',
    words: ['refined', 'calm', 'elegant'],
    fontPair: 'elegant serif', roundness: 'sharp', categoryNav: 'underline', family: 'editorial',
    heroes: ['fine-dining', 'press-quote', 'masthead-panorama', 'cafe-minimal'],
    tint: 0.012,
  },
  bold: {
    label: 'Bold',
    words: ['loud', 'hungry', 'bold'],
    fontPair: 'bold display', roundness: 'sharp', categoryNav: 'chips', family: 'bold-blocks',
    heroes: ['logo-stage', 'full-bleed-photo', 'press-quote', 'brand-split'],
    tint: 0.012,
  },
  fresh: {
    label: 'Fresh',
    words: ['light', 'healthy', 'fresh'],
    fontPair: 'clean geometric', roundness: 'round', categoryNav: 'pills', family: 'delivery-app',
    heroes: ['brand-split', 'split-photo', 'cafe-minimal', 'how-it-works'],
    tint: 0.02,
  },
  cozy: {
    label: 'Cozy',
    words: ['warm', 'snug', 'cozy'],
    fontPair: 'warm editorial', roundness: 'round', categoryNav: 'pills', family: 'ticket-stub',
    heroes: ['bakery', 'cafe-minimal', 'logo-stage', 'chalkboard'],
    tint: 0.03,
  },
}

/** The font pairing a logo's lettering points to; null = let the mood decide. */
export const TYPE_STYLE_FONTS: Readonly<Record<LogoTypeStyle, KitFontPair | null>> = {
  serif: 'elegant serif',
  script: 'hand lettered',
  hand: 'hand lettered',
  sans: null,
  display: 'bold display',
  rounded: 'friendly rounded',
  slab: 'retro slab',
}

/** Font pairings a kit may use, in the order the wizard offers alternatives. */
export const KIT_FONT_PAIRS = [
  'modern sans', 'clean geometric', 'elegant serif', 'warm editorial', 'bold display', 'retro slab', 'friendly rounded', 'hand lettered',
] as const satisfies readonly KitFontPair[]

export const FONT_PAIR_LABELS: Readonly<Record<KitFontPair, string>> = {
  'modern sans': 'Strong sans',
  'clean geometric': 'Clean',
  'elegant serif': 'Elegant serif',
  'warm editorial': 'Warm serif',
  'bold display': 'Bold poster',
  'retro slab': 'Retro slab',
  'friendly rounded': 'Friendly round',
  'hand lettered': 'Hand lettered',
}

export function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value)
}

export const isBrandMood = (value: unknown): value is BrandMood => isOneOf(BRAND_MOODS, value)
export const isKitFontPair = (value: unknown): value is KitFontPair => isOneOf(KIT_FONT_PAIRS, value)
