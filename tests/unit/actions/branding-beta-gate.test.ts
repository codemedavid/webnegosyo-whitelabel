/**
 * saveBrandingAction is the gate on beta designs. The Studio hides them from
 * stores outside the beta, but a stale tab or a direct post bypasses that, so
 * the action must refuse a newly chosen beta design itself, before writing.
 *
 * It must NOT refuse a beta design the store already has: the Studio publishes
 * every field, so a store a superadmin moved onto a beta design would
 * otherwise be unable to save anything.
 */

import { describe, test, expect, jest, beforeEach } from '@jest/globals'

let callerRole = 'admin'
let tenantRow: Record<string, unknown> | null = null
let tenantReadError: { message: string } | null = null

const writeBranding = jest.fn(async () => ({ success: true }))

jest.mock('@/lib/admin-service', () => ({
  verifyTenantPermission: async () => ({ userRole: { role: callerRole, tenant_id: 'tenant-1' } }),
}))

jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => {
      const result = { data: tenantRow, error: tenantReadError }
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => result,
      }
      return chain
    },
  }),
}))

jest.mock('@/lib/cache', () => ({ invalidateTenantCache: async () => undefined }))
jest.mock('next/cache', () => ({ revalidatePath: () => undefined }))

jest.mock('@/lib/branding-service', () => ({
  writeBrandingWithClient: (...args: unknown[]) => writeBranding(...(args as [])),
}))

const CORE = { primary_color: '#111111', secondary_color: '#222222' }

async function save(branding: Record<string, unknown>, ctx?: unknown) {
  // Imported lazily: next/jest leaves static imports ahead of jest.mock.
  const { saveBrandingAction } = await import('@/app/actions/branding')
  return saveBrandingAction('tenant-1', 'demo', { ...CORE, ...branding } as never, ctx as never)
}

beforeEach(() => {
  callerRole = 'admin'
  tenantRow = { beta_designs_enabled: false, storefront_pack: 'legacy', checkout_template: 'classic', mobile_overrides: {} }
  tenantReadError = null
  writeBranding.mockClear()
})

describe('saveBrandingAction beta designs', () => {
  test('refuses a store outside the beta that newly picks BiteSpeed', async () => {
    const result = await save({ storefront_pack: 'bitespeed' })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/beta/i)
    expect(writeBranding).not.toHaveBeenCalled()
  })

  test('refuses the BiteSpeed checkout design picked as a phone-only override', async () => {
    const result = await save({ mobile_overrides: { checkout_template: 'bitespeed' } })

    expect(result.success).toBe(false)
    expect(writeBranding).not.toHaveBeenCalled()
  })

  test('lets a store in the beta pick BiteSpeed', async () => {
    tenantRow = { ...tenantRow, beta_designs_enabled: true }

    const result = await save({ storefront_pack: 'bitespeed' })

    expect(result.success).toBe(true)
    expect(writeBranding).toHaveBeenCalledTimes(1)
  })

  test('lets a superadmin pick BiteSpeed for any store', async () => {
    callerRole = 'superadmin'

    const result = await save({ storefront_pack: 'bitespeed' })

    expect(result.success).toBe(true)
    expect(writeBranding).toHaveBeenCalledTimes(1)
  })

  test('lets the superadmin MCP surface pick BiteSpeed', async () => {
    const result = await save({ storefront_pack: 'bitespeed' }, { client: {} })

    expect(result.success).toBe(true)
  })

  test('keeps saving for a store already on BiteSpeed that is not in the beta', async () => {
    tenantRow = { ...tenantRow, storefront_pack: 'bitespeed' }

    const result = await save({ storefront_pack: 'bitespeed', accent_color: '#ff0000' })

    expect(result.success).toBe(true)
    expect(writeBranding).toHaveBeenCalledTimes(1)
  })

  test('refuses rather than guesses when the store cannot be read', async () => {
    tenantRow = null
    tenantReadError = { message: 'boom' }

    const result = await save({ storefront_pack: 'bitespeed' })

    expect(result.success).toBe(false)
    expect(writeBranding).not.toHaveBeenCalled()
  })

  test('does not read the store for a save with no beta design in it', async () => {
    tenantRow = null
    tenantReadError = { message: 'boom' }

    const result = await save({ storefront_pack: 'legacy', checkout_template: 'modern' })

    expect(result.success).toBe(true)
  })
})
