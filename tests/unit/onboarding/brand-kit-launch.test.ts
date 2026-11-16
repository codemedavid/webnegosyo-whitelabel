/**
 * The set-up link's brand-kit path: kit from the stored logo read + owner taps,
 * the kit launch branding, the design step choosing among kit heroes, and the
 * thank-you + tracking family pages.
 */
import { describe, it, expect } from '@jest/globals'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_MOODS } from '@/lib/brand-kit/catalog'
import { buildBrandKit } from '@/lib/brand-kit/kit'
import { hexToOklch } from '@/lib/brand-kit/color'
import { newRecord } from '@/lib/brand-kit/record'
import type { LogoSwatches, Swatch } from '@/lib/brand-kit/swatches'
import { listTenantContrastIssues } from '@/lib/branding-studio/tenant-contrast'
import { brandingPatchSchema } from '@/lib/branding-service'
import { heroDesignV5Schema } from '@/lib/hero-builder/schema'
import { onboardingKit, kitDefaults } from '@/lib/onboarding/brand-kit'
import { chooseLaunchDesign, kitHeroInput, type StoreFacts } from '@/lib/onboarding/design-step'
import { summarizeMenuShape } from '@/lib/onboarding/design-pick'
import { LAUNCH_DESIGNED_PAGES, applyLaunchPages, launchPageDesign } from '@/lib/onboarding/launch-pages'
import { buildKitLaunchBranding, buildLaunchDesign, STORE_LOOK_IDS, STORE_TYPES, type StoreType } from '@/lib/onboarding/store-type'
import { buildKitHero } from '@/lib/onboarding/launch-kit-heroes'
import { onboardingAnswersSchema, type OnboardingAnswers } from '@/lib/onboarding/answers'

function swatch(hex: string, share: number): Swatch {
  const { l, c, h } = hexToOklch(hex)
  return { hex, share, l, c, h }
}
const LOGO: LogoSwatches = { swatches: [swatch('#1e5631', 0.6), swatch('#f2c14e', 0.3)], backdrop: 'transparent', backdropHex: null, isMonochrome: false }
const LOGO_URL = 'https://ik.imagekit.io/demo/onboarding/logo.png'

const ANSWERS = {
  storeName: 'Migos', storeType: 'restaurant', tagline: '', orderTypes: ['pickup', 'delivery'], bestSellers: [],
  payments: { cash: true }, hours: { open: '09:00', close: '21:00', closedDays: [], stopOrdersWhenClosed: true },
} as unknown as OnboardingAnswers

const FACTS: StoreFacts = {
  shape: summarizeMenuShape([{ categoryName: 'Silog', itemName: 'Tapsilog', price: 180 }, { categoryName: 'Silog', itemName: 'Longsilog', price: 160 }]),
  favorites: [{ name: 'Tapsilog', price: 180 }, { name: 'Longsilog', price: 160 }],
  buttonColor: '#1e5631',
  logoUrl: LOGO_URL,
}

describe('onboardingKit', () => {
  it('no logo record = no kit (the store launches as before kits)', () => {
    expect(onboardingKit({ storeType: 'restaurant', record: null, logoUrl: LOGO_URL, vibeUrl: null })).toBeNull()
    expect(onboardingKit({ storeType: 'restaurant', record: newRecord(LOGO_URL, null, LOGO), logoUrl: 'https://ik.imagekit.io/demo/other.png', vibeUrl: null })).toBeNull()
  })

  it('the wizard colour pick and the kit taps both reach the kit', () => {
    const kit = onboardingKit({ storeType: 'cafe', record: newRecord(LOGO_URL, null, LOGO), logoUrl: LOGO_URL, vibeUrl: null, brandColor: '#7B4A2D', overrides: { mood: 'elegant' } })
    expect(kit?.roles.primary).toBe('#7b4a2d')
    expect(kit?.mood).toBe('elegant')
  })

  it('older drafts without brandKit still submit; a bad tap is refused', () => {
    const base = { ...ANSWERS }
    expect(onboardingAnswersSchema.safeParse(base).success).toBe(true)
    expect(onboardingAnswersSchema.safeParse({ ...base, brandKit: { mood: 'rustic', fontPair: 'hand lettered' } }).success).toBe(true)
    expect(onboardingAnswersSchema.safeParse({ ...base, brandKit: { primary: 'red' } }).success).toBe(false)
  })
})

