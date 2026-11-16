import { BRANDING_FIELD_INDEX } from '@/lib/branding-registry'
import { buildBrandKit } from '@/lib/brand-kit/kit'
import { themeFromKit } from '@/lib/brand-theme/theme'
import { studioValuesFromKit } from '@/lib/brand-theme/restyle'
import { listTenantContrastIssues } from '@/lib/branding-studio/tenant-contrast'

const kit = buildBrandKit({ logo: null, read: null, defaults: { color: '#c0392b', mood: 'classic', fontPair: null } })

describe('studioValuesFromKit', () => {
  it('only Studio fields, tracking style flattened', () => {
    const values = studioValuesFromKit(kit)
    for (const id of Object.keys(values)) expect(BRANDING_FIELD_INDEX[id]).toBeDefined()
    expect(values.primary_color).toBe(kit.roles.primary)
    expect(Object.keys(values).some((id) => id.startsWith('tracking_style.'))).toBe(true)
  })

  it('names what the Studio cannot show (the list is pinned so a new theme key gets a field or a decision)', () => {
    const patch = themeFromKit(kit) as Record<string, unknown>
    const dropped = [
      ...Object.keys(patch).filter((key) => key !== 'tracking_style' && !BRANDING_FIELD_INDEX[key]),
      ...Object.keys(patch.tracking_style as object).filter((key) => !BRANDING_FIELD_INDEX[`tracking_style.${key}`]).map((key) => `tracking_style.${key}`),
    ]
    expect(dropped).toMatchSnapshot()
  })
})

describe('restyle over a store that already has choices saved', () => {
  const kits = [
    kit,
    buildBrandKit({ logo: null, read: null, defaults: { color: '#050409', mood: 'modern', fontPair: null } }),
    buildBrandKit({ logo: null, read: null, defaults: { color: '#f5d742', mood: 'playful', fontPair: null }, overrides: { mode: 'dark' } }),
  ]
  const HERO = ['gradient', 'solid', 'soft', 'outline']
  const BAND = ['gradient', 'solid', 'soft', 'plain']

  it.each(kits.map((item) => [item.roles.primary, item.mode, item] as const))('%s %s stays readable whatever was saved', (_p, _m, item) => {
    const values = studioValuesFromKit(item)
    for (const hero_style of HERO) for (const band_style of BAND) {
      // sample-demo, 2026-11-16: a saved 'soft' hero put white hero text on a pale tint (1.4:1).
      const saved = { tracking_style: { accent: '#e11d48', corners: 'soft', hero_style, band_style } }
      expect(listTenantContrastIssues(values, saved)).toEqual([])
    }
  })
})
