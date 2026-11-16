/**
 * What is stored about a logo between the upload and the build: the pixel
 * swatches (read at upload, instantly) and the vision read (a few seconds
 * later). Both are inputs to `buildBrandKit`, which runs again on every owner
 * tap, so the kit itself is never stored during set-up.
 *
 * A record names the logo (and photo) it was read from: a read of an older
 * logo is never applied to a new one (`usableRecord`).
 *
 * Pure and browser-safe. Stored in `store_onboardings.assets.brandKit` and
 * re-validated on every read (the column is untrusted).
 */

import { z } from 'zod'
import { BRAND_MOODS, LOGO_SHAPES, LOGO_TYPE_STYLES } from './catalog'
import type { LogoRead } from './kit'
import type { LogoSwatches } from './swatches'

export interface BrandKitRecord {
  logoUrl: string
  /** The optional place/dish photo the read also looked at. */
  vibeUrl: string | null
  logo: LogoSwatches
  /** null until the vision read finishes (or when it could not run). */
  read: LogoRead | null
  /** 'pending' while a read is running; 'done' once it answered or gave up. */
  readState: 'none' | 'pending' | 'done'
  /** ISO time the current read started (a stuck 'pending' expires). */
  readStartedAt: string | null
}

const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const index = z.number().int().min(0).max(7).nullable()

const swatchesSchema = z.object({
  swatches: z.array(z.object({
    hex,
    share: z.number().min(0).max(1),
    l: z.number(),
    c: z.number(),
    h: z.number(),
    isBackground: z.boolean().optional(),
  })).max(8),
  backdrop: z.enum(['transparent', 'light', 'dark', 'colored', 'none']),
  backdropHex: hex.nullable(),
  isMonochrome: z.boolean(),
})

const readSchema = z.object({
  mood: z.enum(BRAND_MOODS).nullable(),
  altMoods: z.array(z.enum(BRAND_MOODS)).max(4),
  typeStyle: z.enum(LOGO_TYPE_STYLES).nullable(),
  shape: z.enum(LOGO_SHAPES).nullable(),
  mode: z.enum(['light', 'dark']).nullable(),
  primary: index,
  secondary: index,
  accent: index,
})

const recordSchema = z.object({
  logoUrl: z.string().url().max(1000),
  vibeUrl: z.string().url().max(1000).nullable(),
  logo: swatchesSchema,
  read: readSchema.nullable(),
  readState: z.enum(['none', 'pending', 'done']),
  readStartedAt: z.string().max(40).nullable(),
})

export function readBrandKitRecord(value: unknown): BrandKitRecord | null {
  const parsed = recordSchema.safeParse(value)
  return parsed.success ? (parsed.data as BrandKitRecord) : null
}

/** The record when it belongs to this logo (and photo), else null. */
export function usableRecord(value: unknown, logoUrl: string | null | undefined, vibeUrl: string | null | undefined): BrandKitRecord | null {
  const record = readBrandKitRecord(value)
  if (!record || !logoUrl || record.logoUrl !== logoUrl) return null
  // A read made without the photo (or with an older one) is still the logo's pixels; only the read is stale.
  if ((record.vibeUrl ?? null) !== (vibeUrl ?? null)) return { ...record, read: null, readState: 'none', readStartedAt: null, vibeUrl: vibeUrl ?? null }
  return record
}

/** A pending read older than this is treated as lost (the request died). */
export const READ_PENDING_TTL_MS = 60_000

export function isReadRunning(record: BrandKitRecord, now: number): boolean {
  if (record.readState !== 'pending' || !record.readStartedAt) return false
  const started = Date.parse(record.readStartedAt)
  return Number.isFinite(started) && now - started >= 0 && now - started < READ_PENDING_TTL_MS
}

export function newRecord(logoUrl: string, vibeUrl: string | null, logo: LogoSwatches): BrandKitRecord {
  return { logoUrl, vibeUrl, logo, read: null, readState: 'none', readStartedAt: null }
}

export type { LogoRead, LogoSwatches }
