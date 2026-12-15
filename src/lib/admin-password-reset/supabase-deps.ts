/**
 * Production wiring for `requestAdminPasswordReset`: the store-account lookup
 * (service role, in tenants-service),
 * Supabase's recovery email, the shared rate limiter and Next's `after()`.
 *
 * Server-only. The service-role client never leaves this module.
 */

import 'server-only'
import { after } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { ADMIN_QUERY_TIMEOUT_MS } from '@/lib/supabase/admin'
import { findStoreAdminAccountByEmail } from '@/lib/tenants-service'
import { checkRateLimit } from '@/lib/distributed-rate-limit'
import { createTimedFetch } from '@/lib/supabase/timed-fetch'
import { createLogger } from '@/lib/logger'
import type { RequestResetDeps } from './request-reset'

const log = createLogger('[AdminPasswordReset]', 'DEBUG_ENTRY_POINTS')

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
    findStoreAdminByEmail: findStoreAdminAccountByEmail,
    sendRecoveryEmail,
    schedule: (work) => after(work),
    logError: (message, detail) => log.error(message, detail),
  }
}
