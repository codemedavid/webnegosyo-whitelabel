/**
 * What a vision model sees in a logo, asked in the brand kit's own words.
 *
 * The model is shown the logo (and optionally a photo of the place or a
 * dish) plus the swatches the PIXELS found, numbered. It answers with catalog
 * ids only: a mood, the lettering style, the shape, light or dark, and which
 * NUMBERED swatch plays which job. It can never invent a colour: a hex it
 * writes is ignored, an index that does not exist is dropped. Every field is
 * checked on its own, so one bad field costs that field, not the read.
 *
 * Pure: prompt building and answer parsing only. The call is in `read-logo-run.ts`.
 */

import { BRAND_MOODS, LOGO_SHAPES, LOGO_TYPE_STYLES, MOODS, isOneOf, type BrandMood } from './catalog'
import type { LogoRead } from './kit'
import type { LogoSwatches } from './swatches'

export interface LogoReadPrompt {
  system: string
  text: string
}

const MAX_ALT_MOODS = 3

function percent(share: number): string {
  return `${Math.max(1, Math.round(share * 100))}%`
}

export function buildLogoReadPrompt(input: { storeName: string; storeTypeLabel: string; logo: LogoSwatches; hasVibePhoto: boolean }): LogoReadPrompt {
  const swatches = input.logo.swatches.length > 0
    ? input.logo.swatches.map((swatch, index) => `${index}: ${swatch.hex} covers ${percent(swatch.share)}${swatch.isBackground ? ' (the logo\'s backdrop shape)' : ''}`).join('\n')
    : '(none found)'
  const moods = BRAND_MOODS.map((mood) => `${mood} (${MOODS[mood].words.join(', ')})`).join('; ')
  const system = [
    'You are a brand designer setting up an online menu for a small Filipino food business.',
    'Look at the logo and describe its brand using ONLY the ids given. Answer with one JSON object and nothing else.',
  ].join(' ')
  const text = [
    `Store: ${input.storeName.slice(0, 80)} (${input.storeTypeLabel}).`,
    input.hasVibePhoto ? 'Image 1 is the logo. Image 2 is a photo of the place or a dish: use it for the mood only.' : 'The image is the logo.',
    `Colours measured from the logo's pixels:\n${swatches}`,
    'Fields:',
    `- "mood": one of ${moods}.`,
    `- "alt_moods": up to 3 other moods from the same list that would also suit it.`,
    `- "type_style": the lettering in the logo, one of ${LOGO_TYPE_STYLES.join(', ')} (hand = hand-drawn or brush, script = joined cursive, slab = heavy square serifs, display = tall poster letters). Use null when the logo has no letters.`,
    `- "shape": one of ${LOGO_SHAPES.join(', ')} (rounded = circles, soft corners, bubbly letters).`,
    '- "mode": "dark" only if the brand clearly lives on a dark background (black or deep backdrop with light marks), else "light".',
    '- "primary": the NUMBER of the colour that is the main brand colour (what the buttons should be). Prefer the colour of the main mark or name, not a backdrop of plain white.',
    '- "secondary": the number of a second brand colour, or null.',
    '- "accent": the number of the colour for small highlights (stars, badges, stamps), or null.',
    'Use numbers from the list above only. Never write a hex code.',
    'Example: {"mood":"rustic","alt_moods":["cozy","classic"],"type_style":"hand","shape":"rounded","mode":"light","primary":1,"secondary":0,"accent":2}',
  ].join('\n')
  return { system, text }
}

function jsonObject(content: string): Record<string, unknown> | null {
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(content.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function indexIn(value: unknown, count: number): number | null {
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value
  return typeof number === 'number' && Number.isInteger(number) && number >= 0 && number < count ? number : null
}

/** The model's answer kept field by field; null when nothing usable came back. */
export function parseLogoRead(content: string, swatchCount: number): LogoRead | null {
  const raw = jsonObject(content)
  if (!raw) return null
  const mood = isOneOf(BRAND_MOODS, raw.mood) ? raw.mood : null
  const altMoods = Array.isArray(raw.alt_moods)
    ? [...new Set(raw.alt_moods.filter((value): value is BrandMood => isOneOf(BRAND_MOODS, value) && value !== mood))].slice(0, MAX_ALT_MOODS)
    : []
  const read: LogoRead = {
    mood,
    altMoods,
    typeStyle: isOneOf(LOGO_TYPE_STYLES, raw.type_style) ? raw.type_style : null,
    shape: isOneOf(LOGO_SHAPES, raw.shape) ? raw.shape : null,
    mode: raw.mode === 'dark' || raw.mode === 'light' ? raw.mode : null,
    primary: indexIn(raw.primary, swatchCount),
    secondary: indexIn(raw.secondary, swatchCount),
    accent: indexIn(raw.accent, swatchCount),
  }
  const hasAnything = read.mood || read.typeStyle || read.shape || read.mode || read.primary !== null
  return hasAnything ? read : null
}
