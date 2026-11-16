/**
 * Every colour a logo is made of, not just the loudest one.
 *
 * `pickBrandColor` (onboarding/logo-color.ts) answers "which ONE colour?",
 * so a red-and-gold logo lost its gold. This reads up to six swatches: pixels
 * are bucketed, the buckets merged when they look the same in OKLab (an
 * antialiased red edge is still the red), and each swatch reports how much
 * of the logo it covers. The logo's own backdrop is found from its border:
 * a transparent PNG, a white square (paper, not brand), or a coloured disc
 * or square, which IS brand (a red circle with white letters is a red brand).
 *
 * Pure over raw pixels; the sharp decode lives in `extract-server.ts`.
 */

import { NEUTRAL_CHROMA, deltaE, hexToOklch, rgbToHex, rgbToOklab, toOklch, type Oklab } from './color'

export interface Swatch {
  hex: string
  /** Share of the logo's visible pixels, 0..1. */
  share: number
  /** OKLCH lightness 0..1, chroma, hue in degrees. */
  l: number
  c: number
  h: number
  /** The logo's own backdrop (a coloured disc / square). */
  isBackground?: boolean
}

export type LogoBackdrop = 'transparent' | 'light' | 'dark' | 'colored' | 'none'

export interface LogoSwatches {
  /** Largest first, at most MAX_SWATCHES. */
  swatches: Swatch[]
  backdrop: LogoBackdrop
  /** The solid backdrop colour when there is one. */
  backdropHex: string | null
  /** No swatch with real colour: a black-and-white (or grey) logo. */
  isMonochrome: boolean
}

export const MAX_SWATCHES = 6
const MIN_ALPHA = 128
/** Bits kept per channel when bucketing (5 → 32 levels). */
const BUCKET_SHIFT = 3
/** Buckets closer than this (ΔE OK) are one colour. */
const MERGE_DISTANCE = 0.075
/** A pixel this close to the backdrop is the backdrop. */
const BACKDROP_DISTANCE = 0.06
/** A swatch must cover at least this much of the logo, or it is an edge fringe. */
const MIN_SHARE = 0.012
/** A colourful swatch counts toward "not monochrome" from this share. */
const MIN_COLOR_SHARE = 0.01
/** Border pixels: this share transparent = a transparent logo. */
const TRANSPARENT_BORDER = 0.5
/** Border pixels: this share one colour = a solid backdrop. */
const SOLID_BORDER = 0.6
/** Paper white: a backdrop this light and grey is not part of the brand. */
const PAPER_LIGHTNESS = 0.93

interface Cluster {
  count: number
  r: number
  g: number
  b: number
  lab: Oklab
}

function borderIndexes(width: number, height: number): number[] {
  const indexes: number[] = []
  for (let x = 0; x < width; x++) indexes.push(x, (height - 1) * width + x)
  for (let y = 1; y < height - 1; y++) indexes.push(y * width, y * width + width - 1)
  return indexes
}

function addTo(cluster: Cluster, count: number, r: number, g: number, b: number): Cluster {
  const total = cluster.count + count
  const next = { count: total, r: cluster.r + r, g: cluster.g + g, b: cluster.b + b }
  return { ...next, lab: rgbToOklab({ r: next.r / total, g: next.g / total, b: next.b / total }) }
}

function clusterOf(count: number, r: number, g: number, b: number): Cluster {
  return { count, r, g, b, lab: rgbToOklab({ r: r / count, g: g / count, b: b / count }) }
}

function averageHex(cluster: Cluster): string {
  return rgbToHex({ r: cluster.r / cluster.count, g: cluster.g / cluster.count, b: cluster.b / cluster.count })
}

