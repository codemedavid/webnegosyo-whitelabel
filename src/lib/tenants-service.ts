import { cssColorString } from '@/lib/css-value-schema'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import type { PostgrestError } from '@supabase/supabase-js'
import type { Tenant as TenantRow, Database } from '@/types/database'
import type { ProvisioningCtx } from '@/lib/provisioning/context'
import type { StoreAdminAccount } from '@/lib/admin-password-reset/request-reset'
import { normalizeDomain, clearDomainCache } from '@/lib/tenant'
import {
  ORDER_BACKEND_PREFERENCES,
  orderBackendForSave,
  type OrderBackendPreference,
} from '@/lib/order-backend'
import { getTenantSecrets, upsertTenantSecrets, type TenantSecretsPatch } from '@/lib/tenant-secrets'
import { checkLalamoveKey, describeLalamoveEnvironmentMismatch } from '@/lib/lalamove-keys'
import { detachTenantDomains, type TenantDomainColumns } from '@/lib/domains/detach-tenant-domains'
import { withNewTenantFeatureDefaults } from '@/lib/new-tenant-feature-defaults'
import { validateStorePin } from '@/lib/delivery/store-pin-rules'

type TenantsInsert = Database['public']['Tables']['tenants']['Insert']
type TenantsUpdate = Database['public']['Tables']['tenants']['Update']

// Columns added by the distance-based delivery migration. The generated Supabase types
// (src/types/supabase.ts) are regenerated from the DB and lag new migrations, so we widen
// the insert/update payloads locally instead of hand-editing the generated file.
type DeliveryFeeColumns = {
  distance_delivery_enabled?: boolean
  delivery_price_per_km?: number | null
  delivery_min_fee?: number | null
  delivery_radius_km?: number | null
}

// Same lag for the multi-branch selection-timing migration.
type OutletTimingColumns = {
  outlet_selection_timing?: string
}

// Same lag for the Loyverse integration migration (20260821120000).
type LoyverseColumns = {
  loyverse_enabled?: boolean
  loyverse_store_id?: string | null
  loyverse_payment_type_id?: string | null
  loyverse_push_mode?: string
}

/**
 * The credential fields of a tenant input. They are never written to the
 * `tenants` row; they are upserted into `tenant_secrets` once the row exists.
 * Missing = leave the stored value alone (the upsert skips undefined keys);
 * an explicit empty string still clears it, as the old column write did.
 */
function secretsPatchFromInput(parsed: TenantInput): TenantSecretsPatch {
  return {
    lalamove_api_key: parsed.lalamove_api_key ?? undefined,
    lalamove_secret_key: parsed.lalamove_secret_key ?? undefined,
    loyverse_access_token: parsed.loyverse_access_token ?? undefined,
    convex_deploy_key: parsed.convex_deploy_key ?? undefined,
  }
}

/**
 * A typed Lalamove key must be a Lalamove key from the environment the store's
 * sandbox switch names. The form's key inputs are password fields, and a
 * browser-filled login password saved as the key made Lalamove fail every
 * quote with "Unknown error". Blank keeps the stored key, so it is not checked.
 */
function refineLalamoveKeys(
  val: { lalamove_api_key?: string; lalamove_secret_key?: string; lalamove_sandbox: boolean },
  ctx: z.RefinementCtx
) {
  const typedKeys = [
    { path: 'lalamove_api_key', kind: 'api', value: val.lalamove_api_key?.trim() },
    { path: 'lalamove_secret_key', kind: 'secret', value: val.lalamove_secret_key?.trim() },
  ] as const
  for (const key of typedKeys) {
    if (!key.value) continue
    const check = checkLalamoveKey(key.value, key.kind)
    const message = check.ok
      ? describeLalamoveEnvironmentMismatch(check.isSandbox, val.lalamove_sandbox)
      : check.error
    if (message) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key.path], message })
    }
  }
}

// Domain validation: must be a valid domain format (not necessarily a URL)
const domainSchema = z
  .union([
    z.string(),
    z.null(),
    z.undefined(),
  ])
  .transform((val) => {
    if (!val || val === '') return null
    return normalizeDomain(val)
  })
  .refine(
    (val) => {
      if (!val) return true // Empty is valid
      // Basic domain validation: must contain at least one dot and valid characters
      return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i.test(val)
    },
    { message: 'Invalid domain format' }
  )

