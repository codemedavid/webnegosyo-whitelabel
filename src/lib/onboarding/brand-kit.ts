/**
 * The brand kit of one set-up: the logo's stored read (`assets.brandKit`)
 * plus the owner's taps (`answers.brandKit`, `answers.brandColor`).
 *
 * The SAME function runs in the wizard (live preview) and in the build, so
 * the store launches with exactly the kit the owner last saw. A set-up
 * without a logo has no kit and launches exactly as before kits.
 *
 * Pure and browser-safe.
 */

import { buildBrandKit, type BrandKit, type BrandKitOverrides, type KitDefaults } from '@/lib/brand-kit/kit'
import { isKitFontPair, type BrandMood } from '@/lib/brand-kit/catalog'
import { usableRecord } from '@/lib/brand-kit/record'
import { STORE_TYPES, type StoreType } from './store-type'

const MOOD_FOR_TYPE: Record<StoreType, BrandMood> = {
  restaurant: 'classic',
  cafe: 'cozy',
  milk_tea: 'playful',
  bakery: 'cozy',
  other: 'modern',
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function kitDefaults(storeType: StoreType): KitDefaults {
  const type = STORE_TYPES[storeType]
  return { color: type.defaultColor, mood: MOOD_FOR_TYPE[storeType], fontPair: isKitFontPair(type.fontPair) ? type.fontPair : null }
}

export interface OnboardingKitInput {
  storeType: StoreType | ''
  /** `assets.brandKit` (untrusted). */
  record: unknown
  logoUrl: string | null | undefined
  vibeUrl: string | null | undefined
  /** The wizard's colour pick (the kit's main colour). */
  brandColor?: string | null
  overrides?: BrandKitOverrides | null
}

/** The kit, or null when the set-up has no readable logo record. */
export function onboardingKit(input: OnboardingKitInput): BrandKit | null {
  const record = usableRecord(input.record, input.logoUrl, input.vibeUrl)
  if (!record) return null
  const picked = input.brandColor && HEX_COLOR.test(input.brandColor) ? input.brandColor.toLowerCase() : undefined
  const overrides: BrandKitOverrides = { ...(picked ? { primary: picked } : {}), ...(input.overrides ?? {}) }
  return buildBrandKit({ logo: record.logo, read: record.read, defaults: kitDefaults(input.storeType || 'other'), overrides })
}
