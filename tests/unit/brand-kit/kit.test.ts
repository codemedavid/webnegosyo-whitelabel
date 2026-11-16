import { describe, it, expect } from '@jest/globals'
import { buildBrandKit, readBrandKit, type KitDefaults, type LogoRead } from '@/lib/brand-kit/kit'
import { buildLogoReadPrompt, parseLogoRead } from '@/lib/brand-kit/read-logo'
import { usableRecord, newRecord, isReadRunning } from '@/lib/brand-kit/record'
import { contrast, deltaEHex, hexToOklch } from '@/lib/brand-kit/color'
import type { LogoSwatches, Swatch } from '@/lib/brand-kit/swatches'

function swatch(hex: string, share: number, extra: Partial<Swatch> = {}): Swatch {
  const { l, c, h } = hexToOklch(hex)
  return { hex, share, l, c, h, ...extra }
}

const DEFAULTS: KitDefaults = { color: '#c0392b', mood: 'classic', fontPair: 'modern sans' }
const RED_GOLD: LogoSwatches = { swatches: [swatch('#c81e28', 0.6), swatch('#e0b44c', 0.3), swatch('#1a1a1a', 0.1)], backdrop: 'transparent', backdropHex: null, isMonochrome: false }
const BW: LogoSwatches = { swatches: [swatch('#1c1c1c', 0.9), swatch('#8a8a8a', 0.1)], backdrop: 'transparent', backdropHex: null, isMonochrome: true }
const CREAM_COFFEE: LogoSwatches = { swatches: [swatch('#f3e7d3', 0.5), swatch('#5a3a22', 0.4), swatch('#2a1d14', 0.1)], backdrop: 'transparent', backdropHex: null, isMonochrome: false }

const READ: LogoRead = { mood: 'rustic', altMoods: ['cozy'], typeStyle: 'hand', shape: 'rounded', mode: 'light', primary: 1, secondary: null, accent: 0 }

describe('buildBrandKit', () => {
  it('no logo, no read = the store type colour and mood (what stores got before kits)', () => {
    const kit = buildBrandKit({ logo: null, read: null, defaults: DEFAULTS })
    expect(kit.roles.primary).toBe('#c0392b')
    expect(kit.mood).toBe('classic')
    expect(kit.fontPair).toBe('modern sans')
    expect(kit.isMonochrome).toBe(false)
    expect(kit.sources).toEqual({ roles: 'rules', mood: 'rules', fontPair: 'rules', mode: 'rules' })
  })

  it('a two-colour logo gives a primary AND a second colour', () => {
    const kit = buildBrandKit({ logo: RED_GOLD, read: null, defaults: DEFAULTS })
    expect(deltaEHex(kit.roles.primary, '#c81e28')).toBeLessThan(0.01)
    expect(kit.roles.secondary).toBe('#e0b44c')
    expect(kit.roles.accent).toBe('#e0b44c')
  })

  it('a black-and-white logo stays monochrome (owner rule)', () => {
    const kit = buildBrandKit({ logo: BW, read: null, defaults: DEFAULTS })
    expect(kit.roles.primary).toBe('#1c1c1c')
    expect(kit.isMonochrome).toBe(true)
    expect(kit.roles.secondary).toBeNull()
  })

  it('a cream in the logo becomes the page and its dark brown the text', () => {
    const kit = buildBrandKit({ logo: CREAM_COFFEE, read: null, defaults: DEFAULTS })
    expect(kit.roles.background).toBe('#f3e7d3')
    expect(kit.roles.primary).toBe('#5a3a22')
    expect(contrast(kit.roles.ink, kit.roles.background)).toBeGreaterThanOrEqual(7)
  })

  it('the read picks roles only from real swatches and sets mood, fonts and corners', () => {
    const kit = buildBrandKit({ logo: RED_GOLD, read: READ, defaults: DEFAULTS })
    expect(kit.roles.primary).toBe('#e0b44c')
    expect(kit.roles.accent).toBe('#c81e28')
    expect(kit.mood).toBe('rustic')
    expect(kit.fontPair).toBe('hand lettered')
    expect(kit.roundness).toBe('round')
    expect(kit.sources.roles).toBe('ai')
  })

  it('the owner wins every field', () => {
    const kit = buildBrandKit({ logo: RED_GOLD, read: READ, defaults: DEFAULTS, overrides: { primary: '#2f855a', mood: 'elegant', fontPair: 'retro slab', mode: 'dark' } })
    expect(kit.roles.primary).toBe('#2f855a')
    expect(kit.mood).toBe('elegant')
    expect(kit.fontPair).toBe('retro slab')
    expect(kit.mode).toBe('dark')
    expect(contrast(kit.roles.ink, kit.roles.background)).toBeGreaterThanOrEqual(7)
    // A colour the owner typed is not from the logo: logo colours are not paired with it.
    expect(kit.roles.secondary).toBeNull()
  })

  it('dark mode needs a dark backdrop AND the read, never one alone', () => {
    expect(buildBrandKit({ logo: RED_GOLD, read: { ...READ, mode: 'dark' }, defaults: DEFAULTS }).mode).toBe('light')
    expect(buildBrandKit({ logo: { ...RED_GOLD, backdrop: 'dark' }, read: null, defaults: DEFAULTS }).mode).toBe('light')
    expect(buildBrandKit({ logo: { ...RED_GOLD, backdrop: 'dark' }, read: { ...READ, mode: 'dark' }, defaults: DEFAULTS }).mode).toBe('dark')
  })

  it('every kit passes its own stored schema', () => {
    const kit = buildBrandKit({ logo: RED_GOLD, read: READ, defaults: DEFAULTS })
    expect(readBrandKit(kit)).toEqual(kit)
    expect(readBrandKit({ ...kit, roles: { ...kit.roles, primary: 'red' } })).toBeNull()
  })
})

