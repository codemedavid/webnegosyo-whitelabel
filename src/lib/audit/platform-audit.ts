/**
 * The platform audit trail: who changed a client's billing or standing.
 *
 * The payment ledger already says who recorded each payment. Everything else a
 * super admin can do to a client's money or access (pause, price, due day,
 * allowances, switching the store off) used to leave no trace, so a dispute
 * ("I never paused them") had nothing to settle it. Each such action writes one
 * row here after it succeeds.
 *
 * Best effort by design: the change has already happened when this runs, and
 * failing the caller's request would only make them retry an action that went
 * through. A failed write is logged loudly instead. Security review: if the
 * trail must be guaranteed, move these writes into the same transaction (an
 * RPC) as the change.
 */

import { getRequestBearerToken } from '@/lib/supabase/bearer-session'

export type PlatformAuditAction =
  | 'subscription.pause'
  | 'subscription.resume'
  | 'subscription.price'
  | 'subscription.billing_anchor'
  | 'subscription.mark_paid'
  | 'tenant.limits'
  | 'tenant.active'
  | 'tenant.create'
  | 'onboarding.setup_link'

export interface PlatformAuditEntry {
  actorId: string | null
  tenantId: string | null
  action: PlatformAuditAction
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

/** Structural subset of the service-role client this needs (testable with a fake). */
export interface AuditClient {
  from(table: 'platform_audit_log'): {
    insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>
  }
}

/** 'app' when the request came through the mobile bridge's bearer token, else 'web'. */
export function auditSource(): 'app' | 'web' {
  return getRequestBearerToken() ? 'app' : 'web'
}

export function toAuditRow(entry: PlatformAuditEntry, source: string): Record<string, unknown> {
  return {
    actor_id: entry.actorId,
    tenant_id: entry.tenantId,
    action: entry.action,
    before: entry.before ?? null,
    after: entry.after ?? null,
    source,
  }
}

/** Never throws. Returns whether the row was written. */
export async function recordPlatformAudit(
  client: AuditClient,
  entry: PlatformAuditEntry,
  source: string = auditSource()
): Promise<boolean> {
  try {
    const { error } = await client.from('platform_audit_log').insert(toAuditRow(entry, source))
    if (error) {
      console.error('[platform-audit] write failed', entry.action, error.message)
      return false
    }
    return true
  } catch (error) {
    console.error('[platform-audit] write threw', entry.action, error instanceof Error ? error.message : error)
    return false
  }
}