describe('buildKitLaunchBranding', () => {
  const types = Object.keys(STORE_TYPES) as StoreType[]
  for (const storeType of types) {
    for (const mode of ['light', 'dark'] as const) {
      it(`${storeType} ${mode}: saveable, readable, never menuboard`, () => {
        const kit = buildBrandKit({ logo: LOGO, read: null, defaults: kitDefaults(storeType), overrides: { mode } })
        for (const look of [null, ...STORE_LOOK_IDS]) {
          const patch = buildKitLaunchBranding({ storeType, storeName: 'Migos', hasItemPhotos: false, look }, kit)
          expect(brandingPatchSchema.safeParse(patch).success).toBe(true)
          expect(patch.card_template).not.toBe('menuboard')
          expect(listTenantContrastIssues(patch as Record<string, unknown>, {})).toEqual([])
          expect(patch.font_pair).toBe(kit.fontPair)
        }
      })
    }
  }

  it('a kit lettering read from the logo beats the design AI font; a rules font does not', () => {
    const read = { mood: 'rustic' as const, altMoods: [], typeStyle: 'hand' as const, shape: null, mode: null, primary: 0, secondary: null, accent: null }
    const fromLogo = buildBrandKit({ logo: LOGO, read, defaults: kitDefaults('restaurant') })
    expect(buildLaunchDesign('restaurant', { look: 'shop', fontPair: 'elegant serif' }, fromLogo).font_pair).toBe('hand lettered')
    const fromRules = buildBrandKit({ logo: LOGO, read: null, defaults: kitDefaults('restaurant') })
    expect(buildLaunchDesign('restaurant', { look: 'shop', fontPair: 'elegant serif' }, fromRules).font_pair).toBe('elegant serif')
  })
})

describe('design step with a kit', () => {
  const kit = buildBrandKit({ logo: LOGO, read: null, defaults: kitDefaults('restaurant'), overrides: { mood: 'playful' } })

  it('the AI may pick a logo hero, and it builds', async () => {
    const model = async () => JSON.stringify({ look: 'shop', hero: 'logo-stage', fontPair: 'modern sans', reason: 'Fits.', copy: { kicker: 'Silog house', headline: 'Silog plates made fresh', body: 'Tapsilog and longsilog.', highlights: ['Tapsilog', 'Longsilog', 'Garlic rice'], primaryCta: 'Order now' } })
    const choice = await chooseLaunchDesign(ANSWERS, FACTS, model, kit)
    expect(choice.hero).toBe('logo-stage')
    expect(heroDesignV5Schema.safeParse(buildKitHero(choice.hero, kitHeroInput(ANSWERS, FACTS, kit), choice.copy)).success).toBe(true)
  })

  it('without the AI the mood picks the hero', async () => {
    const choice = await chooseLaunchDesign(ANSWERS, FACTS, async () => { throw new Error('down') }, kit)
    expect(choice.source).toBe('rules')
    expect(choice.hero).toBe('logo-stage')
  })

  it('a logo hero the store cannot have (no logo) is refused', async () => {
    const model = async () => JSON.stringify({ look: 'shop', hero: 'logo-stage', reason: 'x', copy: {} })
    const choice = await chooseLaunchDesign(ANSWERS, { ...FACTS, logoUrl: null }, model, kit)
    expect(choice.hero).not.toBe('logo-stage')
  })
})

describe('launch pages', () => {
  it('every mood has a thank-you and tracking design that passes Publish', () => {
    for (const mood of BRAND_MOODS) for (const page of LAUNCH_DESIGNED_PAGES) expect(() => launchPageDesign(page, mood)).not.toThrow()
  })

  it('writes both pages in one update and asserts the row', async () => {
    const updates: Array<Record<string, unknown>> = []
    const admin = {
      from: () => ({ update: (patch: Record<string, unknown>) => { updates.push(patch); return { eq: () => ({ select: () => Promise.resolve({ data: [{ id: 't1' }], error: null }) }) } } }),
    } as unknown as SupabaseClient
    await expect(applyLaunchPages(admin as never, 't1', 'rustic')).resolves.toBe('receipt-roll')
    expect(Object.keys(updates[0]).sort()).toEqual(['confirmation_design', 'confirmation_design_enabled', 'tracking_design', 'tracking_design_enabled'])
    const none = { from: () => ({ update: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) }) }) } as unknown as SupabaseClient
    await expect(applyLaunchPages(none as never, 't1', 'rustic')).rejects.toThrow('store not found')
  })
})
