/**
 * "Restyle from my logo" (Branding Studio, owner 2026-11-16): the kit's theme
 * as Studio field values, so it lands in the Studio DRAFT (preview, undo,
 * discard) and only reaches the store when the owner publishes. Never written
 * automatically.
 *
 * Pure.
 */

import { BRANDING_FIELD_INDEX } from '@/lib/branding-registry'
import type { BrandKit } from '@/lib/brand-kit/kit'
import { themeFromKit } from './theme'

/** Studio values (`tracking_style.<key>` virtual fields flattened) for the fields the Studio edits. */
export function studioValuesFromKit(kit: BrandKit): Record<string, string> {
  const patch = themeFromKit(kit) as Record<string, unknown>
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'tracking_style' && value && typeof value === 'object') {
      for (const [part, partValue] of Object.entries(value as Record<string, unknown>)) {
        const id = `tracking_style.${part}`
        if (BRANDING_FIELD_INDEX[id] && typeof partValue === 'string') values[id] = partValue
      }
      continue
    }
    if (BRANDING_FIELD_INDEX[key] && typeof value === 'string') values[key] = value
  }
  return values
}
