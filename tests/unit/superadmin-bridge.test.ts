import {
  SUPERADMIN_BRIDGE_ACTIONS,
  extractBearerToken,
  isBridgeAction,
  validateBridgePayload,
} from '@/lib/superadmin/bridge'

describe('extractBearerToken', () => {
  it('reads the token from a Bearer header', () => {
    expect(extractBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi')
  })

  it('accepts a lowercase scheme', () => {
    expect(extractBearerToken('bearer abc')).toBe('abc')
  })

  it('ignores trailing whitespace around the token', () => {
    expect(extractBearerToken('Bearer   abc  ')).toBe('abc')
  })

  it('returns null when the header is missing', () => {
    expect(extractBearerToken(null)).toBeNull()
  })

  it('returns null for a non-Bearer scheme', () => {
    expect(extractBearerToken('Basic abc')).toBeNull()
  })

  it('returns null when the scheme has no token', () => {
    expect(extractBearerToken('Bearer')).toBeNull()
    expect(extractBearerToken('Bearer   ')).toBeNull()
  })

  it('does not treat the scheme word as a token', () => {
    expect(extractBearerToken('Bearer Bearer')).toBe('Bearer')
  })
})

describe('SUPERADMIN_BRIDGE_ACTIONS', () => {
  it('exposes exactly the wired operations', () => {
    // Anything added here becomes callable by a signed-in superadmin's app, so
    // a new name must be a deliberate change to this list.
    expect(Object.keys(SUPERADMIN_BRIDGE_ACTIONS).sort()).toEqual([
      'activity-report',
      'change-history',
      'collections',
      'convex-deploy',
      'invite-create',
      'invite-paid-customer',
      'invite-revoke',
      'invites-list',
      'lead-setup-link',
      'mark-paid',
      'mcp-key-create',
      'mcp-key-revoke',
      'mcp-keys-list',
      'paid-customers',
      'parse-menu',
      'payments',
      'receipt-link',
      'receipt-upload-url',
      'set-active',
      'set-billing-anchor',
      'set-limits',
      'set-paused',
      'set-price',
      'staff-create',
      'staff-list',
      'staff-remove',
      'staff-reset-password',
      'staff-set-owner',
      'tenant-create',
    ])
  })

  it('has no action that deletes a store', () => {
    // Deleting stays on the web console (JAD, 2026-12-15).
    expect(Object.keys(SUPERADMIN_BRIDGE_ACTIONS).some((name) => /delete/.test(name))).toBe(false)
  })

  it('declares the required fields for every action', () => {
    for (const action of Object.values(SUPERADMIN_BRIDGE_ACTIONS)) {
      expect(Array.isArray(action.requiredFields)).toBe(true)
    }
  })
})

describe('isBridgeAction', () => {
  it('accepts a registered action', () => {
    expect(isBridgeAction('convex-deploy')).toBe(true)
  })

  it('rejects an unregistered action', () => {
    expect(isBridgeAction('drop-tables')).toBe(false)
  })

  it('rejects a prototype property masquerading as an action', () => {
    // Object lookup without a guard would resolve these off Object.prototype.
    expect(isBridgeAction('constructor')).toBe(false)
    expect(isBridgeAction('__proto__')).toBe(false)
    expect(isBridgeAction('toString')).toBe(false)
  })
})

describe('validateBridgePayload', () => {
  it('accepts a payload carrying every required field', () => {
    expect(
      validateBridgePayload('convex-deploy', { tenantId: 't1' })
    ).toEqual({ ok: true })
  })

  it('names the missing field', () => {
    expect(validateBridgePayload('convex-deploy', {})).toMatchObject({
      ok: false,
      error: expect.stringMatching(/tenantId/),
    })
  })

  it('rejects a blank string as missing', () => {
    expect(validateBridgePayload('convex-deploy', { tenantId: '   ' }).ok).toBe(
      false
    )
  })

  it('rejects a non-object payload', () => {
    expect(validateBridgePayload('convex-deploy', null).ok).toBe(false)
    expect(validateBridgePayload('convex-deploy', 'tenant').ok).toBe(false)
  })

  it('rejects an unknown action outright', () => {
    expect(validateBridgePayload('drop-tables', {})).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unknown action/i),
    })
  })

  it('accepts an action that requires no fields', () => {
    expect(validateBridgePayload('mcp-keys-list', {})).toEqual({ ok: true })
  })

  it('treats false as present for a boolean switch', () => {
    expect(validateBridgePayload('set-paused', { tenantId: 't1', paused: false })).toEqual({ ok: true })
  })

  it('requires both tenant and user for a staff removal', () => {
    expect(validateBridgePayload('staff-remove', { tenantId: 't1' }).ok).toBe(
      false
    )
    expect(
      validateBridgePayload('staff-remove', { tenantId: 't1', userId: 'u1' })
    ).toEqual({ ok: true })
  })
})
