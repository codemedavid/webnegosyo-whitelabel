'use server'

import { verifyTenantPermission } from '@/lib/admin-service'
import { buildBrandKit, type BrandKit } from '@/lib/brand-kit/kit'
import { logoSwatchesFromImage, readLogoWithAi } from '@/lib/brand-kit/extract-server'
import { studioValuesFromKit } from '@/lib/brand-theme/restyle'
import { checkRateLimit } from '@/lib/distributed-rate-limit'
import { fetchImageBuffer } from '@/lib/menu-import/fetch-image'
import { createClient } from '@/lib/supabase/server'

/**
 * Branding Studio → "Restyle from my logo": read the store's own logo
 * (pixels + one vision read) and hand back the brand kit's theme as Studio
 * values. NOTHING is written here: the Studio puts the values in its draft,
 * where the owner previews, undoes or publishes them like any other edit.
 */

/** A vision call per tap; owners try it a few times at most. */
const RESTYLE_LIMIT = { limit: 6, windowSec: 3600 }
/** Our upload hosts only: the logo URL is owner-set, and this server fetches it. */
const LOGO_HOSTS = new Set(['ik.imagekit.io', 'res.cloudinary.com', 'media.webnegosyo.com'])

export type RestyleResult =
  | { success: true; values: Record<string, string>; summary: { mood: BrandKit['mood']; fontPair: string; colors: string[]; usedAi: boolean } }
  | { success: false; error: string }

function isOwnUpload(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && LOGO_HOSTS.has(parsed.hostname)
  } catch {
    return false
  }
}

export async function restyleFromLogoAction(tenantId: string): Promise<RestyleResult> {
  try {
    await verifyTenantPermission(tenantId, 'store_setup')
    const rate = await checkRateLimit(`brand-restyle:${tenantId}`, RESTYLE_LIMIT)
    if (!rate.allowed) return { success: false, error: 'You restyled a few times already. Try again in an hour.' }

    const supabase = await createClient()
    const { data, error } = await supabase.from('tenants').select('name, logo_url, primary_color').eq('id', tenantId).maybeSingle()
    if (error || !data) return { success: false, error: 'Could not read your store just now.' }
    const store = data as { name: string | null; logo_url: string | null; primary_color: string | null }
    if (!store.logo_url) return { success: false, error: 'Add your logo first (Brand → Logo), then try again.' }
    if (!isOwnUpload(store.logo_url)) return { success: false, error: 'Upload your logo here again, then try once more.' }

    const { buffer, mime } = await fetchImageBuffer(store.logo_url)
    const logo = await logoSwatchesFromImage(buffer)
    if (!logo) return { success: false, error: 'We could not read colors from your logo.' }
    const read = await readLogoWithAi({
      storeName: (store.name ?? '').slice(0, 60),
      storeTypeLabel: 'Food business',
      logo,
      logoImage: `data:${mime};base64,${buffer.toString('base64')}`,
      vibeImage: null,
    })
    const kit = buildBrandKit({
      logo,
      read,
      defaults: { color: store.primary_color && /^#[0-9a-f]{6}$/i.test(store.primary_color) ? store.primary_color : '#c0392b', mood: 'classic', fontPair: null },
    })
    return {
      success: true,
      values: studioValuesFromKit(kit),
      summary: { mood: kit.mood, fontPair: kit.fontPair, colors: [kit.roles.primary, kit.roles.secondary, kit.roles.accent].filter((c): c is string => Boolean(c)), usedAi: Boolean(read) },
    }
  } catch (error) {
    console.error('[restyleFromLogoAction] failed', error instanceof Error ? error.message : error)
    return { success: false, error: 'Could not restyle from your logo just now.' }
  }
}
