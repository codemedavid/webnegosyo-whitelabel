import { z } from 'zod'

// Lalamove markets the platform supports (country codes). Lalamove enforces the
// exact availability per city at quotation time; this list gates obvious typos.
export const LALAMOVE_MARKETS = ['PH', 'SG', 'HK', 'TH', 'TW', 'MY', 'VN'] as const

// Common Lalamove vehicle service types. Mirrors the superadmin form so both
// surfaces offer the same options. Availability per city is enforced by Lalamove.
export const LALAMOVE_SERVICE_TYPES = [
  'MOTORCYCLE',
  'SEDAN',
  'MPV',
  'VAN',
  'TRUCK330',
  'TRUCK550',
] as const

export type LalamoveMarket = (typeof LALAMOVE_MARKETS)[number]
export type LalamoveServiceType = (typeof LALAMOVE_SERVICE_TYPES)[number]

// Raw form input. Credential fields use blank-to-keep semantics: an empty string
// means "leave the stored value untouched" (the secret is never sent back to the
// client, so the field renders empty even when a secret exists).
export const lalamoveUpdateSchema = z
  .object({
    lalamove_enabled: z.boolean(),
    lalamove_market: z.string(),
    lalamove_service_type: z.string(),
    lalamove_sandbox: z.boolean(),
    lalamove_api_key: z.string(),
    lalamove_secret_key: z.string(),
    lalamove_sender_name: z.string(),
    lalamove_sender_phone: z.string(),
  })
  .superRefine((val, ctx) => {
    // Only validate the operational fields when the feature is actually on.
    if (!val.lalamove_enabled) return

    if (!LALAMOVE_MARKETS.includes(val.lalamove_market as LalamoveMarket)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lalamove_market'],
        message: 'Choose a supported Lalamove market',
      })
    }
    if (!LALAMOVE_SERVICE_TYPES.includes(val.lalamove_service_type as LalamoveServiceType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lalamove_service_type'],
        message: 'Choose a supported Lalamove service type',
      })
    }
    if (val.lalamove_sender_phone.trim() === '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lalamove_sender_phone'],
        message: 'Pickup contact phone is required when Lalamove delivery is enabled',
      })
    }
  })

export type LalamoveUpdateInput = z.infer<typeof lalamoveUpdateSchema>

// What we actually persist. Credential keys are optional so we can omit them
// (blank-to-keep) instead of overwriting stored secrets with empty strings.
export interface LalamovePersistence {
  lalamove_enabled: boolean
  lalamove_market?: string
  lalamove_service_type?: string
  lalamove_sandbox: boolean
  lalamove_api_key?: string
  lalamove_secret_key?: string
  lalamove_sender_name: string | null
  lalamove_sender_phone: string | null
}

// Whether the tenant already has credentials stored (so we can require them on
// first enable but allow blank-to-keep afterwards).
export interface ExistingLalamoveCredentials {
  hasApiKey: boolean
  hasSecretKey: boolean
}

type BuildResult = { payload: LalamovePersistence } | { error: string }

// Convert a form input + existing-credential context into the DB update payload,
// or an error message. Pure (no I/O) so it is unit-testable.
export function buildLalamoveUpdate(
  input: LalamoveUpdateInput,
  existing: ExistingLalamoveCredentials
): BuildResult {
  const parsed = lalamoveUpdateSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid Lalamove settings' }
  }
  const val = parsed.data

  const apiKey = val.lalamove_api_key.trim()
  const secretKey = val.lalamove_secret_key.trim()

  // When enabling, the tenant must end up with both credentials: either provided
  // now or already stored. Blank + nothing stored is a misconfiguration.
  if (val.lalamove_enabled) {
    if (apiKey === '' && !existing.hasApiKey) {
      return { error: 'Lalamove API key is required to enable delivery' }
    }
    if (secretKey === '' && !existing.hasSecretKey) {
      return { error: 'Lalamove secret key is required to enable delivery' }
    }
  }

  const payload: LalamovePersistence = {
    lalamove_enabled: val.lalamove_enabled,
    lalamove_sandbox: val.lalamove_sandbox,
    lalamove_sender_name: emptyToNull(val.lalamove_sender_name),
    lalamove_sender_phone: emptyToNull(val.lalamove_sender_phone),
  }

  // Operational fields only matter when enabled; persist them when provided.
  if (val.lalamove_market.trim() !== '') payload.lalamove_market = val.lalamove_market.trim()
  if (val.lalamove_service_type.trim() !== '') {
    payload.lalamove_service_type = val.lalamove_service_type.trim()
  }

  // Blank-to-keep: only include credentials when the admin actually typed one.
  if (apiKey !== '') payload.lalamove_api_key = apiKey
  if (secretKey !== '') payload.lalamove_secret_key = secretKey

  return { payload }
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}
