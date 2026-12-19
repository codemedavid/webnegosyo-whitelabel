import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Store logins that outlive their store account.
 *
 * Removing a store user deletes its `app_users` row, then tries to delete the
 * auth login. That second step can fail for good: deleting an auth user sets
 * `created_by`/`actor` columns to NULL, and append-only tables (loyalty program
 * versions, order status events, gov discount claims, shifts…) refuse the
 * UPDATE. Crust & Crumb's owner hit this on 2026-12-18 — the starter stamp card
 * version they created blocked the delete, the row was gone, and re-adding the
 * same email answered "A user with this email address has already been
 * registered" forever.
 *
 * A login with NO `app_users` row reaches nothing (every policy keys on that
 * row), so it is safe to hand back to whoever the console adds under that email.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = SupabaseClient<any, any, any>

/** Long enough to mean "never": GoTrue takes a Go duration. */
export const LOCKED_LOGIN_BAN = '876000h'

/** GoTrue's answer to createUser for an email that already has a login. */
export function isEmailTakenError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false
  if (error.code === 'email_exists') return true
  return /already (been )?registered/i.test(error.message ?? '')
}

/**
 * The auth user id for an email, or null. The admin API has no lookup by email
 * and its user list fails on the platform (rows with NULL token columns), so
 * this asks a service-role-only function (`20261218120000`).
 */
export async function findAuthUserIdByEmail(
  admin: AdminClient,
  email: string
): Promise<string | null> {
  const { data, error } = await admin.rpc('auth_user_id_by_email', { p_email: email })
  if (error) throw new Error(error.message)
  return typeof data === 'string' && data.length > 0 ? data : null
}

export type ReuseLoginResult =
  | { userId: string; error?: undefined }
  | { userId?: undefined; error: string }

/**
 * Give an existing login with no store account a new password (and lift any
 * lock left by a removal) so it can be attached to a store again.
 *
 * Refuses a login that still has an `app_users` row anywhere: that email signs
 * in to another store or the console, and changing its password would lock
 * that person out.
 */
export async function reuseDetachedLogin(
  admin: AdminClient,
  email: string,
  password: string
): Promise<ReuseLoginResult> {
  const userId = await findAuthUserIdByEmail(admin, email)
  if (!userId) {
    return { error: 'A user with this email address has already been registered' }
  }

  const { data: rows, error: rowsError } = await admin
    .from('app_users')
    .select('tenant_id')
    .eq('user_id', userId)
    .limit(1)
  if (rowsError) return { error: rowsError.message }
  if (rows && rows.length > 0) {
    return {
      error:
        'This email already signs in to another store or the console. Use a different email, or remove it there first.',
    }
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
    password,
    email_confirm: true,
    ban_duration: 'none',
  })
  if (updateError) return { error: updateError.message }

  return { userId }
}

/**
 * Delete a removed store user's login; when the database refuses (history
 * still points at it), lock it instead so the old password stops working.
 * Returns a warning for the console when the login could only be locked.
 */
export async function deleteOrLockLogin(
  admin: AdminClient,
  userId: string
): Promise<{ deleted: boolean; warning?: string }> {
  const { error: deleteError } = await admin.auth.admin.deleteUser(userId)
  if (!deleteError) return { deleted: true }

  console.error('Store login could not be deleted, locking it instead:', deleteError.message)
  const { error: banError } = await admin.auth.admin.updateUserById(userId, {
    ban_duration: LOCKED_LOGIN_BAN,
  })
  if (banError) {
    console.error('Store login could not be locked either:', banError.message)
    return {
      deleted: false,
      warning: 'Access removed, but the old login could not be locked. It no longer opens any store.',
    }
  }
  return { deleted: false }
}
