/** @jest-environment node */
/**
 * LIVE brand kit: real logo files through sharp (swatches) and the real vision
 * model (OpenRouter), then the kit, the theme and every launch hero, checked
 * the way the build would save them. Touches no database.
 *
 *   BRAND_KIT_LIVE=1 npx jest tests/live/brand-kit-live.test.ts
 *   BRAND_KIT_LIVE_LOGOS=/abs/a.png,/abs/b.png  (optional; default: our own logos in public/)
 */
import fs from 'fs'
import path from 'path'

const isLive = process.env.BRAND_KIT_LIVE === '1'
if (isLive) {
  for (const line of fs.readFileSync(path.join(process.cwd(), '.env.local'), 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match) process.env[match[1]] = match[2].replace(/^"|"$/g, '')
  }
}
jest.mock('server-only', () => ({}))

const DEFAULT_LOGOS = ['public/landing/smartmenu-logo.png', 'public/webnegosyo-logo.png', 'public/smartmenu-mark.png']
const logos = (process.env.BRAND_KIT_LIVE_LOGOS?.split(',') ?? DEFAULT_LOGOS).map((file) => path.resolve(file))

const maybe = isLive ? describe : describe.skip

maybe('brand kit (live)', () => {
  jest.setTimeout(60_000)

  it.each(logos)('%s', async (file) => {
    const { logoSwatchesFromImage, readLogoWithAi } = await import('@/lib/brand-kit/extract-server')
    const { buildBrandKit } = await import('@/lib/brand-kit/kit')
    const { themeFromKit } = await import('@/lib/brand-theme/theme')
    const { listTenantContrastIssues } = await import('@/lib/branding-studio/tenant-contrast')
    const { brandingPatchSchema } = await import('@/lib/branding-service')
    const { kitDefaults } = await import('@/lib/onboarding/brand-kit')
    const { availableKitHeroes, buildKitHero, pickKitHero } = await import('@/lib/onboarding/launch-kit-heroes')
    const { heroDesignV5Schema } = await import('@/lib/hero-builder/schema')
    const { fallbackLaunchCopy } = await import('@/lib/onboarding/launch-copy')

    const buffer = fs.readFileSync(file)
    const logo = await logoSwatchesFromImage(buffer)
    expect(logo).not.toBeNull()
    const started = Date.now()
    const read = await readLogoWithAi({
      storeName: 'Test Store', storeTypeLabel: 'Restaurant', logo: logo!,
      logoImage: `data:image/png;base64,${buffer.toString('base64')}`, vibeImage: null,
    })
    const ms = Date.now() - started
    const kit = buildBrandKit({ logo, read, defaults: kitDefaults('restaurant') })
    const patch = themeFromKit(kit)
    console.log(JSON.stringify({ file: path.basename(file), ms, swatches: logo!.swatches.map((s) => s.hex), backdrop: logo!.backdrop, read, roles: kit.roles, mood: kit.mood, fontPair: kit.fontPair, mode: kit.mode, sources: kit.sources, isMonochrome: kit.isMonochrome }, null, 1))

    expect(brandingPatchSchema.safeParse(patch).success).toBe(true)
    expect(listTenantContrastIssues(patch as Record<string, unknown>, {})).toEqual([])

    const input = {
      storeName: 'Test Store', storeType: 'restaurant' as const, tagline: '', orderTypes: ['pickup' as const],
      hours: { open: '09:00', close: '21:00', closedDays: [] },
      paymentNames: ['Cash'], favorites: [{ name: 'Tapsilog', price: 180 }], menuCategories: ['Silog'], buttonColor: patch.button_primary_color as string,
      kit, logoUrl: 'https://ik.imagekit.io/demo/logo.png',
    }
    const copy = fallbackLaunchCopy({ storeName: 'Test Store', storeType: 'restaurant', tagline: '' })
    const heroes = availableKitHeroes(input)
    for (const hero of heroes) expect(heroDesignV5Schema.safeParse(buildKitHero(hero, input, copy)).success).toBe(true)
    console.log('picked hero:', pickKitHero(kit, heroes))
  })
})
