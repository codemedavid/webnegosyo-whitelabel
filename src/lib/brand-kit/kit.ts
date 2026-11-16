/**
 * A store's brand kit: the colours, mood and lettering read from its logo,
 * each colour given a job (main, second, accent, text, card, page).
 *
 * Built from three layers, later ones winning field by field:
 *   1. rules over the logo's pixels (always available),
 *   2. the vision read (`read-logo.ts`): it may only POINT at swatches the
 *      pixels found, never invent a hex,
 *   3. the owner's taps in the wizard / Studio.
 * Every field records which layer decided it.
 *
 * Pure and browser-safe: the wizard rebuilds the kit on each tap.
 */

import { z } from 'zod'
import {
  NEUTRAL_CHROMA,
  contrast,
  deltaEHex,
  hexToOklch,
  isHex6,
  oklchToHex,
  withLightness,
} from './color'
import {
  BRAND_MOODS,
  KIT_FONT_PAIRS,
  LOGO_TYPE_STYLES,
  MOODS,
  TYPE_STYLE_FONTS,
  type BrandMood,
  type KitFontPair,
  type KitRoundness,
  type LogoShape,
  type LogoTypeStyle,
  type StoreMode,
} from './catalog'
import type { LogoBackdrop, LogoSwatches, Swatch } from './swatches'

export type KitSource = 'rules' | 'ai' | 'owner'

export interface BrandKitRoles {
  /** Buttons, prices, the hero band: the brand's main colour. */
  primary: string
  /** A second brand colour, when the logo has one. */
  secondary: string | null
  /** Highlights: kickers, stamps, badges. Equals primary on a one-colour logo. */
  accent: string
  /** Text. */
  ink: string
  /** Cards and raised panels. */
  surface: string
  /** The page behind everything. */
  background: string
}

export interface BrandKit {
  version: 1
  swatches: Array<{ hex: string; share: number }>
  roles: BrandKitRoles
  mode: StoreMode
  mood: BrandMood
  /** Three other moods offered as chips. */
  altMoods: BrandMood[]
  typeStyle: LogoTypeStyle | null
  fontPair: KitFontPair
  roundness: KitRoundness
  /** A black-and-white logo: the store stays monochrome, colour comes from the hero. */
  isMonochrome: boolean
  backdrop: LogoBackdrop
  sources: { roles: KitSource; mood: KitSource; fontPair: KitSource; mode: KitSource }
}

/** What the vision model answered, already checked against the catalog (`read-logo.ts`). */
export interface LogoRead {
  mood: BrandMood | null
  altMoods: BrandMood[]
  typeStyle: LogoTypeStyle | null
  shape: LogoShape | null
  mode: StoreMode | null
  /** Indexes into the swatch list the model was shown. */
  primary: number | null
  secondary: number | null
  accent: number | null
}

/** The owner's own choices; anything left out follows the logo. */
export interface BrandKitOverrides {
  primary?: string
  secondary?: string | null
  accent?: string
  mode?: StoreMode
  mood?: BrandMood
  fontPair?: KitFontPair
}

/** What a store gets when its logo has nothing to say (or there is no logo). */
export interface KitDefaults {
  color: string
  mood: BrandMood
  /** The store type's own pairing; null = the mood's. */
  fontPair: KitFontPair | null
}

export const brandKitOverridesSchema = z.object({
  primary: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  secondary: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional(),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  mode: z.enum(['light', 'dark']).optional(),
  mood: z.enum(BRAND_MOODS).optional(),
  fontPair: z.enum(KIT_FONT_PAIRS).optional(),
}).strict()

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const source = z.enum(['rules', 'ai', 'owner'])

export const brandKitSchema = z.object({
  version: z.literal(1),
  swatches: z.array(z.object({ hex, share: z.number().min(0).max(1) })).max(8),
  roles: z.object({ primary: hex, secondary: hex.nullable(), accent: hex, ink: hex, surface: hex, background: hex }),
  mode: z.enum(['light', 'dark']),
  mood: z.enum(BRAND_MOODS),
  altMoods: z.array(z.enum(BRAND_MOODS)).max(4),
  typeStyle: z.enum(LOGO_TYPE_STYLES).nullable(),
  fontPair: z.enum(KIT_FONT_PAIRS),
  roundness: z.enum(['sharp', 'soft', 'round']),
  isMonochrome: z.boolean(),
  backdrop: z.enum(['transparent', 'light', 'dark', 'colored', 'none']),
  sources: z.object({ roles: source, mood: source, fontPair: source, mode: source }),
})

/** A stored kit, or null when it is missing or malformed (the column is untrusted). */
export function readBrandKit(value: unknown): BrandKit | null {
  const parsed = brandKitSchema.safeParse(value)
  return parsed.success ? (parsed.data as BrandKit) : null
}

// ── Roles from pixels ───────────────────────────────────────────────────

