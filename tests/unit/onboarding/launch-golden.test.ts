/**
 * Golden outputs of the launch design as it was before the brand kit
 * (2026-11-16). A store set up WITHOUT a brand kit (no logo, or a kit that
 * could not be read) must launch exactly as it did; any diff in this snapshot
 * is a change to every such store and needs the owner's say-so.
 *
 * The kit path is pinned separately (tests/unit/brand-theme/).
 */

import { describe, it, expect } from '@jest/globals'
import { buildLaunchBranding, buildLaunchDesign, STORE_LOOK_IDS, STORE_TYPES, type StoreType } from '@/lib/onboarding/store-type'
import { LAUNCH_HEROES, buildLaunchHero, launchHeroHeader, type LaunchHeroInput } from '@/lib/onboarding/launch-heroes'
import type { LaunchCopy } from '@/lib/onboarding/launch-copy'

const STORE_TYPE_IDS = Object.keys(STORE_TYPES) as StoreType[]
const BRAND_COLORS = [null, '#c0392b', '#1c1c1c', '#f5d742', '#2f855a'] as const

const HERO_INPUT: LaunchHeroInput = {
  storeName: "Juan's Kitchen",
  storeType: 'restaurant',
  orderTypes: ['pickup', 'delivery'],
  paymentNames: ['GCash', 'Cash'],
  hours: { open: '09:00', close: '21:30', closedDays: [1] },
  favorites: [{ name: 'Tapsilog', price: 180 }, { name: 'Longsilog', price: 160 }],
  menuCategories: ['Silog'],
  buttonColor: '#a8321f',
}

const COPY: LaunchCopy = {
  kicker: 'Silog all day',
  headline: 'Breakfast plates worth waking up for',
  body: 'Tapsilog, longsilog and more, cooked when you order.',
  highlights: ['Tapsilog and longsilog', 'Garlic rice on every plate', 'Sawsawan on the side'],
  primaryCta: 'Order now',
}

describe('launch design without a brand kit (golden)', () => {
  it('buildLaunchBranding is unchanged for every store type, look and brand color', () => {
    const outputs: Record<string, unknown> = {}
    for (const storeType of STORE_TYPE_IDS) {
      for (const brandColor of BRAND_COLORS) {
        for (const look of [null, ...STORE_LOOK_IDS]) {
          outputs[`${storeType}|${brandColor ?? 'none'}|${look ?? 'type'}`] = buildLaunchBranding({
            storeType, storeName: 'Juan’s Kitchen', brandColor, hasItemPhotos: false, tagline: null, look,
          })
        }
      }
      outputs[`${storeType}|photos`] = buildLaunchBranding({ storeType, storeName: 'Juan’s Kitchen', brandColor: '#c0392b', hasItemPhotos: true })
    }
    expect(outputs).toMatchSnapshot()
  })

  it('buildLaunchDesign is unchanged', () => {
    const outputs = Object.fromEntries(STORE_TYPE_IDS.flatMap((storeType) =>
      STORE_LOOK_IDS.map((look) => [`${storeType}|${look}`, buildLaunchDesign(storeType, { look })]),
    ))
    expect(outputs).toMatchSnapshot()
  })

  it('every launch hero and its header are unchanged', () => {
    const outputs = Object.fromEntries(LAUNCH_HEROES.map((hero) => [hero, {
      design: buildLaunchHero(hero, { ...HERO_INPUT, storeType: hero === 'cafe-minimal' || hero === 'bakery' ? 'bakery' : 'restaurant' }, COPY),
      header: launchHeroHeader(hero),
    }]))
    expect(outputs).toMatchSnapshot()
  })
})
