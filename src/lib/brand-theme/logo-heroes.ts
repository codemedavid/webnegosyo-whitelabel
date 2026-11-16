/**
 * Two launch heroes built around the store's LOGO, for stores without dish
 * photos (owner D4, 2026-11-16):
 *
 * - "Logo stage": the logo big on a plate in the middle of a deep brand
 *   band, the line under it, order buttons, and the real hours / ways to
 *   order underneath.
 * - "Brand split": words and buttons on the light brand page beside a brand
 *   panel holding the logo and the owner's best sellers with real prices.
 *
 * Built only from the Hero Builder kit (`section-presets.ts`), so they are
 * ordinary v5 designs the owner can open and edit in Hero Builder. The logo
 * sits on a light plate: most logos are drawn for white paper and a dark
 * logo would vanish on the band. Headings use the theme heading font, which
 * follows the store's font pairing (`--brand-heading-font`).
 *
 * Pure.
 */

import {
  DISPLAY,
  DISPLAY_MOBILE,
  LEAD,
  LEAD_MOBILE,
  MENU_ANCHOR,
  animate,
  box,
  button,
  buttons,
  design,
  heading,
  highlightList,
  image,
  section,
  text,
} from '@/lib/hero-builder/section-presets'
import type { TemplateCopy } from '@/lib/hero-builder/template-copy'
import type { HeroDesignV5, NodeStyle } from '@/lib/hero-builder/types'
import { rgba } from '@/lib/brand-kit/color'
import type { HeroPalette } from './hero-colors'

export interface LogoHeroInput {
  copy: TemplateCopy
  logoUrl: string
  storeName: string
  palette: HeroPalette
  /** Corner radius of buttons and the panel, px. */
  radius: number
}

const KICKER: NodeStyle = { fontSize: 13, fontWeight: 700, letterSpacing: 3, textTransform: 'uppercase' }

function logoPlate(input: LogoHeroInput, size: number, mobileSize: number) {
  return image(input.logoUrl, `${input.storeName} logo`, {
    maxWidth: size,
    width: size,
    aspectRatio: '1/1',
    objectFit: 'contain',
    radius: Math.max(16, Math.round(size / 5)),
    padding: box(Math.round(size / 9)),
    background: { type: 'color', color: '#ffffff' },
    shadow: 'lg',
    align: 'center',
  }, { maxWidth: mobileSize, width: mobileSize })
}

export function buildLogoStage(input: LogoHeroInput): HeroDesignV5 {
  const { copy, palette } = input
  const stage = section({
    label: 'Hero — logo stage',
    widths: [100],
    style: { padding: box(80, 24, 72, 24), contentWidth: 860, color: palette.bandInk, background: { type: 'color', color: palette.band } },
    mobile: { padding: box(48, 18, 44, 18) },
    columns: [
      {
        style: { gap: 18, textAlign: 'center', align: 'center' },
        widgets: [
          animate(logoPlate(input, 168, 128), 'zoom', 0, 800),
          ...(copy.kicker ? [animate(text(copy.kicker, { ...KICKER, color: palette.bandAccent, textAlign: 'center' }), 'fade', 120)] : []),
          animate(
            heading(copy.headline, 'h1', { ...DISPLAY, fontFamily: 'heading', fontSize: 54, color: palette.bandInk, textAlign: 'center', maxWidth: 760 }, DISPLAY_MOBILE),
            'slide-up',
            180,
          ),
          animate(text(copy.body, { ...LEAD, color: rgba(palette.bandInk, 0.84), textAlign: 'center', maxWidth: 600 }, LEAD_MOBILE), 'fade', 260),
          animate(
            buttons([button(copy.primaryCta, MENU_ANCHOR, 'solid', 'ShoppingBag'), button(copy.secondaryCta, MENU_ANCHOR, 'outline')], {
              textAlign: 'center',
              accentColor: palette.bandAccent,
              accentTextColor: palette.band,
              radius: input.radius,
              margin: box(6, 0, 0, 0),
            }),
            'slide-up',
            320,
          ),
          ...highlightList(copy.highlights, 'inline', { fontSize: 14, gap: 18, color: rgba(palette.bandInk, 0.86), accentColor: palette.bandAccent, textAlign: 'center', margin: box(10, 0, 0, 0) }, { fontSize: 13, gap: 10 }),
        ],
      },
    ],
  })
  return design([stage])
}

export function buildBrandSplit(input: LogoHeroInput & { favorites: TemplateCopy['highlights'] }): HeroDesignV5 {
  const { copy, palette } = input
  const split = section({
    label: 'Hero — brand split',
    widths: [56, 44],
    style: { padding: box(72, 24), gap: 48, contentWidth: 1100, color: palette.lightInk, background: { type: 'color', color: palette.light } },
    mobile: { padding: box(40, 16, 44, 16), gap: 28 },
    columns: [
      {
        style: { gap: 18, verticalAlign: 'center' },
        mobile: { textAlign: 'center', gap: 14 },
        widgets: [
          ...(copy.kicker ? [animate(text(copy.kicker, { ...KICKER, color: palette.lightAccent }), 'fade')] : []),
          animate(heading(copy.headline, 'h1', { ...DISPLAY, fontFamily: 'heading', fontSize: 56, color: palette.lightInk }, DISPLAY_MOBILE), 'slide-up', 80),
          animate(text(copy.body, { ...LEAD, color: rgba(palette.lightInk, 0.78), maxWidth: 520 }, LEAD_MOBILE), 'fade', 160),
          animate(
            buttons([button(copy.primaryCta, MENU_ANCHOR, 'solid', 'ShoppingBag'), button(copy.secondaryCta, MENU_ANCHOR, 'outline')], {
              accentColor: palette.band,
              accentTextColor: palette.bandInk,
              radius: input.radius,
              margin: box(6, 0, 0, 0),
            }),
            'slide-up',
            220,
          ),
          ...highlightList(copy.highlights, 'vertical', { fontSize: 15, gap: 10, color: palette.lightInk, accentColor: palette.lightAccent, margin: box(6, 0, 0, 0) }, { textAlign: 'left' }),
        ],
      },
      {
        style: {
          gap: 22,
          align: 'center',
          verticalAlign: 'center',
          textAlign: 'center',
          padding: box(40, 28),
          radius: Math.max(input.radius * 2, 20),
          color: palette.bandInk,
          background: { type: 'color', color: palette.band },
        },
        mobile: { padding: box(28, 20) },
        widgets: [
          animate(logoPlate(input, 150, 112), 'zoom', 120, 800),
          ...(input.favorites.length > 0
            ? [
                text('Best sellers', { ...KICKER, fontSize: 12, color: palette.bandAccent, textAlign: 'center' }),
                ...highlightList(input.favorites, 'vertical', { fontSize: 16, gap: 10, color: palette.bandInk, accentColor: palette.bandAccent, textAlign: 'left' }),
              ]
            : []),
        ],
      },
    ],
  })
  return design([split])
}
