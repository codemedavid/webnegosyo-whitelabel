/**
 * Pure decisions behind the store admin login page: how it is branded, which
 * notice it shows, and where an already-signed-in visitor goes instead.
 */

import { getContrastColor, isValidHexColor } from '@/lib/branding-utils'
import { canAccessStoreAdmin, type StoreAccessHolder } from '@/lib/platform-staff/permissions'
import { resolveTenantLoginRedirect } from '@/lib/login-redirect'

export interface LoginBrandingSource {
  name?: string | null
  slug: string
  logo_url?: string | null
  brand_color?: string | null
  primary_color?: string | null
}

export interface LoginBranding {
  storeName: string
  logoUrl: string | null
  /** First letter for the badge when there is no logo. */
  initial: string
  /** Button and accent colour, always a 6-digit hex. */
  accent: string
  /** Black or white, whichever reads on `accent`. */
  accentText: string
}

const FALLBACK_ACCENT = '#111111'

function expandHex(color: string): string {
  const hex = color.replace('#', '')
  return hex.length === 3 ? `#${hex.split('').map((c) => c + c).join('')}` : `#${hex}`
}

function storeNameFrom(source: LoginBrandingSource): string {
  const name = source.name?.trim()
  if (name) return name
  return source.slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Only an https logo is shown; anything else falls back to the store's initial. */
function safeLogoUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

export function resolveLoginBranding(source: LoginBrandingSource): LoginBranding {
  const candidate = [source.brand_color, source.primary_color].find(
    (c): c is string => typeof c === 'string' && isValidHexColor(c.trim()),
  )
  const accent = expandHex((candidate ?? FALLBACK_ACCENT).trim()).toLowerCase()
  const storeName = storeNameFrom(source)
  return {
    storeName,
    logoUrl: safeLogoUrl(source.logo_url),
    initial: storeName.charAt(0).toUpperCase() || 'S',
    accent,
    accentText: getContrastColor(accent),
  }
}

export interface LoginSearchParams {
  redirect?: string
  error?: string
  unauthorized?: string
}

/**
 * The middleware sends a signed-in account that may not open this store to
 * `?unauthorized=1`; the admin layout sends it to `?error=unauthorized`. Both
 * mean the same thing and both show the notice. (Before this, only the second
 * did, so most refused visitors saw a bare form and no reason.)
 */
export function isUnauthorizedNotice(search: LoginSearchParams): boolean {
  return search.unauthorized === '1' || search.error === 'unauthorized'
}

/**
 * Where to send a visitor who opens the login page while already signed in to
 * an account that may open this store, or null to show the form. Refused
 * accounts always see the form (and the notice), so they can switch account.
 */
export function signedInLoginRedirect(
  appUser: StoreAccessHolder | null | undefined,
  tenant: { id: string; slug: string },
  search: LoginSearchParams,
): string | null {
  if (isUnauthorizedNotice(search)) return null
  if (!canAccessStoreAdmin(appUser, tenant.id, 'view')) return null
  // Only the path is kept, so any fixed origin gives the same answer as the real one.
  return resolveTenantLoginRedirect(search.redirect, tenant.slug, 'https://login.invalid')
}