/**
 * Distance-based delivery fails OPEN when it is only half-configured: no fee is
 * charged and the radius is never enforced at checkout. The same rule therefore
 * guards every boundary that can switch it on — the superadmin tenant form
 * (`tenantSchema`, below) and the merchant-facing delivery settings action in
 * `src/actions/tenants.ts` — so it lives here once instead of being maintained
 * as two copies that can drift apart.
 *
 * Only NULLISH values count as missing: `0` is a legitimate latitude, a
 * legitimate longitude and a legitimate minimum fee, so a falsy check here
 * would reject real configurations.
 */
export interface DistanceDeliveryConfig {
  distance_delivery_enabled?: boolean | null
  delivery_price_per_km?: number | null
  delivery_min_fee?: number | null
  delivery_radius_km?: number | null
  restaurant_latitude?: number | null
  restaurant_longitude?: number | null
}

export function refineDistanceDelivery(
  value: DistanceDeliveryConfig,
  ctx: z.RefinementCtx
): void {
  if (!value.distance_delivery_enabled) return
  if (value.delivery_price_per_km == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['delivery_price_per_km'], message: 'Price per km is required when distance-based delivery is enabled' })
  }
  if (value.delivery_min_fee == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['delivery_min_fee'], message: 'Minimum fee is required when distance-based delivery is enabled' })
  }
  if (value.delivery_radius_km == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['delivery_radius_km'], message: 'Delivery radius is required when distance-based delivery is enabled' })
  }
  if (value.restaurant_latitude == null || value.restaurant_longitude == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['restaurant_latitude'], message: 'Store location is required when distance-based delivery is enabled' })
  }
}

export interface StorePinConfig {
  restaurant_latitude?: number | null
  restaurant_longitude?: number | null
  lalamove_enabled?: boolean | null
  lalamove_market?: string | null
  distance_delivery_enabled?: boolean | null
}

/**
 * The pickup pin rules (`src/lib/delivery/store-pin-rules.ts`) on the tenant
 * form. A missing pin for distance pricing is already reported by
 * `refineDistanceDelivery`, so it is only REQUIRED here for Lalamove — the
 * owner sees one message per problem, not two.
 */
export function refineStorePin(value: StorePinConfig, ctx: z.RefinementCtx): void {
  // Omitted coordinates keep the stored pin (partial writes: MCP, provisioning),
  // so there is nothing to judge; only a pin that is sent, or cleared with null, is checked.
  if (value.restaurant_latitude === undefined && value.restaurant_longitude === undefined) return
  const message = validateStorePin({
    lat: value.restaurant_latitude,
    lng: value.restaurant_longitude,
    market: value.lalamove_market,
    lalamoveEnabled: value.lalamove_enabled,
    isPinRequired: value.lalamove_enabled === true && value.distance_delivery_enabled !== true,
  })
  if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['restaurant_latitude'], message })
}

/** Keep a long multi-issue report readable; the rest stay in the log. */
const MAX_REPORTED_VALIDATION_ISSUES = 3

/**
 * Turn a `ZodError` into one line a human can act on.
 *
 * Server actions must never let a raw `ZodError` escape: Next.js reports it as
 * an uncaught server-action crash (the client sees a generic digest, Sentry
 * sees `ZodError: [`) instead of telling the operator which field is wrong.
 */
export function describeTenantValidationError(error: z.ZodError): string {
  const described = error.issues
    .slice(0, MAX_REPORTED_VALIDATION_ISSUES)
    .map((issue) => {
      const field = issue.path.join('.')
      return field ? `${field}: ${issue.message}` : issue.message
    })

  if (described.length === 0) return 'Invalid tenant settings'

  const remaining = error.issues.length - described.length
  return remaining > 0
    ? `${described.join('; ')} (+${remaining} more)`
    : described.join('; ')
}

