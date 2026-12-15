/**
 * Production wiring for `requestAdminPasswordReset`: the service-role lookup,
 * Supabase's recovery email, the shared rate limiter and Next's `after()`.
 *
 * Server-only. The service-role client never leaves this module.
 */

import 'server-only'
import { after } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createAdminClient, ADMIN_QUERY_TIMEOUT_MS } from '@/lib/supabase/admin'
import { checkRateLimit } from '@/lib/distributed-rate-limit'
import { createTimedFetch } from '@/lib/supabase/timed-fetch'
import { createLogger } from '@/lib/logger'
import type { RequestResetDeps, StoreAdminAccount } from './request-reset'

const log = createLogger('[AdminPasswordReset]', 'DEBUG_ENTRY_POINTS')

async function findStoreAdminByEmail(email: string): Promise<StoreAdminAccount | null> {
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

/**
 * Supabase's own recovery email. The client is anonymous and keeps nothing:
 * the link carries a token hash (see the email template note in
 * docs/plans/2026-12-15-admin-login-improvements.md), so no PKCE verifier has
 * to survive in the requesting browser, and the link works on any device.
 */
async function sendRecoveryEmail(email: string, redirectTo: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) throw new Error('Supabase URL or anon key is not configured')

  const client = createSupabaseClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
    global: { fetch: createTimedFetch(ADMIN_QUERY_TIMEOUT_MS) },
  })
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo })
  if (error) throw new Error(`${error.status ?? ''} ${error.message}`.trim())
}

export function createRequestResetDeps(): RequestResetDeps {
  return {
    rateLimit: async (key, options) => {
      const result = await checkRateLimit(key, options)
      return { allowed: result.allowed, retryAfterSec: result.retryAfterSec }
    },
    findStoreAdminByEmail,
    sendRecoveryEmail,
    schedule: (work) => after(work),
    logError: (message, detail) => log.error(message, detail),
  }
}
