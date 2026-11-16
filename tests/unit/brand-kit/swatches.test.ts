/**
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals'
import { deltaEHex, hexToOklch, oklchToHex, contrast, readableOn } from '@/lib/brand-kit/color'
import { extractSwatches } from '@/lib/brand-kit/swatches'

jest.mock('server-only', () => ({}))

type Rgba = [number, number, number, number]

/** A width×height image: `paint(x, y)` gives each pixel. */
function image(width: number, height: number, paint: (x: number, y: number) => Rgba): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) out.set(paint(x, y), (y * width + x) * 4)
  }
  return out
}

const CLEAR: Rgba = [0, 0, 0, 0]
const WHITE: Rgba = [255, 255, 255, 255]
const RED: Rgba = [200, 30, 40, 255]
const GOLD: Rgba = [224, 180, 76, 255]
const BLACK: Rgba = [20, 20, 20, 255]
const GREEN: Rgba = [30, 120, 60, 255]

const inCircle = (x: number, y: number, r: number, c = 32) => (x - c) ** 2 + (y - c) ** 2 <= r * r

describe('colour maths', () => {
  it('round-trips hex through OKLCH', () => {
    for (const hex of ['#c0392b', '#2f855a', '#7c4dbd', '#f5d742', '#111111', '#ffffff']) {
      expect(deltaEHex(oklchToHex(hexToOklch(hex)), hex)).toBeLessThan(0.005)
    }
  })

  it('readableOn keeps the hue and reaches the ratio', () => {
    const fixed = readableOn('#f5d742', '#ffffff', 4.5)
    expect(contrast(fixed, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(Math.abs(hexToOklch(fixed).h - hexToOklch('#f5d742').h)).toBeLessThan(20)
  })
})

describe('extractSwatches', () => {
  it('a red-and-gold logo keeps both colours (the old picker lost the gold)', () => {
    const px = image(64, 64, (x, y) => (inCircle(x, y, 26) ? (y < 32 ? RED : GOLD) : CLEAR))
    const result = extractSwatches(px, 4, 64, 64)
    expect(result.backdrop).toBe('transparent')
    expect(result.isMonochrome).toBe(false)
    const hexes = result.swatches.map((swatch) => swatch.hex)
    expect(hexes.some((hex) => deltaEHex(hex, '#c81e28') < 0.03)).toBe(true)
    expect(hexes.some((hex) => deltaEHex(hex, '#e0b44c') < 0.03)).toBe(true)
  })

  it('drops a paper-white backdrop', () => {
    const px = image(64, 64, (x, y) => (inCircle(x, y, 20) ? GREEN : WHITE))
    const result = extractSwatches(px, 4, 64, 64)
    expect(result.backdrop).toBe('light')
    expect(result.swatches.every((swatch) => swatch.l < 0.93)).toBe(true)
    expect(result.swatches[0].share).toBeGreaterThan(0.95)
  })

  it('keeps a coloured backdrop as a brand swatch (a red square with white letters is a red brand)', () => {
    const px = image(64, 64, (x, y) => (x > 20 && x < 44 && y > 26 && y < 38 ? WHITE : RED))
    const result = extractSwatches(px, 4, 64, 64)
    expect(result.backdrop).toBe('colored')
    const backdrop = result.swatches.find((swatch) => swatch.isBackground)
    expect(backdrop && deltaEHex(backdrop.hex, '#c81e28') < 0.03).toBe(true)
  })

  it('a black-and-white logo is monochrome', () => {
    const px = image(64, 64, (x, y) => (inCircle(x, y, 24) ? BLACK : CLEAR))
    const result = extractSwatches(px, 4, 64, 64)
    expect(result.isMonochrome).toBe(true)
    expect(result.swatches[0].l).toBeLessThan(0.3)
  })

  it('ignores an antialiasing fringe', () => {
    const px = image(64, 64, (x, y) => (inCircle(x, y, 24) ? BLACK : x === 0 && y < 10 ? [255, 0, 0, 255] : CLEAR))
    const result = extractSwatches(px, 4, 64, 64)
    expect(result.isMonochrome).toBe(true)
  })

  it('never throws on empty or short input', () => {
    expect(extractSwatches(new Uint8Array(0), 4, 0, 0).swatches).toEqual([])
    expect(extractSwatches(new Uint8Array(8), 4, 4, 4).swatches).toEqual([])
    expect(extractSwatches(image(8, 8, () => CLEAR), 4, 8, 8).swatches).toEqual([])
  })
})

describe('anti-aliased edges', () => {
  it('a soft edge between a red mark and white paper is not a brand colour', () => {
    // Red disc, a 2px ring of red-white blends around it, a small gold dot, on white.
    const blend = (t: number): Rgba => [Math.round(200 + 55 * t), Math.round(30 + 225 * t), Math.round(40 + 215 * t), 255]
    const pixels = image(64, 64, (x, y) => {
      const d = Math.hypot(x - 32, y - 32)
      if (x > 54 && y > 54) return GOLD
      if (d <= 18) return RED
      if (d <= 19) return blend(0.35)
      if (d <= 20) return blend(0.65)
      return WHITE
    })
    const { swatches } = extractSwatches(pixels, 4, 64, 64)
    const hexes = swatches.map((swatch) => swatch.hex)
    expect(swatches[0] && deltaEHex(swatches[0].hex, '#c81e28')).toBeLessThan(0.03)
    expect(hexes.some((hex) => deltaEHex(hex, '#e0b44c') < 0.03)).toBe(true)
    // No pink between red and white survives.
    expect(swatches.filter((swatch) => swatch.h < 40 || swatch.h > 340).length).toBe(1)
  })
})