export const tenantSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(2),
  slug: z.string().min(2).regex(/^[a-z0-9\-]+$/),
  domain: domainSchema,
  logo_url: z.string().url().optional().or(z.literal('')).optional(),
  primary_color: cssColorString().min(1),
  secondary_color: cssColorString().min(1),
  accent_color: cssColorString().optional().or(z.literal('')).optional(),
  // Extended branding colors
  background_color: cssColorString().optional().or(z.literal('')).optional(),
  header_color: cssColorString().optional().or(z.literal('')).optional(),
  header_font_color: cssColorString().optional().or(z.literal('')).optional(),
  cards_color: cssColorString().optional().or(z.literal('')).optional(),
  cards_border_color: cssColorString().optional().or(z.literal('')).optional(),
  card_title_color: cssColorString().optional().or(z.literal('')).optional(),
  card_price_color: cssColorString().optional().or(z.literal('')).optional(),
  card_description_color: cssColorString().optional().or(z.literal('')).optional(),
  modal_background_color: cssColorString().optional().or(z.literal('')).optional(),
  modal_title_color: cssColorString().optional().or(z.literal('')).optional(),
  modal_price_color: cssColorString().optional().or(z.literal('')).optional(),
  modal_description_color: cssColorString().optional().or(z.literal('')).optional(),
  button_primary_color: cssColorString().optional().or(z.literal('')).optional(),
  button_primary_text_color: cssColorString().optional().or(z.literal('')).optional(),
  button_secondary_color: cssColorString().optional().or(z.literal('')).optional(),
  button_secondary_text_color: cssColorString().optional().or(z.literal('')).optional(),
  text_primary_color: cssColorString().optional().or(z.literal('')).optional(),
  text_secondary_color: cssColorString().optional().or(z.literal('')).optional(),
  text_muted_color: cssColorString().optional().or(z.literal('')).optional(),
  border_color: cssColorString().optional().or(z.literal('')).optional(),
  success_color: cssColorString().optional().or(z.literal('')).optional(),
  warning_color: cssColorString().optional().or(z.literal('')).optional(),
  error_color: cssColorString().optional().or(z.literal('')).optional(),
  link_color: cssColorString().optional().or(z.literal('')).optional(),
  shadow_color: cssColorString().optional().or(z.literal('')).optional(),
  // Menu hero customization
  hero_title: z.string().optional().or(z.literal('')).optional(),
  hero_description: z.string().optional().or(z.literal('')).optional(),
  hero_title_color: cssColorString().optional().or(z.literal('')).optional(),
  hero_description_color: cssColorString().optional().or(z.literal('')).optional(),
  // Optional: an onboarded store connects its Facebook page later, and the
  // checkout hand-off already resolves a missing page to "no Messenger link".
  messenger_page_id: z.string().trim().optional(),
  messenger_username: z.string().optional().or(z.literal('')).optional(),
  messenger_redirect_mode: z.enum(['webhook', 'direct']).default('webhook').optional(),
  is_active: z.boolean().default(true),
  mapbox_enabled: z.boolean().default(true),
  enable_order_management: z.boolean().default(true),
  // Menu engineering
  menu_engineering_enabled: z.boolean().default(false),
  hide_currency_symbol: z.boolean().default(false),
  checkout_upsell_enabled: z.boolean().default(false),
  bundles_enabled: z.boolean().default(false),
  pairing_rules_enabled: z.boolean().default(false),
  // Unified modifier groups: multi-select options with min/max picks. The one
  // flag that defaults ON here too: every store runs on option groups, so an
  // edit that omits it must keep them, not drop the store to the legacy editor.
  modifier_groups_enabled: z.boolean().default(true),
  // Inventory. All three default false: `inventory_enabled` is the master flag
  // the admin route and sidebar hang off, and auto-86 takes items off a live
  // menu — neither may switch itself on for a tenant that never asked.
  inventory_enabled: z.boolean().default(false),
  // Owner AI assistant. Default off: rolled out store by store by a superadmin.
  assistant_enabled: z.boolean().default(false),
  low_stock_alerts_enabled: z.boolean().default(false),
  auto_86_enabled: z.boolean().default(false),
  // Presell per-date stock (migration 20260830120000)
  presell_enabled: z.boolean().default(false),
  // Multi-branch outlets. Defaults false like every other flag: turning it on
  // makes the storefront ask the customer to choose a branch, which no tenant
  // may get without asking. Omitting this key made `parse` strip it, so the
  // superadmin toggle saved nothing at all.
  multi_branch_enabled: z.boolean().default(false),
  // WHEN the branch is chosen. Defaults to the shipped behaviour, and an
  // unrecognised value is rejected rather than coerced: landing a tenant
  // between the two flows means no gate and no checkout picker.
  outlet_selection_timing: z.enum(['before', 'after']).default('before'),
  // QR-handoff ordering
  qr_handoff_enabled: z.boolean().optional(),
  // Flash screen
  flash_screen_feature_enabled: z.boolean().optional(),
  flash_screen_is_active: z.boolean().optional(),
  flash_screen_title: z.string().optional().or(z.literal('')).optional(),
  flash_screen_subtitle: z.string().optional().or(z.literal('')).optional(),
  flash_screen_image_url: z.string().url().optional().or(z.literal('')).optional(),
  flash_screen_background_color: cssColorString().optional().or(z.literal('')).optional(),
  flash_screen_text_color: cssColorString().optional().or(z.literal('')).optional(),
  flash_screen_duration_ms: z.number().int().min(500).max(15000).optional(),
  // Restaurant address for Lalamove pickup / distance-based delivery store location
  restaurant_address: z.string().optional().or(z.literal('')).optional(),
  // null clears the pin; omitted leaves it as it is.
  restaurant_latitude: z.number().nullable().optional(),
  restaurant_longitude: z.number().nullable().optional(),
  // Distance-based delivery fee (non-Lalamove path)
  distance_delivery_enabled: z.boolean().default(false),
  delivery_price_per_km: z.number().min(0).nullable().optional(),
  delivery_min_fee: z.number().min(0).nullable().optional(),
  delivery_radius_km: z.number().positive().nullable().optional(),
  // Lalamove configuration
  lalamove_enabled: z.boolean().default(false),
  lalamove_api_key: z.string().optional().or(z.literal('')).optional(),
  lalamove_secret_key: z.string().optional().or(z.literal('')).optional(),
  lalamove_market: z.string().optional().or(z.literal('')).optional(),
  lalamove_service_type: z.string().optional().or(z.literal('')).optional(),
  lalamove_sandbox: z.boolean().default(true),
  lalamove_sender_phone: z.string().optional().or(z.literal('')).optional(),
  // Loyverse POS integration. Push mode is validated strictly at the write
  // boundary (reads coerce leniently in src/lib/loyverse/config.ts).
  loyverse_enabled: z.boolean().default(false),
  loyverse_access_token: z.string().optional().or(z.literal('')).optional(),
  loyverse_store_id: z.string().optional().or(z.literal('')).optional(),
  loyverse_payment_type_id: z.string().optional().or(z.literal('')).optional(),
  loyverse_push_mode: z.enum(['on_create', 'on_confirm']).default('on_confirm'),
  // Convex integration
  convex_deployment_url: z.string().url().optional().or(z.literal('')).optional(),
  convex_deploy_key: z.string().optional().or(z.literal('')).optional(),
  // Where this tenant's orders live. Defaults to auto: Convex when one is
  // configured, otherwise the shared platform database.
  order_backend: z.enum(ORDER_BACKEND_PREFERENCES).optional(),
  // Explicit "I know the old orders stay behind" for a save that moves the
  // resolved backend while the store has orders there (order-backend-change-guard).
  confirm_backend_change: z.boolean().optional(),
  // Email notifications
  admin_email: z.string().email().optional().or(z.literal('')).nullable().optional(),
  email_notifications_enabled: z.boolean().default(false),
}).superRefine(refineDistanceDelivery).superRefine(refineStorePin).superRefine(refineLalamoveKeys).superRefine((val, ctx) => {
  // Loyverse must be fully connected when enabled — a half-configured tenant
  // would silently skip every catalog sync and receipt push.
  if (!val.loyverse_enabled) return
  if (!val.loyverse_access_token?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loyverse_access_token'], message: 'Loyverse access token is required when Loyverse is enabled' })
  }
  if (!val.loyverse_store_id?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loyverse_store_id'], message: 'Loyverse store is required when Loyverse is enabled' })
  }
  // Loyverse rejects any receipt without a payment line, so a tenant saved
  // without one fails every push (see src/lib/loyverse/config.ts).
  if (!val.loyverse_payment_type_id?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loyverse_payment_type_id'], message: 'Loyverse payment type is required when Loyverse is enabled' })
  }
})

