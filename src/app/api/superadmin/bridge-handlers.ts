import 'server-only'

// Handlers for the superadmin API bridge (`/api/superadmin/[action]`).
//
// Each handler shapes the app's JSON into the arguments of the server action
// the web console already uses, and calls it. The route runs these inside
// `withRequestBearer`, so `createClient()` acts as the app's signed-in user and
// every action re-checks the caller's platform permission itself: the bridge
// adds no new authority, it only gives the app the web's front door.
//
// Contract with the route: a handler returns the action's own result. The
// route turns a result carrying `error` (or `success: false`) into a 400.

import { z } from 'zod'
import {
  createReceiptUploadAction,
  getCollectionsAction,
  getPaymentReceiptLinkAction,
  listTenantAuditAction,
  listTenantPaymentsAction,
  markTenantPaidAction,
  setTenantBillingAnchorAction,
  setTenantMonthlyPriceAction,
  setTenantPausedAction,
  updateTenantLimitsAction,
} from '@/app/actions/subscriptions'
import {
  createOnboardingInviteAction,
  listOnboardingInvitesAction,
  revokeOnboardingInviteAction,
} from '@/app/actions/onboarding-invites'
import { fetchCheckoutLeads, invitePaidCustomer, issueLeadSetupLink } from '@/app/actions/checkout-leads'
import { createTenantAction, setTenantActiveAction } from '@/actions/tenants'
import { createTenantUser, getTenantUsers, removeTenantUser, setTenantOwner } from '@/actions/users'
import { resetStaffPasswordAction } from '@/app/actions/staff'
import { deployConvexToTenantAction } from '@/app/actions/convex'
import { createMcpKeyAction, listMcpKeysAction, revokeMcpKeyAction } from '@/app/actions/mcp-keys'
import { resolveActivityWindow } from '@/lib/activity/activity-window'
import { getTenantActivity } from '@/lib/activity/tenant-activity-server'
import { createClient } from '@/lib/supabase/server'

export type BridgeHandler = (payload: Record<string, unknown>) => Promise<unknown>

/** A payload that passed the allowlist's presence check but not its shape. */
export class BridgePayloadError extends Error {}

function parse<T extends z.ZodTypeAny>(schema: T, payload: unknown): z.infer<T> {
  const result = schema.safeParse(payload)
  if (!result.success) {
    const issue = result.error.issues[0]
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    throw new BridgePayloadError(`${where}${issue?.message ?? 'Invalid request'}`)
  }
  return result.data
}

const uuid = z.string().uuid()
const tenantOnly = z.object({ tenantId: uuid })
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')

/**
 * A store made from the app starts with neutral colours; its owner's set-up
 * wizard or the web console sets the real branding later.
 */
const NEW_STORE_DEFAULT_PRIMARY = '#111827'
const NEW_STORE_DEFAULT_SECONDARY = '#f97316'

/**
 * The tenant id createTenantAction made. It ends in `redirect()` (a
 * NEXT_REDIRECT throw) on success, which means nothing to the app, so the new
 * row is read back by its slug instead.
 */
/** Reads as the calling super admin (the route runs handlers inside withRequestBearer). */
async function tenantIdBySlug(slug: string): Promise<string | null> {
  const supabase = await createClient()
  const { data } = await supabase.from('tenants').select('id').eq('slug', slug).maybeSingle()
  return (data as { id: string } | null)?.id ?? null
}

