/**
 * Server half of the brand kit: decode a logo with sharp and read its
 * swatches; ask a vision model what the logo says (`readLogoWithAi`).
 *
 * Neither ever throws: a logo that cannot be decoded has no swatches, and a
 * read that fails (no key, timeout, an answer off the catalog) is null, so
 * the kit falls back to rules over the pixels.
 */

import 'server-only'

import { openRouterChat, type VisionChatMessage } from '@/lib/ai/openrouter'
import { PARSE_MENU_MODEL } from '@/lib/ai-menu-parser-request'
import { buildLogoReadPrompt, parseLogoRead } from './read-logo'
import { extractSwatches, type LogoSwatches } from './swatches'
import type { LogoRead } from './kit'

/** Logos are shrunk to this box before counting: colour, not detail, matters. */
const SAMPLE_SIZE = 96
/**
 * Owner decision D1 (2026-11-16): a Gemini Flash-class vision model; the
 * menu parser's vision model is the fallback when the id is rejected.
 */
export const BRAND_READ_MODEL = process.env.ONBOARDING_BRAND_MODEL || 'google/gemini-2.5-flash'
const BRAND_READ_TIMEOUT_MS = 15_000
const BRAND_READ_MAX_TOKENS = 300

// sharp is loaded on first use, never at import (see onboarding/logo-color.ts:
// a missing native binary must cost the colours, not the route).
export async function logoSwatchesFromImage(buffer: Buffer): Promise<LogoSwatches | null> {
  try {
    const { default: sharp } = await import('sharp')
    const { data, info } = await sharp(buffer)
      .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    return extractSwatches(new Uint8Array(data.buffer, data.byteOffset, data.length), info.channels, info.width, info.height)
  } catch (error) {
    console.warn('[brand-kit] logo could not be decoded', error instanceof Error ? error.message : error)
    return null
  }
}

export interface LogoReadInput {
  storeName: string
  storeTypeLabel: string
  logo: LogoSwatches
  /** `data:` URLs (or https). */
  logoImage: string
  vibeImage?: string | null
}

export type LogoReadModel = (messages: Array<{ role: 'system'; content: string } | VisionChatMessage>) => Promise<string>

const defaultModel: LogoReadModel = async (messages) => {
  const result = await openRouterChat({
    model: BRAND_READ_MODEL,
    fallbackModel: PARSE_MENU_MODEL,
    messages,
    maxTokens: BRAND_READ_MAX_TOKENS,
    temperature: 0.2,
    timeoutMs: BRAND_READ_TIMEOUT_MS,
    title: 'WebNegosyo brand kit',
  })
  return result.content
}

export async function readLogoWithAi(input: LogoReadInput, model: LogoReadModel = defaultModel): Promise<LogoRead | null> {
  try {
    const prompt = buildLogoReadPrompt({ storeName: input.storeName, storeTypeLabel: input.storeTypeLabel, logo: input.logo, hasVibePhoto: Boolean(input.vibeImage) })
    const images = [input.logoImage, ...(input.vibeImage ? [input.vibeImage] : [])]
    const content = await model([
      { role: 'system', content: prompt.system },
      { role: 'user', content: [{ type: 'text', text: prompt.text }, ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } }))] },
    ])
    const read = parseLogoRead(content, input.logo.swatches.length)
    if (!read) console.warn('[brand-kit] logo read answered off-catalog; using the pixels')
    return read
  } catch (error) {
    console.warn('[brand-kit] logo read unavailable; using the pixels', error instanceof Error ? error.message : error)
    return null
  }
}