export type TenantInput = z.infer<typeof tenantSchema>

/**
 * Whether the store's Lalamove keys are saved; null = they could not be read.
 * Read with the service role: tenant_secrets has no client read (a cashier
 * could otherwise fetch the keys over PostgREST). Callers are owner-only
 * (Settings → Delivery, Owl's delivery checklist) and only a boolean leaves.
 */
export async function hasStoredLalamoveKeys(tenantId: string): Promise<boolean | null> {
  try {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const secrets = await getTenantSecrets(createAdminClient(), tenantId)
    return Boolean(secrets?.lalamove_api_key && secrets?.lalamove_secret_key)
  } catch (error) {
    console.error('[lalamove] could not read keys:', error instanceof Error ? error.message : error)
    return null
  }
}

export async function getTenantBySlugSupabase(slug: string): Promise<{ data: TenantRow | null; error: PostgrestError | null }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('tenants')
    .select('*')
    .eq('slug', slug)
    .maybeSingle()
  if (error) return { data: null, error }
  return { data: data as unknown as TenantRow | null, error: null }
}

export async function getTenantByIdSupabase(id: string): Promise<{ data: TenantRow | null; error: PostgrestError | null }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('tenants')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) return { data: null, error }
  return { data: data as unknown as TenantRow | null, error: null }
}

export async function listTenantsSupabase(): Promise<{ data: TenantRow[]; error: PostgrestError | null }> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('tenants')
    .select('*')
    .order('created_at', { ascending: false })
  return { data: (data as unknown as TenantRow[]) || [], error }
}