/** Greedy merge, biggest first: each bucket joins the nearest cluster within reach, else starts one. */
function mergeBuckets(buckets: Iterable<Cluster>): Cluster[] {
  const sorted = [...buckets].sort((a, b) => b.count - a.count)
  const clusters: Cluster[] = []
  for (const bucket of sorted) {
    let nearest = -1
    let nearestDistance = MERGE_DISTANCE
    clusters.forEach((cluster, index) => {
      const distance = deltaE(cluster.lab, bucket.lab)
      if (distance < nearestDistance) {
        nearest = index
        nearestDistance = distance
      }
    })
    if (nearest >= 0) clusters[nearest] = addTo(clusters[nearest], bucket.count, bucket.r, bucket.g, bucket.b)
    else clusters.push(bucket)
  }
  return clusters
}

function bucketPixels(pixels: Uint8Array, channels: number, indexes: Iterable<number>, skip: (lab: Oklab) => boolean): { buckets: Cluster[]; counted: number } {
  const map = new Map<number, Cluster>()
  let counted = 0
  for (const index of indexes) {
    const offset = index * channels
    if (channels >= 4 && pixels[offset + 3] < MIN_ALPHA) continue
    const r = pixels[offset]
    const g = pixels[offset + 1]
    const b = pixels[offset + 2]
    if (skip(rgbToOklab({ r, g, b }))) continue
    counted++
    const key = ((r >> BUCKET_SHIFT) << 10) | ((g >> BUCKET_SHIFT) << 5) | (b >> BUCKET_SHIFT)
    const bucket = map.get(key)
    map.set(key, bucket ? { ...bucket, count: bucket.count + 1, r: bucket.r + r, g: bucket.g + g, b: bucket.b + b } : { count: 1, r, g, b, lab: { l: 0, a: 0, b: 0 } })
  }
  const buckets = [...map.values()].map((bucket) => clusterOf(bucket.count, bucket.r, bucket.g, bucket.b))
  return { buckets, counted }
}

function* range(count: number): Iterable<number> {
  for (let index = 0; index < count; index++) yield index
}

interface Backdrop { kind: LogoBackdrop; cluster: Cluster | null }

function findBackdrop(pixels: Uint8Array, channels: number, width: number, height: number): Backdrop {
  if (width < 3 || height < 3) return { kind: 'none', cluster: null }
  const border = borderIndexes(width, height)
  const transparent = channels >= 4 ? border.filter((index) => pixels[index * channels + 3] < MIN_ALPHA).length : 0
  if (transparent / border.length >= TRANSPARENT_BORDER) return { kind: 'transparent', cluster: null }
  const { buckets, counted } = bucketPixels(pixels, channels, border, () => false)
  const top = mergeBuckets(buckets)[0]
  if (!top || counted === 0 || top.count / counted < SOLID_BORDER) return { kind: 'none', cluster: null }
  const color = toOklch(top.lab)
  if (color.c >= NEUTRAL_CHROMA) return { kind: 'colored', cluster: top }
  return { kind: color.l >= 0.6 ? 'light' : 'dark', cluster: top }
}

/** How close (OKLab) a colour must sit to the line between two others to count as their blend. */
const BLEND_DISTANCE = 0.03
const WHITE_LAB: Oklab = { l: 1, a: 0, b: 0 }
/** A blend is an edge only while it is much smaller than the colour it fades from. */
const BLEND_MAX_RATIO = 0.35
const BLEND_MAX_SHARE = 0.15

function distanceToSegment(point: Oklab, from: Oklab, to: Oklab): { distance: number; t: number } {
  const d = { l: to.l - from.l, a: to.a - from.a, b: to.b - from.b }
  const length = d.l * d.l + d.a * d.a + d.b * d.b
  if (length === 0) return { distance: deltaE(point, from), t: 0 }
  const t = Math.max(0, Math.min(1, ((point.l - from.l) * d.l + (point.a - from.a) * d.a + (point.b - from.b) * d.b) / length))
  return { distance: deltaE(point, { l: from.l + d.l * t, a: from.a + d.a * t, b: from.b + d.b * t }), t }
}

/**
 * Drop the anti-aliased edges: the pinks between a red mark and white paper,
 * the greys between two inks. A small cluster that sits on the line between
 * a much bigger colour and another colour (or the backdrop) is a blend of
 * them, not a brand colour.
 */
