import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { findNewBetaChoice, type DesignValues } from '@/lib/beta-designs'
import { getStorefrontPack, type StorefrontPackId } from '@/lib/storefront-packs'
import { getCheckoutTemplateById, type CheckoutTemplate } from '@/lib/checkout-templates'

interface BetaDesignRow extends DesignValues {
  beta_designs_enabled?: boolean | null
}

/** Whether a superadmin opted this store into beta designs. False when unreadable. */
export async function readBetaDesignsEnabled(
  client: SupabaseClient<Database>,
  tenantId: string
): Promise<boolean> {
  const { data, error } = await client
    .from('tenants')
    .select('beta_designs_enabled')
    .eq('id', tenantId)
    .maybeSingle()
  if (error) {
    console.error('[beta-designs] Could not read beta_designs_enabled:', error.message)
    return false
  }
  return (data as BetaDesignRow | null)?.beta_designs_enabled === true
}

function designName(fieldId: string, value: string): string {
  return fieldId === 'storefront_pack'
    ? getStorefrontPack(value as StorefrontPackId).name
    : getCheckoutTemplateById(value as CheckoutTemplate).name
}

/**
 * Why a non-superadmin may not save this branding patch, or null when it may.
 *
 * Only a newly chosen beta design is refused, and only for a store outside the
 * beta. A patch without any beta design never touches the database.
 */
export async function refuseUnreleasedDesign(
  client: SupabaseClient<Database>,
  tenantId: string,
  patch: DesignValues
): Promise<string | null> {
  if (!findNewBetaChoice(patch, {})) return null

  const { data, error } = await client
    .from('tenants')
    .select('beta_designs_enabled, storefront_pack, checkout_template, mobile_overrides')
    .eq('id', tenantId)
    .maybeSingle()
  if (error || !data) {
    console.error('[beta-designs] Could not read the store to check beta designs:', error?.message)
    return 'Could not check whether this design is available for your store. Please try again.'
  }

  const saved = data as BetaDesignRow
  if (saved.beta_designs_enabled === true) return null

  const choice = findNewBetaChoice(patch, saved)
  if (!choice) return null
  return `${designName(choice.fieldId, choice.value)} is still in beta and is not available for this store yet.`
}