export async function isSlugTaken(slug: string, excludeId?: string, ctx?: ProvisioningCtx) {
  const supabase = ctx?.client ?? (await createClient())
  let query = supabase.from('tenants').select('id').eq('slug', slug)
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query
  if (error) return true
  return (data || []).length > 0
}

export async function isDomainTaken(domain: string | null, excludeId?: string, ctx?: ProvisioningCtx): Promise<boolean> {
  if (!domain) return false // Empty domain is always available

  const normalized = normalizeDomain(domain)
  if (!normalized) return false // Invalid domain is considered available (validation will catch it)

  const supabase = ctx?.client ?? (await createClient())
  let query = supabase.from('tenants').select('id').eq('domain', normalized)
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query
  if (error) return true // On error, assume taken to be safe
  return (data || []).length > 0
}

export async function createTenantSupabase(input: TenantInput, ctx?: ProvisioningCtx): Promise<TenantRow> {
  const supabase = ctx?.client ?? (await createClient())
  const parsed = tenantSchema.parse(withNewTenantFeatureDefaults(input))
  if (await isSlugTaken(parsed.slug, undefined, ctx)) {
    throw new Error('Slug is already taken')
  }
  if (parsed.domain && (await isDomainTaken(parsed.domain, undefined, ctx))) {
    throw new Error('Domain is already taken')
  }
  const insertPayload: TenantsInsert & DeliveryFeeColumns & OutletTimingColumns & LoyverseColumns = {
    name: parsed.name,
    slug: parsed.slug,
    domain: parsed.domain ?? undefined,
    logo_url: parsed.logo_url || '',
    primary_color: parsed.primary_color,
    secondary_color: parsed.secondary_color,
    accent_color: parsed.accent_color ?? undefined,
    // Extended branding colors
    background_color: parsed.background_color ?? undefined,
    header_color: parsed.header_color ?? undefined,
    header_font_color: parsed.header_font_color ?? undefined,
    cards_color: parsed.cards_color ?? undefined,
    cards_border_color: parsed.cards_border_color ?? undefined,
    card_title_color: parsed.card_title_color ?? undefined,
    card_price_color: parsed.card_price_color ?? undefined,
    card_description_color: parsed.card_description_color ?? undefined,
    modal_background_color: parsed.modal_background_color ?? undefined,
    modal_title_color: parsed.modal_title_color ?? undefined,
    modal_price_color: parsed.modal_price_color ?? undefined,
    modal_description_color: parsed.modal_description_color ?? undefined,
    button_primary_color: parsed.button_primary_color ?? undefined,
    button_primary_text_color: parsed.button_primary_text_color ?? undefined,
    button_secondary_color: parsed.button_secondary_color ?? undefined,
    button_secondary_text_color: parsed.button_secondary_text_color ?? undefined,
    text_primary_color: parsed.text_primary_color ?? undefined,
    text_secondary_color: parsed.text_secondary_color ?? undefined,
    text_muted_color: parsed.text_muted_color ?? undefined,
    border_color: parsed.border_color ?? undefined,
    success_color: parsed.success_color ?? undefined,
    warning_color: parsed.warning_color ?? undefined,
    error_color: parsed.error_color ?? undefined,
    link_color: parsed.link_color ?? undefined,
    shadow_color: parsed.shadow_color ?? undefined,
    // Menu hero customization
    hero_title: parsed.hero_title ?? undefined,
    hero_description: parsed.hero_description ?? undefined,
    hero_title_color: parsed.hero_title_color ?? undefined,
    hero_description_color: parsed.hero_description_color ?? undefined,
    messenger_page_id: parsed.messenger_page_id ?? '',
    messenger_username: parsed.messenger_username ?? undefined,
    messenger_redirect_mode: parsed.messenger_redirect_mode ?? 'webhook',
    is_active: parsed.is_active,
    mapbox_enabled: parsed.mapbox_enabled,
    enable_order_management: parsed.enable_order_management,
    // Menu engineering
    menu_engineering_enabled: parsed.menu_engineering_enabled,
    hide_currency_symbol: parsed.hide_currency_symbol,
    checkout_upsell_enabled: parsed.checkout_upsell_enabled,
    bundles_enabled: parsed.bundles_enabled,
    pairing_rules_enabled: parsed.pairing_rules_enabled,
    modifier_groups_enabled: parsed.modifier_groups_enabled,
    // Inventory
    assistant_enabled: parsed.assistant_enabled,
    inventory_enabled: parsed.inventory_enabled,
    low_stock_alerts_enabled: parsed.low_stock_alerts_enabled,
    auto_86_enabled: parsed.auto_86_enabled,
    presell_enabled: parsed.presell_enabled,
    multi_branch_enabled: parsed.multi_branch_enabled,
    outlet_selection_timing: parsed.outlet_selection_timing,
    qr_handoff_enabled: parsed.qr_handoff_enabled ?? false,
    // Flash screen
    flash_screen_feature_enabled: parsed.flash_screen_feature_enabled ?? false,
    flash_screen_is_active: parsed.flash_screen_is_active ?? undefined,
    flash_screen_title: parsed.flash_screen_title ?? undefined,
    flash_screen_subtitle: parsed.flash_screen_subtitle ?? undefined,
    flash_screen_image_url: parsed.flash_screen_image_url ?? undefined,
    flash_screen_background_color: parsed.flash_screen_background_color ?? undefined,
    flash_screen_text_color: parsed.flash_screen_text_color ?? undefined,
    flash_screen_duration_ms: parsed.flash_screen_duration_ms ?? undefined,
    // Restaurant address
    restaurant_address: parsed.restaurant_address ?? undefined,
    restaurant_latitude: parsed.restaurant_latitude ?? undefined,
    restaurant_longitude: parsed.restaurant_longitude ?? undefined,
    // Distance-based delivery fee
    distance_delivery_enabled: parsed.distance_delivery_enabled,
    delivery_price_per_km: parsed.delivery_price_per_km ?? undefined,
    delivery_min_fee: parsed.delivery_min_fee ?? undefined,
    delivery_radius_km: parsed.delivery_radius_km ?? undefined,
    // Lalamove configuration
    lalamove_enabled: parsed.lalamove_enabled,
    lalamove_market: parsed.lalamove_market ?? undefined,
    lalamove_service_type: parsed.lalamove_service_type ?? undefined,
    lalamove_sandbox: parsed.lalamove_sandbox,
    lalamove_sender_phone: parsed.lalamove_sender_phone ?? undefined,
    // Loyverse configuration
    loyverse_enabled: parsed.loyverse_enabled,
    loyverse_store_id: parsed.loyverse_store_id ?? undefined,
    loyverse_payment_type_id: parsed.loyverse_payment_type_id ?? undefined,
    loyverse_push_mode: parsed.loyverse_push_mode,
    // Convex integration
    convex_deployment_url: parsed.convex_deployment_url ?? undefined,
    order_backend: orderBackendForSave(parsed.order_backend, {
      convex_deployment_url: parsed.convex_deployment_url ?? null,
      convex_deploy_key: parsed.convex_deploy_key ?? null,
    }),
  }
  const { data, error } = await supabase
    .from('tenants')
    // Cast through unknown to satisfy strict generic constraints if local types differ
    .insert(insertPayload as unknown as never)
    .select('*')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Failed to create tenant')
  const created = data as unknown as TenantRow
  await upsertTenantSecrets(supabase, created.id, secretsPatchFromInput(parsed))
  return created
}

