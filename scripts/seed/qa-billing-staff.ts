/**
 * QA console account for verifying "Who to ask" (/superadmin/subscriptions/collections).
 *
 *   npx tsx scripts/seed/qa-billing-staff.ts
 *
 * Idempotent. Creates (or keeps) a platform_staff account holding ONLY
 * subscriptions.view + subscriptions.edit — not a superadmin, so it can open
 * nothing else in the console. It has NO password: the only way in is a
 * service-role magic link (tests/e2e/admin-session.ts), the same as the
 * sample-demo admin. The address is on a domain we use for test accounts and
 * receives no mail.
 *
 * Remove it with: npx tsx scripts/seed/qa-billing-staff.ts --remove
 */
import { config as loadEnv } from 'dotenv'
import { createClient } from '@supabase/supabase-js'

loadEnv({ path: '.env.local' })

export const QA_BILLING_STAFF_EMAIL = 'qa-billing@sampledemowebnegosyo.com'
const PERMISSIONS = ['subscriptions.view', 'subscriptions.edit']

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !service) throw new Error('Supabase env missing (.env.local)')
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })

  // listUsers pages the whole auth table and can fail on a busy project;
  // generateLink (sends no email) resolves one existing address instead.
  const found = await admin.auth.admin.generateLink({ type: 'magiclink', email: QA_BILLING_STAFF_EMAIL })
  let user = found.error ? null : found.data.user

  if (process.argv.includes('--remove')) {
    if (!user) return console.log('qa-billing-staff: nothing to remove')
    await admin.from('app_users').delete().eq('user_id', user.id).eq('role', 'platform_staff')
    const { error } = await admin.auth.admin.deleteUser(user.id)
    if (error) throw new Error(error.message)
    return console.log('qa-billing-staff: removed')
  }

  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({ email: QA_BILLING_STAFF_EMAIL, email_confirm: true })
    if (error || !data.user) throw new Error(`createUser: ${error?.message}`)
    user = data.user
  }

  const { data: row, error: rowError } = await admin
    .from('app_users')
    .upsert(
      { user_id: user.id, role: 'platform_staff', tenant_id: null, is_owner: false, email: QA_BILLING_STAFF_EMAIL, display_name: 'QA billing', platform_permissions: PERMISSIONS },
      { onConflict: 'user_id' }
    )
    .select('user_id, role, tenant_id, platform_permissions')
    .single()
  if (rowError) throw new Error(`app_users: ${rowError.message}`)
  console.log('qa-billing-staff: ready', JSON.stringify({ role: row.role, tenant_id: row.tenant_id, platform_permissions: row.platform_permissions }))
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
