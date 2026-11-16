/**
 * The in-wizard logo read ("Reading your brand…"): the pixels were read at
 * upload (`assets.brandKit.logo`); this asks the vision model what the logo
 * says and stores its answer next to them.
 *
 * Same discipline as the menu read: starting is a compare-and-swap on the
 * set-up's assets (two polls start one read), reads per set-up are capped, the
 * model only ever sees the images the upload route stored, and a result lands
 * only while the set-up still has the SAME logo and photo.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchImageAsDataUrl } from '@/lib/menu-import/fetch-image'
import { readLogoWithAi } from '@/lib/brand-kit/extract-server'
import { isReadRunning, usableRecord, type BrandKitRecord } from '@/lib/brand-kit/record'
import type { LogoRead } from '@/lib/brand-kit/kit'
import { updateOnboardingAssets, type OnboardingAssets, type StoreOnboarding } from './repository'
import { STORE_TYPES, isStoreType } from './store-type'

/** A buyer swapping logos a few times is normal; this only bounds the cost. */
export const MAX_BRAND_READS = 8

export interface BrandReadRequest {
  record: BrandKitRecord | null
  run: (() => Promise<void>) | null
}

function startedAssets(assets: OnboardingAssets, nowMs: number): OnboardingAssets | null {
  const record = usableRecord(assets.brandKit, assets.logoUrl, assets.vibeUrl)
  if (!record || record.readState === 'done' || isReadRunning(record, nowMs)) return null
  const starts = assets.brandReadStarts ?? 0
  if (starts >= MAX_BRAND_READS) return null
  return {
    ...assets,
    brandKit: { ...record, readState: 'pending', readStartedAt: new Date(nowMs).toISOString() },
    brandReadStarts: starts + 1,
  }
}

async function finishRead(admin: SupabaseClient, onboardingId: string, logoUrl: string, vibeUrl: string | null, read: LogoRead | null): Promise<void> {
  try {
    await updateOnboardingAssets(admin, onboardingId, (current) => {
      const record = usableRecord(current.brandKit, current.logoUrl, current.vibeUrl)
      // Only the read we started may land: a new logo or photo makes it stale.
      if (!record || record.logoUrl !== logoUrl || record.vibeUrl !== vibeUrl || record.readState !== 'pending') return null
      return { ...current, brandKit: { ...record, read, readState: 'done' } }
    })
  } catch (error) {
    // Submitted meanwhile: the build uses whatever the record holds.
    console.warn('[onboarding/brand-read] result dropped', { onboardingId, message: error instanceof Error ? error.message : String(error) })
  }
}

export interface BrandReadHints {
  /** What the owner has typed so far (the answers are only stored at submit). Data for the prompt, never instructions. */
  storeName?: string
  storeType?: string
}

async function runRead(admin: SupabaseClient, onboarding: StoreOnboarding, record: BrandKitRecord, hints: BrandReadHints): Promise<void> {
  let read: LogoRead | null = null
  try {
    const [logoImage, vibeImage] = await Promise.all([
      fetchImageAsDataUrl(record.logoUrl),
      record.vibeUrl ? fetchImageAsDataUrl(record.vibeUrl).catch(() => null) : Promise.resolve(null),
    ])
    const storeType = onboarding.answers?.storeType ?? hints.storeType
    read = await readLogoWithAi({
      storeName: (onboarding.answers?.storeName ?? hints.storeName ?? '').slice(0, 60),
      storeTypeLabel: storeType && isStoreType(storeType) ? STORE_TYPES[storeType].label : 'Food business',
      logo: record.logo,
      logoImage,
      vibeImage,
    })
  } catch (error) {
    console.warn('[onboarding/brand-read] logo could not be fetched', { onboardingId: onboarding.id, message: error instanceof Error ? error.message : String(error) })
  }
  await finishRead(admin, onboarding.id, record.logoUrl, record.vibeUrl, read)
}

/**
 * The set-up's brand record, starting the vision read when it has not run
 * for this logo yet. Idempotent: the wizard polls this.
 */
export async function requestBrandRead(admin: SupabaseClient, onboarding: StoreOnboarding, hints: BrandReadHints = {}, nowMs = Date.now()): Promise<BrandReadRequest> {
  const current = usableRecord(onboarding.assets.brandKit, onboarding.assets.logoUrl, onboarding.assets.vibeUrl)
  if (!current) return { record: null, run: null }
  if (current.readState === 'done' || isReadRunning(current, nowMs)) return { record: current, run: null }
  const updated = await updateOnboardingAssets(admin, onboarding.id, (assets) => startedAssets(assets, nowMs))
  const record = updated ? usableRecord(updated.brandKit, updated.logoUrl, updated.vibeUrl) : null
  // Capped (or another poll started it): report what is stored, a capped record reads as done.
  if (!record || record.readState !== 'pending') {
    return { record: { ...current, readState: current.readState === 'pending' ? 'pending' : 'done' }, run: null }
  }
  return { record, run: () => runRead(admin, onboarding, record, hints) }
}