export async function updateTenantSupabase(id: string, input: TenantInput, ctx?: ProvisioningCtx): Promise<TenantRow> {
  const supabase = ctx?.client ?? (await createClient())

  // Get old tenant to clear old domain from cache. `order_backend` rides along
  // for the backend-change checks below.
  const { data: oldTenantData } = await supabase
    .from('tenants')
    .select('domain, order_backend, convex_deployment_url, slug, auto_86_enabled')
    .eq('id', id)
    .maybeSingle()

  const oldTenant = oldTenantData as {
    domain: string | null
    slug?: string | null
    order_backend?: OrderBackendPreference | null
    convex_deployment_url?: string | null
    auto_86_enabled?: boolean | null
  } | null

  const parsed = tenantSchema.parse({ ...input, id })
  if (oldTenant) {
    // Counted with the service role: the caller's RLS view could hide orders.
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { refuseUnconfirmedBackendChange } = await import('@/lib/order-backend-change-guard')
    const refusal = await refuseUnconfirmedBackendChange({
      supabase: createAdminClient(),
      tenantId: id,
      current: oldTenant,
      input: parsed,
      confirmed: parsed.confirm_backend_change,
    })
    if (refusal) throw new Error(refusal)
  }
  if (await isSlugTaken(parsed.slug, id, ctx)) {
    throw new Error('Slug is already taken')
  }
  if (parsed.domain && (await isDomainTaken(parsed.domain, id, ctx))) {
    throw new Error('Domain is already taken')
  }

  // Clear old domain from cache
  if (oldTenant?.domain) {
    clearDomainCache(oldTenant.domain)
  }
  const updatePayload: TenantsUpdate & DeliveryFeeColumns & OutletTimingColumns & LoyverseColumns = {
    name: parsed.name,
    slug: parsed.slug,
    domain: parsed.domain ?? undefined,
    logo_url: parsed.logo_url || '',
    primary_color: parsed.primary_color,
    secondary_color: parsed.secondary_color,
    accent_color: parsed.accent_color ?? undefined,
    // Extended branding colors
    background_color: parsed.background_color ?? undefined,
    header_color: parsed.header_color ?? undefined,
    header_font_color: parsed.header_font_color ?? undefined,
    cards_color: parsed.cards_color ?? undefined,
    cards_border_color: parsed.cards_border_color ?? undefined,
    card_title_color: parsed.card_title_color ?? undefined,
    card_price_color: parsed.card_price_color ?? undefined,
    card_description_color: parsed.card_description_color ?? undefined,
    modal_background_color: parsed.modal_background_color ?? undefined,
    modal_title_color: parsed.modal_title_color ?? undefined,
    modal_price_color: parsed.modal_price_color ?? undefined,
    modal_description_color: parsed.modal_description_color ?? undefined,
    button_primary_color: parsed.button_primary_color ?? undefined,
    button_primary_text_color: parsed.button_primary_text_color ?? undefined,
    button_secondary_color: parsed.button_secondary_color ?? undefined,
    button_secondary_text_color: parsed.button_secondary_text_color ?? undefined,
    text_primary_color: parsed.text_primary_color ?? undefined,
    text_secondary_color: parsed.text_secondary_color ?? undefined,
    text_muted_color: parsed.text_muted_color ?? undefined,
    border_color: parsed.border_color ?? undefined,
    success_color: parsed.success_color ?? undefined,
    warning_color: parsed.warning_color ?? undefined,
    error_color: parsed.error_color ?? undefined,
    link_color: parsed.link_color ?? undefined,
    shadow_color: parsed.shadow_color ?? undefined,
    // Menu hero customization
    hero_title: parsed.hero_title ?? undefined,
    hero_description: parsed.hero_description ?? undefined,
    hero_title_color: parsed.hero_title_color ?? undefined,
    hero_description_color: parsed.hero_description_color ?? undefined,
    messenger_page_id: parsed.messenger_page_id,
    messenger_username: parsed.messenger_username ?? undefined,
    messenger_redirect_mode: parsed.messenger_redirect_mode ?? 'webhook',
    is_active: parsed.is_active,
    mapbox_enabled: parsed.mapbox_enabled,
    enable_order_management: parsed.enable_order_management,
    // Menu engineering
    menu_engineering_enabled: parsed.menu_engineering_enabled,
    hide_currency_symbol: parsed.hide_currency_symbol,
    checkout_upsell_enabled: parsed.checkout_upsell_enabled,
    bundles_enabled: parsed.bundles_enabled,
    pairing_rules_enabled: parsed.pairing_rules_enabled,
    modifier_groups_enabled: parsed.modifier_groups_enabled,
    // Inventory
    assistant_enabled: parsed.assistant_enabled,
    inventory_enabled: parsed.inventory_enabled,
    low_stock_alerts_enabled: parsed.low_stock_alerts_enabled,
    auto_86_enabled: parsed.auto_86_enabled,
    presell_enabled: parsed.presell_enabled,
    multi_branch_enabled: parsed.multi_branch_enabled,
    outlet_selection_timing: parsed.outlet_selection_timing,
    qr_handoff_enabled: parsed.qr_handoff_enabled ?? false,
    // Flash screen
    flash_screen_feature_enabled: parsed.flash_screen_feature_enabled ?? undefined,
    flash_screen_is_active: parsed.flash_screen_is_active ?? undefined,
    flash_screen_title: parsed.flash_screen_title ?? undefined,
    flash_screen_subtitle: parsed.flash_screen_subtitle ?? undefined,
    flash_screen_image_url: parsed.flash_screen_image_url ?? undefined,
    flash_screen_background_color: parsed.flash_screen_background_color ?? undefined,
    flash_screen_text_color: parsed.flash_screen_text_color ?? undefined,
    flash_screen_duration_ms: parsed.flash_screen_duration_ms ?? undefined,
    // Restaurant address
    restaurant_address: parsed.restaurant_address ?? undefined,
    restaurant_latitude: parsed.restaurant_latitude ?? undefined,
    restaurant_longitude: parsed.restaurant_longitude ?? undefined,
    // Distance-based delivery fee
    distance_delivery_enabled: parsed.distance_delivery_enabled,
    delivery_price_per_km: parsed.delivery_price_per_km ?? undefined,
    delivery_min_fee: parsed.delivery_min_fee ?? undefined,
    delivery_radius_km: parsed.delivery_radius_km ?? undefined,
    // Lalamove configuration
    lalamove_enabled: parsed.lalamove_enabled,
    lalamove_market: parsed.lalamove_market ?? undefined,
    lalamove_service_type: parsed.lalamove_service_type ?? undefined,
    lalamove_sandbox: parsed.lalamove_sandbox,
    lalamove_sender_phone: parsed.lalamove_sender_phone ?? undefined,
    // Loyverse configuration
    loyverse_enabled: parsed.loyverse_enabled,
    loyverse_store_id: parsed.loyverse_store_id ?? undefined,
    loyverse_payment_type_id: parsed.loyverse_payment_type_id ?? undefined,
    loyverse_push_mode: parsed.loyverse_push_mode,
    // Convex integration
    convex_deployment_url: parsed.convex_deployment_url ?? undefined,
    order_backend: orderBackendForSave(parsed.order_backend, {
      order_backend: oldTenant?.order_backend,
      convex_deployment_url: parsed.convex_deployment_url ?? null,
      convex_deploy_key: parsed.convex_deploy_key ?? null,
    }),
  }
  const { data, error } = await supabase
    .from('tenants')
    .update(updatePayload as unknown as never)
    .eq('id', id)
    .select('*')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Failed to update tenant')
  await upsertTenantSecrets(supabase, id, secretsPatchFromInput(parsed))

  // Clear new domain from cache (will be refreshed on next request)
  if (parsed.domain) {
    clearDomainCache(parsed.domain)
  }

  // Same reason as the superadmin form: the tenant row is Redis-cached for 30
  // minutes, so an MCP-driven change would otherwise sit invisible until the
  // TTL expired.
  const { invalidateTenantCache } = await import('@/lib/cache')
  await invalidateTenantCache(parsed.slug, id, oldTenant?.slug ?? null)

  // Auto-86 only ever ran on a stock movement, so switching it on hid nothing
  // until each dish's ingredients next moved.
  if (parsed.auto_86_enabled && !oldTenant?.auto_86_enabled) {
    const { recheckMenuAvailability } = await import('@/lib/inventory/stock-alerts-service')
    await recheckMenuAvailability(id)
  }

  return data as unknown as TenantRow
}

