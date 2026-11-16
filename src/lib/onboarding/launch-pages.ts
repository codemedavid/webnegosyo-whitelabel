/**
 * The thank-you and order-tracking pages of a kit-designed store (owner D2,
 * 2026-11-16): one Page Designer FAMILY chosen by the kit's mood, published on
 * both pages so they match each other. Family looks are shape and type only
 * and wear the store's own colours (templates-looks.ts), which the kit has
 * already set. Checkout is never published here: the order-taking page stays
 * the standard one in the brand's colours.
 *
 * Every design goes through the same checks as the editor's Publish
 * (`heroDesignV5Schema`, `pageDesignProblem`, the byte limit) before it is
 * written. Cosmetic: the caller never fails the build on it.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { MOODS, type BrandMood } from '@/lib/brand-kit/catalog'
import { LIMITS } from '@/lib/hero-builder/constants'
import { heroDesignV5Schema } from '@/lib/hero-builder/schema'
import { PAGE_DESIGN_COLUMNS } from '@/lib/page-designer/page-mode'
import { pageDesignProblem } from '@/lib/page-designer/rules'
import { familyTemplate } from '@/lib/page-designer/templates-families'
import type { PageId } from '@/lib/page-designer/types'

type AdminClient = SupabaseClient<Database>

export const LAUNCH_DESIGNED_PAGES: readonly PageId[] = ['confirmation', 'tracking']

/** The validated, serialized design of `page` in the mood's family. Throws when it would not publish. */
export function launchPageDesign(page: PageId, mood: BrandMood): string {
  const family = MOODS[mood].family
  const template = familyTemplate(page, family)
  if (!template) throw new Error(`No ${family} template for ${page}`)
  const parsed = heroDesignV5Schema.safeParse(template.build())
  if (!parsed.success) throw new Error(`${family} ${page} failed the design check: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  const problem = pageDesignProblem(parsed.data, page)
  if (problem) throw new Error(`${family} ${page}: ${problem}`)
  const serialized = JSON.stringify(parsed.data)
  if (Buffer.byteLength(serialized, 'utf8') > LIMITS.designBytes) throw new Error(`${family} ${page} is too large`)
  return serialized
}

/** Publish both pages in ONE write (both or neither). Returns the family used. */
export async function applyLaunchPages(admin: AdminClient, tenantId: string, mood: BrandMood): Promise<string> {
  const patch: Record<string, unknown> = {}
  for (const page of LAUNCH_DESIGNED_PAGES) {
    const columns = PAGE_DESIGN_COLUMNS[page]
    patch[columns.design] = launchPageDesign(page, mood)
    patch[columns.enabled] = true
  }
  const { data, error } = await admin.from('tenants').update(patch as never).eq('id', tenantId).select('id')
  if (error) throw new Error(`Pages could not be saved: ${error.message}`)
  if (!data || data.length !== 1) throw new Error('Pages could not be saved: store not found')
  return MOODS[mood].family
}
