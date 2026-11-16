/**
 * The guard that makes "use the logo's colours everywhere" safe: for ANY kit
 * (random logos, random owner picks, light and dark), the store the theme
 * engine paints has nothing hard to read — the Branding Studio's own checker
 * (`listTenantContrastIssues`, store pairs + order page + loyalty card) finds
 * no issue, and the engine's own pairs pass AA.
 */
import { describe, it, expect } from '@jest/globals'
import fc from 'fast-check'
import { propertyParameters } from '../../utils/property'
import { buildBrandKit, type BrandKitOverrides, type LogoRead } from '@/lib/brand-kit/kit'
import { BRAND_MOODS, KIT_FONT_PAIRS, LOGO_SHAPES, LOGO_TYPE_STYLES } from '@/lib/brand-kit/catalog'
import { contrast, hexToOklch, rgbToHex } from '@/lib/brand-kit/color'
import type { LogoSwatches, Swatch } from '@/lib/brand-kit/swatches'
import { themeColors, themeFromKit } from '@/lib/brand-theme/theme'
import { listTenantContrastIssues } from '@/lib/branding-studio/tenant-contrast'

const hexArb = fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }))
  .map(([r, g, b]) => rgbToHex({ r, g, b }))

const swatchArb = fc.tuple(hexArb, fc.double({ min: 0.012, max: 1, noNaN: true }), fc.boolean()).map(([hex, share, isBackground]): Swatch => {
  const { l, c, h } = hexToOklch(hex)
  return { hex, share, l, c, h, ...(isBackground ? { isBackground } : {}) }
})

const logoArb: fc.Arbitrary<LogoSwatches | null> = fc.option(
  fc.record({
    swatches: fc.array(swatchArb, { maxLength: 6 }),
    backdrop: fc.constantFrom('transparent', 'light', 'dark', 'colored', 'none' as const),
    backdropHex: fc.constant(null),
    isMonochrome: fc.boolean(),
  }),
  { nil: null },
)

const indexArb = fc.option(fc.integer({ min: 0, max: 7 }), { nil: null })
const readArb: fc.Arbitrary<LogoRead | null> = fc.option(
  fc.record({
    mood: fc.option(fc.constantFrom(...BRAND_MOODS), { nil: null }),
    altMoods: fc.array(fc.constantFrom(...BRAND_MOODS), { maxLength: 3 }),
    typeStyle: fc.option(fc.constantFrom(...LOGO_TYPE_STYLES), { nil: null }),
    shape: fc.option(fc.constantFrom(...LOGO_SHAPES), { nil: null }),
    mode: fc.option(fc.constantFrom('light', 'dark' as const), { nil: null }),
    primary: indexArb,
    secondary: indexArb,
    accent: indexArb,
  }),
  { nil: null },
)

const overridesArb: fc.Arbitrary<BrandKitOverrides> = fc.record({
  primary: hexArb,
  secondary: fc.option(hexArb, { nil: null }),
  accent: hexArb,
  mode: fc.constantFrom('light', 'dark' as const),
  mood: fc.constantFrom(...BRAND_MOODS),
  fontPair: fc.constantFrom(...KIT_FONT_PAIRS),
}, { requiredKeys: [] })

const kitArb = fc.record({ logo: logoArb, read: readArb, overrides: overridesArb, color: hexArb })
  .map(({ logo, read, overrides, color }) => buildBrandKit({ logo, read, overrides, defaults: { color, mood: 'classic', fontPair: null } }))

describe('theme engine contrast contract', () => {
  it('the Studio contrast checker finds nothing on any kit-themed store', () => {
    fc.assert(fc.property(kitArb, fc.constantFrom('storefront', 'kiosk', 'arch', 'bistro', 'sticker'), (kit, card) => {
      const issues = listTenantContrastIssues({ ...themeFromKit(kit), card_template: card, hero_preset: 'minimal' }, {})
      expect(issues).toEqual([])
    }), propertyParameters())
  })

  it('every pair the engine itself paints passes AA', () => {
    fc.assert(fc.property(kitArb, (kit) => {
      const t = themeColors(kit)
      expect(contrast(t.text, t.surface)).toBeGreaterThanOrEqual(7)
      expect(contrast(t.text, t.background)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.textSecondary, t.surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.brandText, t.surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.buttonInk, t.button)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.tintInk, t.tint)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.accentText, t.background)).toBeGreaterThanOrEqual(3)
      expect(contrast(t.accentInk, t.accent)).toBeGreaterThanOrEqual(3)
      expect(contrast(t.bandInk, t.band)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t.bandInk, t.bandEnd)).toBeGreaterThanOrEqual(4.5)
    }), propertyParameters())
  })

  it('every value is a colour or a known choice the save schema accepts', async () => {
    const { brandingPatchSchema } = await import('@/lib/branding-service')
    fc.assert(fc.property(kitArb, (kit) => {
      const parsed = brandingPatchSchema.safeParse(themeFromKit(kit))
      expect(parsed.success ? [] : parsed.error.issues).toEqual([])
    }), propertyParameters({ numRuns: 50 }))
  })
})