export async function deleteTenantSupabase(id: string): Promise<void> {
  const supabase = await createClient()

  // Get tenant domains before deleting to clear cache and detach from Vercel.
  // `*` because pending_domain is newer than the generated types.
  const { data: tenantData } = await supabase
    .from('tenants')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  const tenant = tenantData as TenantDomainColumns | null

  const { error } = await supabase
    .from('tenants')
    .delete()
    .eq('id', id)

  if (error) throw error

  // Clear domain from cache
  if (tenant?.domain) {
    clearDomainCache(tenant.domain)
  }
  await detachTenantDomains(tenant)
}

/**
 * The one store account a password-reset email may go to: an active store's
 * `admin` row whose login email matches, case-insensitively. Null when none
 * or more than one matches. Used only by the reset request service
 * (`src/lib/admin-password-reset/`), which never says which it was.
 */
export async function findStoreAdminAccountByEmail(email: string): Promise<StoreAdminAccount | null> {
  // The person asking is signed out, so no session client can read app_users.
  const { createAdminClient, ADMIN_QUERY_TIMEOUT_MS } = await import('@/lib/supabase/admin')
  const admin = createAdminClient({ timeoutMs: ADMIN_QUERY_TIMEOUT_MS })
  // `app_users.email` is the denormalized login email (kept in sync by the
  // account settings action). `ilike` without wildcards = case-insensitive
  // equality; escape the two LIKE wildcards so `a_b@x.com` cannot match `axb@x.com`.
  const pattern = email.replace(/[\\%_]/g, (c) => `\\${c}`)
  const { data, error } = await admin
    .from('app_users')
    .select('user_id, email, tenant_id, tenants!inner(slug, is_active)')
    .eq('role', 'admin')
    .ilike('email', pattern)
    .limit(2)
  if (error) throw new Error(error.message)

  const rows = (data ?? []) as unknown as Array<{
    user_id: string
    email: string | null
    tenant_id: string | null
    tenants: { slug: string; is_active: boolean } | null
  }>
  // Two rows for one address would be a data problem; refuse rather than guess whose store to send.
  if (rows.length !== 1) return null
  const row = rows[0]
  if (!row.email || !row.tenant_id || !row.tenants?.slug || !row.tenants.is_active) return null

  return { userId: row.user_id, email: row.email, tenantId: row.tenant_id, tenantSlug: row.tenants.slug }
}
