import { create } from 'zustand'
import { supabase } from '../lib/supabase'
import { signOutThisDevice } from '../lib/sign-out'

interface AuthState {
  isLoading: boolean
  isAuthenticated: boolean
  userId: string | null
  tenantId: string | null
  tenantSlug: string | null
  tenantName: string | null
  convexUrl: string | null
  /** Staff permission snapshot (null permissions = full access). */
  role: string | null
  isOwner: boolean
  permissions: string[] | null
  /** Branch this account is confined to; null = the whole store. */
  outletId: string | null
  /** That branch's name, for the sale's display snapshot; null when unknown. */
  outletName: string | null
  /**
   * True while the session came from an offline cache written by an app
   * version that did not record the branch. Until an online lookup fills it in,
   * the Orders screen shows nothing rather than every branch's orders.
   */
  branchUnknown: boolean
  error: string | null
  login: (email: string, password: string) => Promise<void>
  restore: () => Promise<void>
  logout: () => Promise<void>
}

// A refusal is authoritative; only an unreachable lookup permits cached access.
function isUnreachable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { message?: unknown; name?: unknown; code?: unknown }
  if (typeof value.code === 'string' && value.code) return false
  if (value.name === 'AuthRetryableFetchError' || value.name === 'AbortError') return true
  return typeof value.message === 'string' &&
    /failed to fetch|network request failed|fetch failed|network error|load failed|timed out/i.test(value.message)
}

async function resolveTenant(userId: string): Promise<{
  tenantId: string
  tenantSlug: string
  tenantName: string
  convexUrl: string | null
  role: string | null
  isOwner: boolean
  permissions: string[] | null
  outletId: string | null
  outletName: string | null
}> {
  const { data: appUser, error: appUserError } = await supabase
    .from('app_users')
    .select('tenant_id, role, is_owner, permissions, outlet_id')
    .eq('user_id', userId)
    .in('role', ['admin', 'superadmin'])
    .single()

  if (appUserError || !appUser) {
    throw appUserError ?? new Error('This account is not a merchant admin.')
  }

  const { data: tenant, error: tenantError } = await supabase
    .from('tenants')
    .select('id, slug, name, convex_deployment_url')
    .eq('id', appUser.tenant_id)
    .single()

  if (tenantError || !tenant) {
    throw tenantError ?? new Error('Could not load your store. Please try again.')
  }

  const outletId = ((appUser as { outlet_id?: string | null }).outlet_id as string | null) ?? null

  // The account column is the boundary; the outlets row only supplies a label,
  // so a failed lookup costs the name, never the confinement.
  let outletName: string | null = null
  if (outletId) {
    const { data: outlet } = await supabase.from('outlets').select('name').eq('id', outletId).maybeSingle()
    outletName = ((outlet as { name?: string | null } | null)?.name as string | null) ?? null
  }

  return {
    tenantId: tenant.id as string,
    tenantSlug: tenant.slug as string,
    tenantName: tenant.name as string,
    convexUrl: (tenant.convex_deployment_url as string | null) ?? null,
    role: (appUser.role as string | null) ?? null,
    isOwner: Boolean((appUser as { is_owner?: boolean }).is_owner),
    permissions:
      ((appUser as { permissions?: string[] | null }).permissions as string[] | null) ?? null,
    outletId,
    outletName,
  }
}

/** Store-wide accounts are never confined, so a missing branch field changes nothing for them. */
function cacheLacksBranch(cached: { role?: string | null; isOwner?: boolean; outletId?: string | null }): boolean {
  if (cached.role === 'superadmin' || cached.isOwner) return false
  return !('outletId' in cached) || cached.outletId === undefined
}

let branchRetryListener: (() => void) | null = null

export const useAuthStore = create<AuthState>((set) => ({
  isLoading: true,
  isAuthenticated: false,
  userId: null,
  tenantId: null,
  tenantSlug: null,
  tenantName: null,
  convexUrl: null,
  role: null,
  isOwner: false,
  permissions: null,
  outletId: null,
  outletName: null,
  branchUnknown: false,
  error: null,

  login: async (email, password) => {
    set({ isLoading: true, error: null })
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (error || !data.user) {
        throw new Error(error?.message ?? 'Invalid email or password.')
      }
      const tenant = await resolveTenant(data.user.id)
      // Cache the resolved tenant so the POS can open offline on next launch.
      window.api
        .setPosTenant({ userId: data.user.id, ...tenant, updatedAt: Date.now() })
        .catch(() => undefined)
      set({
        isLoading: false,
        isAuthenticated: true,
        userId: data.user.id,
        ...tenant,
        branchUnknown: false,
        error: null,
      })
    } catch (err) {
      await signOutThisDevice(supabase).catch(() => undefined)
      set({
        isLoading: false,
        isAuthenticated: false,
        error: err instanceof Error ? err.message : 'Login failed.',
      })
    }
  },

  restore: async () => {
    // getSession() reads the persisted session from disk, so it succeeds offline.
    const { data } = await supabase.auth.getSession()
    const user = data.session?.user
    if (!user) {
      set({ isLoading: false })
      return
    }
    try {
      const tenant = await resolveTenant(user.id)
      // Refresh the offline cache while we have a connection.
      window.api
        .setPosTenant({ userId: user.id, ...tenant, updatedAt: Date.now() })
        .catch(() => undefined)
      set({ isLoading: false, isAuthenticated: true, userId: user.id, ...tenant, branchUnknown: false })
    } catch (error) {
      if (!isUnreachable(error)) {
        set({ isLoading: false, isAuthenticated: false, tenantId: null, convexUrl: null })
        return
      }
      // Offline / network error: fall back to the cached tenant from the last online login.
      const cached = await window.api.getPosTenant().catch(() => null)
      if (cached && cached.userId === user.id) {
        set({
          isLoading: false,
          isAuthenticated: true,
          userId: user.id,
          tenantId: cached.tenantId,
          tenantSlug: cached.tenantSlug,
          tenantName: cached.tenantName,
          convexUrl: cached.convexUrl,
          role: cached.role ?? null,
          isOwner: cached.isOwner ?? false,
          permissions: cached.permissions ?? null,
          outletId: cached.outletId ?? null,
          outletName: cached.outletName ?? null,
          branchUnknown: cacheLacksBranch(cached),
        })
        // A cache from before the branch was recorded cannot say which branch
        // this account belongs to: look it up again as soon as we are online.
        if (cacheLacksBranch(cached) && typeof window.addEventListener === 'function' && !branchRetryListener) {
          branchRetryListener = () => {
            if (branchRetryListener) window.removeEventListener('online', branchRetryListener)
            branchRetryListener = null
            void useAuthStore.getState().restore()
          }
          window.addEventListener('online', branchRetryListener)
        }
        return
      }
      set({ isLoading: false, isAuthenticated: false })
    }
  },

  logout: async () => {
    await signOutThisDevice(supabase).catch(() => undefined)
    set({
      isLoading: false,
      isAuthenticated: false,
      userId: null,
      tenantId: null,
      tenantSlug: null,
      tenantName: null,
      convexUrl: null,
      role: null,
      isOwner: false,
      permissions: null,
      outletId: null,
      outletName: null,
      branchUnknown: false,
      error: null,
    })
  },
}))