function isNextRedirect(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'digest' in error &&
    String((error as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')
  )
}

export const SUPERADMIN_BRIDGE_HANDLERS: Record<string, BridgeHandler> = {
  // ---- Subscriptions and collections ----
  collections: async (payload) => getCollectionsAction(payload),

  payments: async (payload) => listTenantPaymentsAction(parse(tenantOnly, payload).tenantId),

  'mark-paid': async (payload) => {
    const input = parse(
      z.object({
        tenantId: uuid,
        amountPhp: z.number().positive().max(1_000_000).optional(),
        periodMonths: z.number().int().min(1).max(24).optional(),
        method: z.string().trim().max(60).optional(),
        reference: z.string().trim().max(120).optional(),
        note: z.string().trim().max(1000).optional(),
        receiptPath: z.string().max(200).nullable().optional(),
      }),
      payload
    )
    return markTenantPaidAction(input)
  },

  'receipt-upload-url': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, contentType: z.string().max(40) }), payload)
    return createReceiptUploadAction(input.tenantId, input.contentType)
  },

  'receipt-link': async (payload) =>
    getPaymentReceiptLinkAction(parse(z.object({ paymentId: uuid }), payload).paymentId),

  'change-history': async (payload) => listTenantAuditAction(parse(tenantOnly, payload).tenantId),

  'set-paused': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, paused: z.boolean() }), payload)
    return setTenantPausedAction(input.tenantId, input.paused)
  },

  'set-price': async (payload) => {
    const input = parse(
      z.object({ tenantId: uuid, monthlyPricePhp: z.number().int().min(0).max(1_000_000) }),
      payload
    )
    return setTenantMonthlyPriceAction(input.tenantId, input.monthlyPricePhp)
  },

  'set-billing-anchor': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, anchorDate: dayKey.nullable() }), payload)
    return setTenantBillingAnchorAction(input.tenantId, input.anchorDate)
  },

  'set-limits': async (payload) => {
    const input = parse(
      z.object({
        tenantId: uuid,
        maxOutlets: z.number().int().min(1).max(500).optional(),
        maxStaffPerBranch: z.number().int().min(1).max(500).optional(),
      }),
      payload
    )
    return updateTenantLimitsAction(input.tenantId, {
      maxOutlets: input.maxOutlets,
      maxStaffPerBranch: input.maxStaffPerBranch,
    })
  },

  // ---- Stores ----
  'set-active': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, isActive: z.boolean() }), payload)
    return setTenantActiveAction(input.tenantId, input.isActive)
  },

  'tenant-create': async (payload) => {
    const input = parse(
      z.object({
        name: z.string().trim().min(2).max(120),
        slug: z.string().trim().toLowerCase().min(2).max(60).regex(/^[a-z0-9-]+$/, 'Use letters, numbers and dashes'),
      }),
      payload
    )
    try {
      const result = await createTenantAction({
        name: input.name,
        slug: input.slug,
        primary_color: NEW_STORE_DEFAULT_PRIMARY,
        secondary_color: NEW_STORE_DEFAULT_SECONDARY,
      } as Parameters<typeof createTenantAction>[0])
      // Only a refusal returns; success redirects.
      return result ?? { error: 'The store could not be created.' }
    } catch (error) {
      if (!isNextRedirect(error)) throw error
      const tenantId = await tenantIdBySlug(input.slug)
      return tenantId ? { tenantId, slug: input.slug } : { error: 'The store was created but could not be read back.' }
    }
  },

  'activity-report': async (payload) => {
    const input = parse(
      z.object({
        range: z.enum(['today', '7d', '30d', '90d']).optional(),
        from: dayKey.optional(),
        to: dayKey.optional(),
      }),
      payload
    )
    const window = resolveActivityWindow(input, new Date().toISOString())
    const report = await getTenantActivity({ startMs: window.startMs, endMs: window.endMs })
    return { window, ...report }
  },

  'convex-deploy': async (payload) => deployConvexToTenantAction(parse(tenantOnly, payload).tenantId),

  // ---- Sign-up and set-up links ----
  'invites-list': async () => listOnboardingInvitesAction(),
  'invite-create': async (payload) => createOnboardingInviteAction(payload),
  'invite-revoke': async (payload) => revokeOnboardingInviteAction(parse(z.object({ id: uuid }), payload).id),
  'paid-customers': async (payload) => {
    const input = parse(
      z.object({ search: z.string().trim().max(80).optional(), page: z.number().int().min(1).max(500).optional() }),
      payload
    )
    const result = await fetchCheckoutLeads({ status: 'paid', search: input.search, page: input.page })
    if (result.error) return { error: 'Could not load the paid customers.' }
    // Only what the list shows: not the payment method row or the proof.
    return {
      count: result.count,
      customers: result.data.map((lead) => ({
        id: lead.id,
        name: lead.name,
        businessName: lead.business_name,
        email: lead.email,
        phone: lead.phone,
        paymentTerm: lead.payment_term,
        createdAt: lead.created_at,
      })),
    }
  },
  'lead-setup-link': async (payload) => issueLeadSetupLink(parse(z.object({ leadId: uuid }), payload).leadId),
  'invite-paid-customer': async (payload) => invitePaidCustomer(payload),

  // ---- Store logins ----
  'staff-list': async (payload) => ({ users: await getTenantUsers(parse(tenantOnly, payload).tenantId) }),

  'staff-create': async (payload) => {
    const input = parse(
      z.object({
        tenantId: uuid,
        email: z.string().trim().toLowerCase().email(),
        password: z.string().min(8).max(128),
        isOwner: z.boolean().optional(),
      }),
      payload
    )
    return createTenantUser({
      tenant_id: input.tenantId,
      email: input.email,
      password: input.password,
      is_owner: input.isOwner,
    })
  },

  'staff-remove': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, userId: uuid }), payload)
    return removeTenantUser(input.userId, input.tenantId)
  },

  'staff-reset-password': async (payload) => {
    const input = parse(
      z.object({ tenantId: uuid, userId: uuid, password: z.string().min(8).max(128) }),
      payload
    )
    return resetStaffPasswordAction(input.tenantId, input.userId, input.password)
  },

  'staff-set-owner': async (payload) => {
    const input = parse(z.object({ tenantId: uuid, userId: uuid }), payload)
    return setTenantOwner({ tenant_id: input.tenantId, user_id: input.userId })
  },

  // ---- MCP keys ----
  'mcp-keys-list': async () => ({ keys: await listMcpKeysAction() }),
  'mcp-key-create': async (payload) =>
    createMcpKeyAction(parse(z.object({ label: z.string() }), payload).label),
  'mcp-key-revoke': async (payload) => revokeMcpKeyAction(parse(z.object({ id: uuid }), payload).id),
}

/**
 * The handler for an allowlisted action, or null when it is not wired yet.
 * Own-property lookup, same reason as isBridgeAction.
 */
export function getBridgeHandler(action: string): BridgeHandler | null {
  return Object.prototype.hasOwnProperty.call(SUPERADMIN_BRIDGE_HANDLERS, action)
    ? SUPERADMIN_BRIDGE_HANDLERS[action]
    : null
}

/** Turn an action's own result into the bridge's envelope. */
export function toBridgeResponse(result: unknown): { ok: true; data: unknown } | { ok: false; error: string } {
  if (result && typeof result === 'object') {
    const record = result as Record<string, unknown>
    if (record.success === false || (typeof record.error === 'string' && record.error.length > 0)) {
      return { ok: false, error: typeof record.error === 'string' && record.error ? record.error : 'The request failed.' }
    }
  }
  // Most actions answer `{ success: true, data }`: hand the app the data, not
  // the wrapper. Anything else is passed through as it is.
  if (result && typeof result === 'object' && (result as Record<string, unknown>).success === true && 'data' in (result as object)) {
    return { ok: true, data: (result as { data: unknown }).data }
  }
  return { ok: true, data: result }
}
