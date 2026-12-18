/**
 * Re-adding a store login whose earlier removal could not delete it.
 *
 * Crust & Crumb, 2026-12-18: removing the owner deleted its `app_users` row,
 * but deleting the auth login was refused ("loyalty_program_versions is
 * immutable" — their starter stamp card points at it). The error was ignored,
 * and adding the same email again answered "already been registered" forever.
 */

const mockRevalidatePath = jest.fn()
jest.mock('next/cache', () => ({ revalidatePath: (path: string) => mockRevalidatePath(path) }))

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const LEFTOVER_ID = '33333333-3333-4333-8333-333333333333'
const EMAIL = 'admin@crustcrumb.com'

interface Scenario {
  /** `app_users` rows the leftover login still has (anywhere). */
  leftoverRows?: unknown[]
  /** What `auth.admin.deleteUser` answers. */
  deleteError?: { message: string } | null
  /** Rows the removal's delete returns. */
  removedRows?: unknown[]
}

function loadActions(scenario: Scenario = {}) {
  const inserts: unknown[] = []
  const admin = {
    createUser: jest.fn(async () => ({
      data: { user: null },
      error: { message: 'A user with this email address has already been registered', code: 'email_exists' },
    })),
    updateUserById: jest.fn(async () => ({ data: {}, error: null })),
    deleteUser: jest.fn(async () => ({ error: scenario.deleteError ?? null })),
    getUserById: jest.fn(async () => ({ data: { user: null } })),
  }

  function from(table: string) {
    let mode: 'select' | 'insert' | 'delete' = 'select'
    const builder = {
      select: () => builder,
      insert: (row: unknown) => {
        mode = 'insert'
        inserts.push({ table, row })
        return builder
      },
      delete: () => {
        mode = 'delete'
        return builder
      },
      eq: () => builder,
      limit: () => builder,
      then: (resolve: (value: unknown) => unknown) => {
        if (mode === 'insert') return resolve({ data: null, error: null })
        if (mode === 'delete') return resolve({ data: scenario.removedRows ?? [], error: null })
        // Ownership check (no owner yet) and the leftover-login lookup share this read.
        return resolve({ data: scenario.leftoverRows ?? [], error: null })
      },
    }
    return builder
  }

  const rpc = jest.fn(async (fn: string, args: { p_email: string }) => ({
    data: fn === 'auth_user_id_by_email' && args.p_email === EMAIL ? LEFTOVER_ID : null,
    error: null,
  }))

  jest.resetModules()
  jest.doMock('@/lib/supabase/admin', () => ({
    createAdminClient: () => ({ from, rpc, auth: { admin } }),
  }))
  const caller = { user: { id: 'superadmin_1' }, appUser: { role: 'superadmin' } }
  class PlatformAccessError extends Error {}
  jest.doMock('@/lib/platform-staff/guard', () => ({
    PlatformAccessError,
    requirePlatformPermission: async () => caller,
    requireFullSuperadmin: async () => caller,
  }))

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const actions = require('@/actions/users') as typeof import('@/actions/users')
  return { actions, admin, inserts, rpc }
}

describe('createTenantUser with an email that already has a login', () => {
  it('reuses a login with no store account: new password, lock lifted, attached to the store', async () => {
    const { actions, admin, inserts } = loadActions()

    const result = await actions.createTenantUser({
      email: EMAIL,
      password: 'new-password-1',
      tenant_id: TENANT_ID,
      is_owner: true,
    })

    expect(result).toMatchObject({ success: true, user: { user_id: LEFTOVER_ID, is_owner: true } })
    expect(admin.updateUserById).toHaveBeenCalledWith(LEFTOVER_ID, {
      password: 'new-password-1',
      email_confirm: true,
      ban_duration: 'none',
    })
    expect(inserts).toEqual([
      {
        table: 'app_users',
        row: expect.objectContaining({ user_id: LEFTOVER_ID, tenant_id: TENANT_ID, is_owner: true }),
      },
    ])
    expect(admin.deleteUser).not.toHaveBeenCalled()
  })

  it('refuses a login that still belongs to a store or the console, and leaves its password alone', async () => {
    const { actions, admin, inserts } = loadActions({ leftoverRows: [{ tenant_id: 'other-store' }] })

    const result = await actions.createTenantUser({
      email: EMAIL,
      password: 'new-password-1',
      tenant_id: TENANT_ID,
    })

    expect(result.error).toMatch(/already signs in to another store/)
    expect(admin.updateUserById).not.toHaveBeenCalled()
    expect(inserts).toHaveLength(0)
  })
})

describe('removeTenantUser when the login cannot be deleted', () => {
  it('locks the login instead of leaving its password working', async () => {
    const { actions, admin } = loadActions({
      removedRows: [{ user_id: LEFTOVER_ID }],
      deleteError: { message: 'loyalty_program_versions is immutable: write a new version instead' },
    })

    const result = await actions.removeTenantUser(LEFTOVER_ID, TENANT_ID)

    expect(result).toEqual({ success: true })
    expect(admin.updateUserById).toHaveBeenCalledWith(LEFTOVER_ID, { ban_duration: '876000h' })
  })

  it('does not lock a login that was deleted', async () => {
    const { actions, admin } = loadActions({ removedRows: [{ user_id: LEFTOVER_ID }] })

    await actions.removeTenantUser(LEFTOVER_ID, TENANT_ID)

    expect(admin.deleteUser).toHaveBeenCalledWith(LEFTOVER_ID)
    expect(admin.updateUserById).not.toHaveBeenCalled()
  })
})

export {}