/** A swatch this colourful is a real brand colour, not a grey. */
const BRAND_CHROMA = NEUTRAL_CHROMA * 1.3
/** Two brand colours closer than this are one colour. */
const DISTINCT = 0.12
const INK_MAX_LIGHTNESS = 0.34
const CREAM_MIN_LIGHTNESS = 0.9
const CREAM_MIN_CHROMA = 0.012
const CREAM_MAX_CHROMA = 0.06

function score(swatch: Swatch): number {
  // Share counts, but a vivid mark beats a large dull area (the old rule, in OKLab).
  return swatch.share ** 0.6 * (0.25 + swatch.c * 4)
}

function brandSwatches(swatches: readonly Swatch[]): Swatch[] {
  // A pale colour (cream, pastel wash) is a background, not a button colour.
  return swatches.filter((swatch) => swatch.c >= BRAND_CHROMA && swatch.l < 0.93).sort((a, b) => score(b) - score(a))
}

function distinctFrom(color: string, candidates: readonly Swatch[]): Swatch | undefined {
  return candidates.find((swatch) => deltaEHex(swatch.hex, color) >= DISTINCT)
}

interface PixelRoles { primary: string | null; secondary: string | null; accent: string | null }

function rolesFromPixels(logo: LogoSwatches): PixelRoles {
  const brand = brandSwatches(logo.swatches)
  if (brand.length === 0) {
    // Black-and-white: the dark ink is the brand (onboarding-launch-design-rules).
    const ink = [...logo.swatches].filter((swatch) => swatch.l <= 0.45).sort((a, b) => b.share - a.share)[0]
    return { primary: ink?.hex ?? null, secondary: null, accent: null }
  }
  const primary = brand[0].hex
  const secondary = distinctFrom(primary, brand.slice(1))?.hex ?? null
  const vivid = [...brand].sort((a, b) => b.c - a.c)
  const accent = (vivid.find((swatch) => swatch.hex !== primary && deltaEHex(swatch.hex, primary) >= DISTINCT)?.hex) ?? null
  return { primary, secondary, accent }
}

function swatchAt(logo: LogoSwatches, index: number | null): string | null {
  if (index === null || !Number.isInteger(index) || index < 0 || index >= logo.swatches.length) return null
  return logo.swatches[index].hex
}

/** The model's picks, kept only where they name a real brand-coloured swatch. */
function rolesFromRead(logo: LogoSwatches, read: LogoRead | null): PixelRoles {
  if (!read) return { primary: null, secondary: null, accent: null }
  const usable = (color: string | null) => (color && hexToOklch(color).l < 0.95 ? color : null)
  const primary = usable(swatchAt(logo, read.primary))
  const secondary = usable(swatchAt(logo, read.secondary))
  const accent = usable(swatchAt(logo, read.accent))
  return {
    primary,
    secondary: secondary && primary && deltaEHex(secondary, primary) >= DISTINCT ? secondary : null,
    accent: accent && primary && accent !== primary ? accent : null,
  }
}

// ── Neutrals ─────────────────────────────────────────────────────────────

function inkFor(logo: LogoSwatches, primary: string, mode: StoreMode): string {
  const { c, h } = hexToOklch(primary)
  if (mode === 'dark') return oklchToHex({ l: 0.955, c: Math.min(c, 0.015), h })
  // A logo's own dark ink (espresso brown, navy) is the text colour when it is dark enough.
  const ownInk = logo.swatches.filter((swatch) => swatch.l <= INK_MAX_LIGHTNESS).sort((a, b) => b.share - a.share)[0]
  if (ownInk && contrast(ownInk.hex, '#ffffff') >= 12) return ownInk.hex
  return oklchToHex({ l: 0.22, c: Math.min(c, 0.03), h })
}

function backgroundFor(logo: LogoSwatches, primary: string, mood: BrandMood, mode: StoreMode): { background: string; surface: string } {
  const { c, h } = hexToOklch(primary)
  if (mode === 'dark') {
    return { background: oklchToHex({ l: 0.17, c: Math.min(c, 0.02), h }), surface: oklchToHex({ l: 0.225, c: Math.min(c, 0.025), h }) }
  }
  // A cream in the logo (not paper white) becomes the page: the store looks printed on the same stock.
  const cream = logo.swatches.find((swatch) => swatch.l >= CREAM_MIN_LIGHTNESS && swatch.c >= CREAM_MIN_CHROMA && swatch.c <= CREAM_MAX_CHROMA)
  if (cream && contrast('#111111', cream.hex) >= 15) return { background: cream.hex, surface: '#ffffff' }
  return { background: oklchToHex({ l: 0.975, c: Math.min(c, MOODS[mood].tint), h }), surface: '#ffffff' }
}

function roundnessFor(shape: LogoShape | null, mood: BrandMood): KitRoundness {
  if (shape === 'rounded') return 'round'
  if (shape === 'sharp') return 'sharp'
  return MOODS[mood].roundness
}

