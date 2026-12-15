/**
 * QA seed for the admin login and password reset (staging or local ONLY).
 *
 *   npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts --dry-run                 # print the plan only
 *   npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts                           # write (idempotent)
 *   npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts --teardown                # delete everything it made
 *   npx ts-node -P scripts/tsconfig.json -r ./scripts/register-paths.js scripts/seed/admin-login-qa.ts --recovery-link=cafeOwner # print a reset link for one account
 *
 * Creates two fake stores (QA Login Cafe with Makati and Cebu branches, and
 * QA Login Bistro) and the accounts in tests/seeders/admin-login.ts. Every
 * address is on webnegosyo.test, which can never receive mail.
 *
 * Accounts get a random password nobody knows. Set QA_LOGIN_PASSWORD in the
 * environment to give them all a known one instead (it is never printed).
 * `--recovery-link` asks Supabase for a recovery token without sending mail
 * and prints the confirm URL the email would carry, so QA can walk the reset
 * flow without an inbox. That URL signs in: keep it in your terminal, never
 * paste it into a chat or ticket.
 *
 * Refuses to run unless NEXT_PUBLIC_SUPABASE_URL is the staging project
 * (whitelabel-staging) or a local Supabase. The live project is refused by name.
 */
import { randomBytes } from 'crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { buildRecoveryRedirectUrl } from '@/lib/admin-password-reset/policy'

import { SEED_ACCOUNTS, SEED_STORES, type SeedAccount } from '../../tests/seeders/admin-login'
import { serviceClient } from './sample-demo-qa-lib'

const STAGING_REF = 'yhfhuyznlogetfvalfpy'
const LIVE_REF = 'tjcmkstsuhqdwkfdrxan'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'])

const args = process.argv.slice(2)
const isDryRun = args.includes('--dry-run')
const isTeardown = args.includes('--teardown')
const recoveryFor = args.find((a) => a.startsWith('--recovery-link='))?.split('=')[1]

/** Only staging or a local stack. Exported for the guard's unit test. */
export function seedTargetProblem(rawUrl: string | undefined): string | null {
  if (!rawUrl) return 'NEXT_PUBLIC_SUPABASE_URL is not set'
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return 'NEXT_PUBLIC_SUPABASE_URL is not a URL'
  }
  if (url.hostname.includes(LIVE_REF)) return 'Refusing: this is the live Whitelabel project'
  if (LOCAL_HOSTS.has(url.hostname)) return null
  if (url.hostname === `${STAGING_REF}.supabase.co`) return null
  return `Refusing: ${url.hostname} is not whitelabel-staging or a local Supabase`
}

const stores = [SEED_STORES.cafe, SEED_STORES.bistro]
const accounts: SeedAccount[] = Object.values(SEED_ACCOUNTS)
/** Auth needs an address even for the legacy row whose app_users.email is empty. */
const authEmailOf = (a: SeedAccount) => a.email ?? `legacy+${a.key.toLowerCase()}@webnegosyo.test`

function tenantRows() {
  return stores.map((s) => ({
    id: s.id,
    slug: s.slug,
    name: s.name,
    logo_url: s.logo_url,
    primary_color: s.primary_color,
    brand_color: s.brand_color,
    is_active: true,
  }))
}

function outletRows() {
  const { makati, cebu } = SEED_STORES.cafe.branches
  return [makati, cebu].map((b, i) => ({
    id: b.id,
    tenant_id: SEED_STORES.cafe.id,
    name: `QA ${b.name}`,
    slug: `qa-${b.slug}`,
    is_active: true,
    sort_order: i,
  }))
}

function appUserRows() {
  return accounts.map((a) => ({
    user_id: a.userId,
    role: a.role,
    tenant_id: a.tenantId,
    email: a.email,
    is_owner: a.isOwner,
    permissions: a.permissions,
    outlet_id: a.outletId,
    platform_permissions: a.platformPermissions ?? null,
  }))
}

