// Contract for the superadmin API bridge (`/api/superadmin/[action]`).
//
// The mobile console reads plain rows from Supabase under the superadmin's own
// RLS grant. Everything else goes through this bridge, which runs the SAME
// server actions the web console runs, as the app's signed-in user:
//
//   - operations needing the service-role key or a server-side secret
//     (Convex deploys, MCP keys, staff logins, receipt storage, set-up links)
//   - every change to a client's money or standing (pause, price, due day,
//     allowances, payments, switching a store off), so each one passes the web's
//     validation and lands in the platform change history
//   - reports the web computes server-side (collections, activity)
//
// Pure request-shaping only: the action allowlist and payload validation;
// bearer extraction is reused from lib/mcp-auth rather than duplicated.
// Authentication, authorization and the actual work happen in the route
// handler, which re-verifies the caller's role server-side.

// Same parsing the MCP endpoint already uses — one bearer extractor, not two.
export { extractBearerToken } from '@/lib/mcp-auth'

export interface BridgeAction {
  /** Payload keys that must be present and non-blank. */
  requiredFields: readonly string[]
  /** Human-readable summary, surfaced in the route's error messages. */
  description: string
}

export const SUPERADMIN_BRIDGE_ACTIONS: Record<string, BridgeAction> = {
  'convex-deploy': {
    requiredFields: ['tenantId'],
    description: 'Deploy the Convex schema to a tenant\'s deployment',
  },
  'mcp-keys-list': {
    requiredFields: [],
    description: 'List MCP API keys',
  },
  'mcp-key-create': {
    requiredFields: ['label'],
    description: 'Mint a new MCP API key',
  },
  'mcp-key-revoke': {
    requiredFields: ['id'],
    description: 'Revoke an MCP API key',
  },
  'staff-list': {
    requiredFields: ['tenantId'],
    description: 'List a tenant\'s admin logins',
  },
  'staff-create': {
    requiredFields: ['tenantId', 'email', 'password'],
    description: 'Create an admin login for a tenant',
  },
  'staff-remove': {
    requiredFields: ['tenantId', 'userId'],
    description: 'Remove an admin login from a tenant',
  },
  'staff-reset-password': {
    requiredFields: ['tenantId', 'userId', 'password'],
    description: 'Reset a tenant login\'s password',
  },
  'staff-set-owner': {
    requiredFields: ['tenantId', 'userId'],
    description: 'Make a login the tenant\'s owner',
  },
  'parse-menu': {
    requiredFields: ['text'],
    description: 'Parse raw menu text into structured categories and items',
  },
  'collections': {
    requiredFields: [],
    description: 'Clients with a payment due, filtered by due date and days overdue',
  },
  'payments': {
    requiredFields: ['tenantId'],
    description: 'A tenant\'s recorded payments',
  },
  'mark-paid': {
    requiredFields: ['tenantId'],
    description: 'Record a payment and extend access',
  },
  'receipt-upload-url': {
    requiredFields: ['tenantId', 'contentType'],
    description: 'A one-time upload link for a payment receipt photo',
  },
  'receipt-link': {
    requiredFields: ['paymentId'],
    description: 'A short-lived link to a payment\'s receipt photo',
  },
  'change-history': {
    requiredFields: ['tenantId'],
    description: 'A tenant\'s billing and standing change history',
  },
  'set-paused': {
    requiredFields: ['tenantId', 'paused'],
    description: 'Pause or resume a tenant\'s subscription',
  },
  'set-price': {
    requiredFields: ['tenantId', 'monthlyPricePhp'],
    description: 'Set a tenant\'s monthly price',
  },
  'set-billing-anchor': {
    requiredFields: ['tenantId'],
    description: 'Set or clear a tenant\'s billing due day',
  },
  'set-limits': {
    requiredFields: ['tenantId'],
    description: 'Set a tenant\'s branch and staff allowances',
  },
  'set-active': {
    requiredFields: ['tenantId', 'isActive'],
    description: 'Switch a store on or off',
  },
  'tenant-create': {
    requiredFields: ['name', 'slug'],
    description: 'Create a store',
  },
  'activity-report': {
    requiredFields: [],
    description: 'Every store\'s order activity over a time frame',
  },
  'invites-list': {
    requiredFields: [],
    description: 'List sign-up links',
  },
  'invite-create': {
    requiredFields: ['label', 'payment_term', 'expires_in_days'],
    description: 'Create a sign-up link',
  },
  'invite-revoke': {
    requiredFields: ['id'],
    description: 'Turn off a sign-up link',
  },
  'paid-customers': {
    requiredFields: [],
    description: 'Paid customers, newest first, to send a set-up link to',
  },
  'lead-setup-link': {
    requiredFields: ['leadId'],
    description: 'A fresh set-up link for a paid lead',
  },
  'invite-paid-customer': {
    requiredFields: ['name', 'email', 'phone', 'business_name', 'payment_term'],
    description: 'Save a customer who paid outside the funnel and make their set-up link',
  },
}

/**
 * Whether the name is a registered action. Uses a own-property check so
 * inherited members ('constructor', '__proto__', 'toString') cannot resolve to
 * a truthy "action" and reach the dispatcher.
 */
export function isBridgeAction(action: string): boolean {
  return Object.prototype.hasOwnProperty.call(SUPERADMIN_BRIDGE_ACTIONS, action)
}

export type BridgeValidation = { ok: true } | { ok: false; error: string }

function isBlank(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  )
}

export function validateBridgePayload(
  action: string,
  payload: unknown
): BridgeValidation {
  if (!isBridgeAction(action)) {
    return { ok: false, error: `Unknown action: ${action}` }
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }

  const body = payload as Record<string, unknown>
  const missing = SUPERADMIN_BRIDGE_ACTIONS[action].requiredFields.filter(
    (field) => isBlank(body[field])
  )

  if (missing.length > 0) {
    return { ok: false, error: `Missing required field(s): ${missing.join(', ')}` }
  }

  return { ok: true }
}
