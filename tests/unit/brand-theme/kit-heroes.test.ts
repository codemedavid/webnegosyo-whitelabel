import { describe, it, expect } from '@jest/globals'
import { buildBrandKit, type BrandKit } from '@/lib/brand-kit/kit'
import { contrast, hexToOklch } from '@/lib/brand-kit/color'
import type { LogoSwatches, Swatch } from '@/lib/brand-kit/swatches'
import { heroDesignV5Schema } from '@/lib/hero-builder/schema'
import { recolorDesign } from '@/lib/brand-theme/hero-colors'
import { availableKitHeroes, buildKitHero, kitHeroHeader, pickKitHero, type KitHeroInput } from '@/lib/onboarding/launch-kit-heroes'
import { LAUNCH_HEROES, buildLaunchHero, hasOwnPalette } from '@/lib/onboarding/launch-heroes'
import type { LaunchCopy } from '@/lib/onboarding/launch-copy'

function swatch(hex: string, share: number): Swatch {
  const { l, c, h } = hexToOklch(hex)
  return { hex, share, l, c, h }
}
const logo = (...colors: string[]): LogoSwatches => ({ swatches: colors.map((hex, index) => swatch(hex, 0.6 / (index + 1))), backdrop: 'transparent', backdropHex: null, isMonochrome: false })

const KITS: Record<string, BrandKit> = {
  'red + gold': buildBrandKit({ logo: logo('#c81e28', '#e0b44c'), read: null, defaults: { color: '#c0392b', mood: 'classic', fontPair: null } }),
  'pale yellow': buildBrandKit({ logo: logo('#f5e663'), read: null, defaults: { color: '#c0392b', mood: 'playful', fontPair: null } }),
  'deep green dark mode': buildBrandKit({ logo: logo('#1e5631', '#f2c14e'), read: null, defaults: { color: '#c0392b', mood: 'elegant', fontPair: null }, overrides: { mode: 'dark' } }),
  'black and white': buildBrandKit({ logo: { ...logo('#1c1c1c'), isMonochrome: true }, read: null, defaults: { color: '#c0392b', mood: 'bold', fontPair: null } }),
}

const COPY: LaunchCopy = { kicker: 'Silog all day', headline: 'Breakfast plates worth waking up for', body: 'Cooked when you order.', highlights: ['Tapsilog', 'Garlic rice', 'Sawsawan'], primaryCta: 'Order now' }

function input(kit: BrandKit, storeType: KitHeroInput['storeType'] = 'restaurant'): KitHeroInput {
  return {
    storeName: "Juan's Kitchen", storeType, orderTypes: ['pickup', 'delivery'], paymentNames: ['GCash'],
    hours: { open: '09:00', close: '21:00', closedDays: [] },
    favorites: [{ name: 'Tapsilog', price: 180 }, { name: 'Longsilog', price: 160 }],
    menuCategories: ['Silog'], buttonColor: kit.roles.primary, kit, logoUrl: 'https://ik.imagekit.io/demo/logo.png',
  }
}

const TEMPLATE_LITERALS = ['#3b0d14', '#f6eee3', '#e0b44c', '#1f2a24', '#f5f1e8', '#fde68a', '#c9a96e', '#f4efe6', '#4d5b3a', '#fbf3e6', '#3b2a1a']

describe('kit heroes', () => {
  for (const [name, kit] of Object.entries(KITS)) {
    for (const storeType of ['restaurant', 'bakery'] as const) {
      it(`${name} (${storeType}): every available hero is a valid design with a readable header`, () => {
        const hero = input(kit, storeType)
        const ids = availableKitHeroes(hero)
        expect(ids.slice(0, 2)).toEqual(['logo-stage', 'brand-split'])
        for (const id of ids) {
          const design = buildKitHero(id, hero, COPY)
          const parsed = heroDesignV5Schema.safeParse(design)
          expect(parsed.success ? id : `${id}: ${parsed.error?.issues[0]?.message}`).toBe(id)
          const json = JSON.stringify(design).toLowerCase()
          if (!kit.isMonochrome) for (const literal of TEMPLATE_LITERALS.filter((hex) => !kit.swatches.some((own) => own.hex === hex))) expect(json.includes(literal) ? `${id} kept ${literal}` : '').toBe('')
          const header = kitHeroHeader(id, hero)
          if (header.header_color) expect(contrast(header.header_font_color, header.header_color)).toBeGreaterThanOrEqual(4.5)
        }
      })
    }
  }

  it('a black-and-white kit keeps the template palette (Karamotan rule)', () => {
    const kit = KITS['black and white']
    const plain = buildLaunchHero('press-quote', input(kit), COPY)
    const withoutIds = (value: unknown) => JSON.stringify(value).replace(/"id":"[^"]*"/g, '')
    expect(withoutIds(buildKitHero('press-quote', input(kit), COPY).sections)).toBe(withoutIds(plain.sections))
    // A monochrome store gets a template that brings its own colour, never a logo hero on a grey band.
    const picked = pickKitHero(kit, availableKitHeroes(input(kit)))
    expect(picked && hasOwnPalette(picked as never)).toBe(true)
  })

  it('no logo = no logo heroes', () => {
    const ids = availableKitHeroes({ ...input(KITS['red + gold']), logoUrl: null })
    expect(ids).toEqual(expect.not.arrayContaining(['logo-stage', 'brand-split']))
    expect(ids.length).toBeGreaterThan(0)
    expect(ids.every((id) => (LAUNCH_HEROES as readonly string[]).includes(id))).toBe(true)
  })

  it('recolorDesign swaps hex and rgba, keeping alpha', () => {
    const design = { version: 5, theme: { colors: {}, headingFont: '', bodyFont: '', buttonRadius: 8 }, sections: [{ style: { color: '#F6EEE3', shadow: 'rgba(246,238,227,0.7)' } }] } as never
    const out = recolorDesign(design, { '#f6eee3': '#112233' }) as unknown as { sections: Array<{ style: Record<string, string> }> }
    expect(out.sections[0].style).toEqual({ color: '#112233', shadow: 'rgba(17,34,51,0.7)' })
  })
})