function altMoodsFor(mood: BrandMood, suggested: readonly BrandMood[]): BrandMood[] {
  const picks = [...suggested, 'classic', 'modern', 'playful', 'elegant', 'rustic'].filter((candidate): candidate is BrandMood => candidate !== mood)
  return [...new Set(picks)].slice(0, 3)
}

function fontPairFor(read: LogoRead | null, mood: BrandMood, defaults: KitDefaults, moodSource: KitSource): { fontPair: KitFontPair; source: KitSource } {
  const fromType = read?.typeStyle ? TYPE_STYLE_FONTS[read.typeStyle] : null
  if (fromType) return { fontPair: fromType, source: 'ai' }
  if (moodSource === 'rules' && defaults.fontPair) return { fontPair: defaults.fontPair, source: 'rules' }
  return { fontPair: MOODS[mood].fontPair, source: moodSource }
}

export interface BuildBrandKitInput {
  /** Null when there is no logo (or it could not be decoded). */
  logo: LogoSwatches | null
  read: LogoRead | null
  defaults: KitDefaults
  overrides?: BrandKitOverrides | null
}

const EMPTY_LOGO: LogoSwatches = { swatches: [], backdrop: 'none', backdropHex: null, isMonochrome: false }

/**
 * The kit for a logo. Always succeeds: with no logo and no read it is the
 * store type's colour and mood, which is what the store got before kits.
 */
export function buildBrandKit({ logo, read, defaults, overrides }: BuildBrandKitInput): BrandKit {
  const pixels = logo ?? EMPTY_LOGO
  const fromPixels = rolesFromPixels(pixels)
  const fromRead = rolesFromRead(pixels, read)
  const owner = overrides ?? {}

  const ownerPrimary = isHex6(owner.primary) ? owner.primary.toLowerCase() : null
  const primary = (ownerPrimary ?? fromRead.primary ?? fromPixels.primary ?? defaults.color).toLowerCase()
  const rolesSource: KitSource = ownerPrimary ? 'owner' : fromRead.primary ? 'ai' : 'rules'
  // A swatch is brand colour only while the primary still comes from the logo.
  const isLogoPrimary = !ownerPrimary || pixels.swatches.some((swatch) => swatch.hex === ownerPrimary)
  const logoSecondary = isLogoPrimary ? (fromRead.secondary ?? fromPixels.secondary) : null
  const secondary = owner.secondary !== undefined
    ? (isHex6(owner.secondary) ? owner.secondary.toLowerCase() : null)
    : (logoSecondary && logoSecondary !== primary ? logoSecondary : null)
  const logoAccent = isLogoPrimary ? (fromRead.accent ?? fromPixels.accent) : null
  const accent = (isHex6(owner.accent) ? owner.accent.toLowerCase() : null) ?? (logoAccent && logoAccent !== primary ? logoAccent : secondary ?? primary)

  const mood: BrandMood = owner.mood ?? read?.mood ?? defaults.mood
  const moodSource: KitSource = owner.mood ? 'owner' : read?.mood ? 'ai' : 'rules'
  const mode: StoreMode = owner.mode ?? (read?.mode === 'dark' && pixels.backdrop === 'dark' ? 'dark' : 'light')
  const modeSource: KitSource = owner.mode ? 'owner' : mode === 'dark' ? 'ai' : 'rules'
  const font = owner.fontPair ? { fontPair: owner.fontPair, source: 'owner' as const } : fontPairFor(read, mood, defaults, moodSource)
  const { background, surface } = backgroundFor(pixels, primary, mood, mode)
  const isMonochrome = !ownerPrimary && Boolean(logo) && pixels.swatches.length > 0 && hexToOklch(primary).c < BRAND_CHROMA

  return {
    version: 1,
    swatches: pixels.swatches.map((swatch) => ({ hex: swatch.hex, share: Math.round(swatch.share * 1000) / 1000 })),
    roles: { primary, secondary, accent, ink: inkFor(pixels, primary, mode), surface, background },
    mode,
    mood,
    altMoods: altMoodsFor(mood, read?.altMoods ?? []),
    typeStyle: read?.typeStyle ?? null,
    fontPair: font.fontPair,
    roundness: roundnessFor(read?.shape ?? null, mood),
    isMonochrome,
    backdrop: pixels.backdrop,
    sources: { roles: rolesSource, mood: moodSource, fontPair: font.source, mode: modeSource },
  }
}

/** The kit's colours, biggest job first, for the swatch row (no duplicates). */
export function kitColors(kit: BrandKit): string[] {
  return [...new Set([kit.roles.primary, kit.roles.secondary, kit.roles.accent, ...kit.swatches.map((swatch) => swatch.hex)].filter(isHex6))]
}

/** A deep shade of the primary for bands and dark panels (keeps the hue). */
export function deepShade(color: string, lightness = 0.28): string {
  const { l } = hexToOklch(color)
  return l <= lightness ? color : withLightness(color, lightness)
}
