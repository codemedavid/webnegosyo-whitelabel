/**
 * Colour maths for the brand kit: sRGB hex ⇄ OKLab / OKLCH.
 *
 * OKLab is perceptual: equal distances look equally different, so it is what
 * merges "the same red" across a logo's antialiased edge, and OKLCH lightness
 * is what moves a colour lighter or darker without shifting its hue (HSL
 * lightness turns a yellow brown and a blue purple). Pure and browser-safe:
 * the wizard re-themes with these on every tap.
 */

export interface Rgb { r: number; g: number; b: number }
export interface Oklab { l: number; a: number; b: number }
export interface Oklch { l: number; c: number; h: number }

const HEX6 = /^#[0-9a-f]{6}$/i

export function isHex6(value: unknown): value is string {
  return typeof value === 'string' && HEX6.test(value)
}

export function hexToRgb(hex: string): Rgb {
  const value = parseInt(hex.slice(1, 7), 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

function byte(value: number): string {
  return Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0')
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

function toLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function fromLinear(value: number): number {
  const c = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
  return c * 255
}

export function rgbToOklab({ r, g, b }: Rgb): Oklab {
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
}

/** Linear sRGB of an OKLab colour; may fall outside 0..1 (out of gamut). */
function oklabToLinear({ l, a, b }: Oklab): [number, number, number] {
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
}

export function oklabToRgb(lab: Oklab): Rgb {
  const [r, g, b] = oklabToLinear(lab)
  return { r: fromLinear(r), g: fromLinear(g), b: fromLinear(b) }
}

export function toOklch(lab: Oklab): Oklch {
  const c = Math.hypot(lab.a, lab.b)
  const h = (Math.atan2(lab.b, lab.a) * 180) / Math.PI
  return { l: lab.l, c, h: h < 0 ? h + 360 : h }
}

export function fromOklch({ l, c, h }: Oklch): Oklab {
  const radians = (h * Math.PI) / 180
  return { l, a: c * Math.cos(radians), b: c * Math.sin(radians) }
}

export function hexToOklch(hex: string): Oklch {
  return toOklch(rgbToOklab(hexToRgb(hex)))
}

const GAMUT_EPSILON = 0.0005

function inGamut(lab: Oklab): boolean {
  return oklabToLinear(lab).every((value) => value >= -GAMUT_EPSILON && value <= 1 + GAMUT_EPSILON)
}

/**
 * The OKLCH colour as hex, keeping its lightness and hue and giving up chroma
 * until it fits sRGB (a vivid yellow at 30% lightness does not exist; the
 * nearest real colour is a less vivid one, not a different hue).
 */
export function oklchToHex(color: Oklch): string {
  const l = Math.max(0, Math.min(1, color.l))
  let low = 0
  let high = Math.max(0, color.c)
  if (inGamut(fromOklch({ l, c: high, h: color.h }))) return rgbToHex(oklabToRgb(fromOklch({ l, c: high, h: color.h })))
  for (let step = 0; step < 18; step++) {
    const mid = (low + high) / 2
    if (inGamut(fromOklch({ l, c: mid, h: color.h }))) low = mid
    else high = mid
  }
  return rgbToHex(oklabToRgb(fromOklch({ l, c: low, h: color.h })))
}

/** Perceptual distance (ΔE OK); about 0.02 is "just noticeable", 0.1 clearly another colour. */
export function deltaE(a: Oklab, b: Oklab): number {
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b)
}

export function deltaEHex(a: string, b: string): number {
  return deltaE(rgbToOklab(hexToRgb(a)), rgbToOklab(hexToRgb(b)))
}

/** The same hue at another OKLCH lightness (and optionally capped chroma). */
export function withLightness(hex: string, lightness: number, maxChroma?: number): string {
  const color = hexToOklch(hex)
  return oklchToHex({ l: lightness, c: maxChroma === undefined ? color.c : Math.min(color.c, maxChroma), h: color.h })
}

/** Below this OKLCH chroma a colour reads as black, white or grey. */
export const NEUTRAL_CHROMA = 0.035

export function isNeutralHex(hex: string): boolean {
  return hexToOklch(hex).c < NEUTRAL_CHROMA
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex)
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

/** WCAG 2 contrast ratio of two `#rrggbb` colours (1–21). */
export function contrast(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

/**
 * `color` moved along its own OKLCH lightness (darker on a light background,
 * lighter on a dark one) only as far as needed to reach `minRatio` against
 * `background`. Hue is kept, so a readable brand red is still red. Falls back
 * to near-black / near-white of the same hue, which always passes AA.
 */
export function readableOn(color: string, background: string, minRatio: number): string {
  if (contrast(color, background) >= minRatio) return color
  const start = hexToOklch(color)
  const isLightBackground = contrast('#000000', background) >= contrast('#ffffff', background)
  for (let step = 1; step <= 40; step++) {
    const l = isLightBackground ? start.l - (start.l * step) / 40 : start.l + ((1 - start.l) * step) / 40
    const candidate = oklchToHex({ l, c: start.c, h: start.h })
    if (contrast(candidate, background) >= minRatio) return candidate
  }
  return isLightBackground ? '#000000' : '#ffffff'
}

/** White or near-black, whichever reads better on `background`; white wins ties at AA (it matches the build's button labels). */
export function inkOn(background: string, darkInk = '#111111'): string {
  if (contrast('#ffffff', background) >= 4.5) return '#ffffff'
  return contrast(darkInk, background) >= contrast('#ffffff', background) ? darkInk : '#ffffff'
}

/** `rgba(r,g,b,alpha)` of a hex. */
export function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex)
  return `rgba(${r},${g},${b},${Math.round(alpha * 1000) / 1000})`
}