function printPlan() {
  console.log(isTeardown ? 'Teardown plan:' : 'Seed plan:')
  for (const s of stores) console.log(`  store   ${s.slug} (${s.name})`)
  for (const o of outletRows()) console.log(`  branch  ${o.slug} -> ${o.tenant_id === SEED_STORES.cafe.id ? 'qa-login-cafe' : '?'}`)
  for (const a of accounts) {
    const where = a.tenantSlug ? `${a.tenantSlug}${a.outletId ? ' (Makati only)' : ''}` : 'platform'
    console.log(`  account ${authEmailOf(a)}  ${a.role}${a.isOwner ? ' owner' : ''}  ${where}${a.email ? '' : '  [app_users.email empty]'}`)
  }
}

async function upsertAuthUser(db: SupabaseClient, account: SeedAccount, password: string) {
  const email = authEmailOf(account)
  const existing = await db.auth.admin.getUserById(account.userId)
  if (existing.data.user) {
    const { error } = await db.auth.admin.updateUserById(account.userId, { email, password, email_confirm: true })
    if (error) throw new Error(`auth update ${email}: ${error.message}`)
    return 'updated'
  }
  const { error } = await db.auth.admin.createUser({ id: account.userId, email, password, email_confirm: true })
  if (error) throw new Error(`auth create ${email}: ${error.message}`)
  return 'created'
}

async function seed(db: SupabaseClient) {
  const tenants = await db.from('tenants').upsert(tenantRows(), { onConflict: 'id' }).select('id')
  if (tenants.error) throw new Error(`tenants: ${tenants.error.message}`)
  console.log(`  ✓ tenants: ${tenants.data.length}`)

  const outlets = await db.from('outlets').upsert(outletRows(), { onConflict: 'id' }).select('id')
  if (outlets.error) throw new Error(`outlets: ${outlets.error.message}`)
  console.log(`  ✓ outlets: ${outlets.data.length}`)

  const shared = process.env.QA_LOGIN_PASSWORD
  for (const a of accounts) {
    const password = shared && shared.length >= 8 ? shared : randomBytes(24).toString('base64url')
    console.log(`  ✓ auth ${authEmailOf(a)}: ${await upsertAuthUser(db, a, password)}`)
  }

  const users = await db.from('app_users').upsert(appUserRows(), { onConflict: 'user_id' }).select('user_id')
  if (users.error) throw new Error(`app_users: ${users.error.message}`)
  console.log(`  ✓ app_users: ${users.data.length}`)
  console.log(shared ? 'Accounts use QA_LOGIN_PASSWORD.' : 'Accounts have random passwords: use --recovery-link to set one.')
}

async function teardown(db: SupabaseClient) {
  for (const a of accounts) {
    const { error } = await db.auth.admin.deleteUser(a.userId)
    if (error && !/not found/i.test(error.message)) throw new Error(`auth delete ${authEmailOf(a)}: ${error.message}`)
    console.log(`  ✓ auth ${authEmailOf(a)}: deleted`)
  }
  // app_users rows go with their auth user (ON DELETE CASCADE); outlets go with their tenant.
  const ids = stores.map((s) => s.id)
  const { data, error } = await db.from('tenants').delete().in('id', ids).select('id')
  if (error) throw new Error(`tenants: ${error.message}`)
  console.log(`  ✓ tenants: deleted ${data.length}`)
}

async function printRecoveryLink(db: SupabaseClient, key: string) {
  const account = accounts.find((a) => a.key === key)
  if (!account?.tenantSlug) throw new Error(`No store account named "${key}". Try: ${accounts.filter((a) => a.tenantSlug).map((a) => a.key).join(', ')}`)
  const origin = process.env.QA_APP_ORIGIN ?? 'http://localhost:3000'
  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email: authEmailOf(account) })
  if (error || !data.properties?.hashed_token) throw new Error(`generateLink: ${error?.message ?? 'no token'}`)
  const url = new URL(buildRecoveryRedirectUrl(origin, account.tenantSlug))
  url.searchParams.set('token_hash', data.properties.hashed_token)
  url.searchParams.set('type', 'recovery')
  console.log(`Reset link for ${authEmailOf(account)} (single use, keep it out of chats):\n${url.toString()}`)
}

async function main() {
  const db = serviceClient()
  const problem = seedTargetProblem(process.env.NEXT_PUBLIC_SUPABASE_URL)
  if (problem) throw new Error(problem)

  if (recoveryFor) return printRecoveryLink(db, recoveryFor)
  printPlan()
  if (isDryRun) return console.log('Dry run: nothing written.')
  await (isTeardown ? teardown(db) : seed(db))
  console.log('Done.')
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