function withoutBlends(clusters: Cluster[], total: number, backdrop: Oklab | null): Cluster[] {
  const sorted = [...clusters].sort((a, b) => b.count - a.count)
  const ends = (index: number) => [...sorted.slice(0, index).map((cluster) => cluster.lab), ...(backdrop ? [backdrop] : [])]
  return sorted.filter((cluster, index) => {
    if (cluster.count / total >= BLEND_MAX_SHARE) return true
    return !sorted.slice(0, index).some((source) => {
      if (cluster.count > source.count * BLEND_MAX_RATIO) return false
      return ends(index).some((end) => {
        if (end === source.lab) return false
        const { distance, t } = distanceToSegment(cluster.lab, source.lab, end)
        return t > 0.08 && t < 0.92 && distance < BLEND_DISTANCE
      })
    })
  })
}

function toSwatch(cluster: Cluster, total: number, isBackground = false): Swatch {
  const hex = averageHex(cluster)
  const { l, c, h } = hexToOklch(hex)
  return { hex, share: cluster.count / total, l, c, h, ...(isBackground ? { isBackground: true } : {}) }
}

/**
 * The swatches of raw pixels (`channels` = 3 RGB or 4 RGBA, row-major,
 * `width` × `height`). A paper-white backdrop is dropped; any other solid
 * backdrop is kept as a swatch flagged `isBackground`.
 */
export function extractSwatches(pixels: Uint8Array, channels: number, width: number, height: number): LogoSwatches {
  const empty: LogoSwatches = { swatches: [], backdrop: 'none', backdropHex: null, isMonochrome: true }
  if (channels < 3 || width <= 0 || height <= 0 || pixels.length < width * height * channels) return empty

  const backdrop = findBackdrop(pixels, channels, width, height)
  const backdropLab = backdrop.cluster?.lab ?? null
  const isNearBackdrop = (lab: Oklab) => backdropLab !== null && deltaE(lab, backdropLab) < BACKDROP_DISTANCE
  const { buckets, counted } = bucketPixels(pixels, channels, range(width * height), isNearBackdrop)

  let visible = counted
  let backdropPixels: Cluster | null = null
  if (backdrop.cluster) {
    const backdropColor = toOklch(backdrop.cluster.lab)
    const isPaper = backdropColor.l >= PAPER_LIGHTNESS && backdropColor.c < NEUTRAL_CHROMA
    if (!isPaper) {
      // Every backdrop pixel, as ONE swatch (its buckets are the same colour by construction).
      const { buckets: backdropBuckets } = bucketPixels(pixels, channels, range(width * height), (lab) => !isNearBackdrop(lab))
      backdropPixels = backdropBuckets.reduce<Cluster | null>(
        (sum, bucket) => (sum ? addTo(sum, bucket.count, bucket.r, bucket.g, bucket.b) : bucket),
        null,
      )
      visible += backdropPixels?.count ?? 0
    }
  }
  if (visible === 0) return { ...empty, backdrop: backdrop.kind, backdropHex: backdrop.cluster ? averageHex(backdrop.cluster) : null }

  // Paper and transparent edges blend into white; a coloured backdrop blends into itself.
  const logoSwatches = withoutBlends(mergeBuckets(buckets), visible, backdropLab ?? WHITE_LAB)
    .map((cluster) => toSwatch(cluster, visible))
    .filter((swatch) => swatch.share >= MIN_SHARE)
  const all = backdropPixels ? [...logoSwatches, toSwatch(backdropPixels, visible, true)] : logoSwatches
  const swatches = all.sort((a, b) => b.share - a.share).slice(0, MAX_SWATCHES)
  const isMonochrome = !swatches.some((swatch) => swatch.c >= NEUTRAL_CHROMA && swatch.share >= MIN_COLOR_SHARE)
  return { swatches, backdrop: backdrop.kind, backdropHex: backdrop.cluster ? averageHex(backdrop.cluster) : null, isMonochrome }
}
