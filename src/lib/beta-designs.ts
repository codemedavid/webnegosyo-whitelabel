/**
 * Beta designs: registered designs that are not released to merchants yet.
 *
 * A beta design renders wherever it is saved. The gate is who may CHOOSE one:
 * a superadmin always may, and so may a store's own admins once a superadmin
 * turns on `tenants.beta_designs_enabled` for that store. Everyone else never
 * sees the option in the Branding Studio, and saveBrandingAction refuses it.
 *
 * A design is in beta when its registry entry says `beta: true`. Releasing it
 * means deleting that flag.
 *
 * Plain module (no 'use client'): the Studio, the save action and tests all
 * import it.
 */
import { STOREFRONT_PACKS } from '@/lib/storefront-packs'
import { CHECKOUT_TEMPLATES } from '@/lib/checkout-templates'

/** Beta options of each design picker, keyed by the tenant column it writes. */
export const BETA_DESIGN_OPTIONS = {
  storefront_pack: STOREFRONT_PACKS.filter((pack) => pack.beta).map((pack) => pack.id),
  checkout_template: CHECKOUT_TEMPLATES.filter((template) => template.beta).map((template) => template.id),
} satisfies Record<string, readonly string[]>

export type BetaDesignFieldId = keyof typeof BETA_DESIGN_OPTIONS

const BETA_DESIGN_FIELD_IDS = Object.keys(BETA_DESIGN_OPTIONS) as BetaDesignFieldId[]

export interface BetaDesignAccess {
  isSuperadmin: boolean
  /** `tenants.beta_designs_enabled`: a superadmin opted this store in. */
  betaDesignsEnabled: boolean
}

export function canUseBetaDesigns(access: BetaDesignAccess): boolean {
  return access.isSuperadmin || access.betaDesignsEnabled
}

/**
 * The options a Studio picker offers. Beta options appear only to a viewer who
 * can use them, except the store's saved value, which always stays so the
 * picker never shows nothing selected.
 */
export function visibleSelectOptions(
  options: readonly string[],
  betaOptions: readonly string[] | undefined,
  canUseBeta: boolean,
  savedValue: unknown
): readonly string[] {
  if (canUseBeta || !betaOptions?.length) return options
  return options.filter((option) => !betaOptions.includes(option) || option === savedValue)
}

/** The design columns a branding patch or a saved tenant row can carry. */
export interface DesignValues {
  storefront_pack?: unknown
  checkout_template?: unknown
  mobile_overrides?: unknown
}

export interface BetaChoice {
  fieldId: BetaDesignFieldId
  value: string
}

function overridesOf(values: DesignValues): Record<string, unknown> {
  const overrides = values.mobile_overrides
  return typeof overrides === 'object' && overrides !== null && !Array.isArray(overrides)
    ? (overrides as Record<string, unknown>)
    : {}
}

function isBetaValue(fieldId: BetaDesignFieldId, value: unknown): value is string {
  return typeof value === 'string' && (BETA_DESIGN_OPTIONS[fieldId] as readonly string[]).includes(value)
}

/**
 * The first beta design this patch newly chooses, on the column itself or as
 * a phone-only override, or null when it chooses none. A beta design the store
 * already has in that same place is not a new choice.
 */
export function findNewBetaChoice(patch: DesignValues, saved: DesignValues): BetaChoice | null {
  const patchOverrides = overridesOf(patch)
  const savedOverrides = overridesOf(saved)
  for (const fieldId of BETA_DESIGN_FIELD_IDS) {
    const places: [unknown, unknown][] = [
      [patch[fieldId], saved[fieldId]],
      [patchOverrides[fieldId], savedOverrides[fieldId]],
    ]
    for (const [next, current] of places) {
      if (isBetaValue(fieldId, next) && next !== current) return { fieldId, value: next }
    }
  }
  return null
}