describe('parseLogoRead', () => {
  it('keeps catalog ids and real swatch numbers only', () => {
    const read = parseLogoRead('Sure! {"mood":"rustic","alt_moods":["cozy","neon","rustic"],"type_style":"hand","shape":"rounded","mode":"light","primary":1,"secondary":"0","accent":9}', 3)
    expect(read).toEqual({ mood: 'rustic', altMoods: ['cozy'], typeStyle: 'hand', shape: 'rounded', mode: 'light', primary: 1, secondary: 0, accent: null })
  })

  it('drops invented hex codes and off-catalog values', () => {
    const read = parseLogoRead('{"mood":"vaporwave","primary":"#ff0000","type_style":"comic","shape":"round"}', 3)
    expect(read).toBeNull()
  })

  it('never throws on junk', () => {
    expect(parseLogoRead('', 3)).toBeNull()
    expect(parseLogoRead('{not json', 3)).toBeNull()
    expect(parseLogoRead('[1,2]', 3)).toBeNull()
  })

  it('the prompt numbers the swatches and never asks for hex', () => {
    const prompt = buildLogoReadPrompt({ storeName: 'Juan', storeTypeLabel: 'Restaurant', logo: RED_GOLD, hasVibePhoto: true })
    expect(prompt.text).toContain('0: #c81e28')
    expect(prompt.text).toContain('Never write a hex code')
    expect(prompt.text).toContain('Image 2')
  })
})

describe('brand kit record', () => {
  const record = newRecord('https://ik.imagekit.io/x/logo.png', null, RED_GOLD)

  it('belongs to one logo', () => {
    expect(usableRecord(record, 'https://ik.imagekit.io/x/logo.png', null)).toEqual(record)
    expect(usableRecord(record, 'https://ik.imagekit.io/x/other.png', null)).toBeNull()
    expect(usableRecord({ ...record, logo: 'x' }, 'https://ik.imagekit.io/x/logo.png', null)).toBeNull()
  })

  it('a new photo keeps the pixels but drops the read', () => {
    const done = { ...record, read: READ, readState: 'done' as const }
    const result = usableRecord(done, 'https://ik.imagekit.io/x/logo.png', 'https://ik.imagekit.io/x/vibe.jpg')
    expect(result?.read).toBeNull()
    expect(result?.logo).toEqual(RED_GOLD)
  })

  it('a pending read expires', () => {
    const now = Date.parse('2026-11-16T10:00:00Z')
    expect(isReadRunning({ ...record, readState: 'pending', readStartedAt: '2026-11-16T09:59:30Z' }, now)).toBe(true)
    expect(isReadRunning({ ...record, readState: 'pending', readStartedAt: '2026-11-16T09:58:00Z' }, now)).toBe(false)
  })
})
