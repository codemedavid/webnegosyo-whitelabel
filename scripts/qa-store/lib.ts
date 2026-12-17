/**
 * Shared pieces of the disposable QA store seeder (`npm run qa:store`).
 *
 * A QA store is a REAL store on the shared platform Supabase, built through the
 * same writers onboarding and the MCP use, so it looks and behaves like a store
 * a merchant set up. It is disposable, and every write/destroy is guarded:
 *
 *   - slug starts with `qa-`
 *   - name starts with `QA · `
 *   - the owner login ends with `@webnegosyo.test` (a reserved test domain that
 *     never receives mail)
 *
 * `assertQaStore` refuses a store that fails ANY of the three, so neither a
 * typo nor a stale manifest can touch a real merchant's store.
 *
 * Logins and ids live in a machine-local manifest
 * (`scripts/qa-store/.stores/<slug>.json`, gitignored). Passwords are random
 * per store and never leave this machine.
 */
import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { join } from 'path'

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import type { Database } from '@/types/database'

export const QA_SLUG_PREFIX = 'qa-'
export const QA_NAME_PREFIX = 'QA · '
export const QA_EMAIL_DOMAIN = 'webnegosyo.test'
export const QA_PORT = process.env.QA_PORT ?? '3100'
export const STORES_DIR = join(__dirname, '.stores')

export type AdminClient = SupabaseClient<Database>

// ── Environment + clients ───────────────────────────────────────────────────

export function loadEnvFile(path = join(process.cwd(), '.env.local')): void {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (!match || process.env[match[1]] !== undefined) continue
    process.env[match[1]] = match[2].replace(/^"(.*)"$/, '$1')
  }
}

export function serviceClient(): AdminClient {
  loadEnvFile()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing (.env.local)')
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

/** A client signed in AS one of the store's accounts (RLS applies), for "as the real role" reads. */
export async function signedInClient(email: string, password: string): Promise<AdminClient> {
  loadEnvFile()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anon) throw new Error('NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY missing (.env.local)')
  const client = createClient<Database>(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`sign-in as ${email} failed: ${error.message}`)
  return client
}

// ── Identity ────────────────────────────────────────────────────────────────

/** `qa-<who>-<mmdd>-<4 chars>`: unique per run, never a fixed slug. */
export function newQaSlug(who: string, now = new Date(), rand: (n: number) => Buffer = randomBytes): string {
  const cleanWho = who.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'tester'
  const mmdd = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const tail = rand(4).toString('hex').slice(0, 4)
  return `${QA_SLUG_PREFIX}${cleanWho}-${mmdd}-${tail}`
}

export function qaEmail(role: string, slug: string): string {
  return `${role}+${slug}@${QA_EMAIL_DOMAIN}`
}

export function isQaEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.toLowerCase().endsWith(`@${QA_EMAIL_DOMAIN}`)
}

/** A stable UUID per (store, key): a re-run of `reset` updates the same rows. */
export function qid(slug: string, key: string): string {
  const hex = createHash('sha256').update(`QA-STORE:${slug}:${key}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** Clearly fake guest numbers: +63 900 000 0xxx (no network uses 0900). */
export function fakePhone(n: number): string {
  return `+639000000${String(n).padStart(3, '0')}`
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
export function newPassword(rand: (n: number) => Buffer = randomBytes): string {
  const buf = rand(14)
  let out = 'Qa-'
  for (let i = 0; i < 14; i += 1) out += PASSWORD_ALPHABET[buf[i] % PASSWORD_ALPHABET.length]
  return out
}

/** Deterministic 0..1 sequence per store, so history looks random but re-runs are identical. */
export function seededRandom(seed: string): () => number {
  let state = parseInt(createHash('sha256').update(seed).digest('hex').slice(0, 8), 16) || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) % 1_000_000) / 1_000_000
  }
}

// ── Guard ───────────────────────────────────────────────────────────────────

export interface QaTenantRow {
  id: string
  slug: string
  name: string
  order_backend: string | null
  created_at: string
}

export interface GuardVerdict {
  ok: boolean
  reason: string
}

/** Pure: the three-part identity check every write and destroy runs first. */
export function judgeQaStore(tenant: Pick<QaTenantRow, 'slug' | 'name'> | null, ownerEmails: readonly (string | null)[]): GuardVerdict {
  if (!tenant) return { ok: false, reason: 'store not found' }
  if (!tenant.slug.startsWith(QA_SLUG_PREFIX)) return { ok: false, reason: `slug "${tenant.slug}" does not start with "${QA_SLUG_PREFIX}"` }
  if (!tenant.name.startsWith(QA_NAME_PREFIX)) return { ok: false, reason: `name "${tenant.name}" does not start with "${QA_NAME_PREFIX}"` }
  if (ownerEmails.length === 0) return { ok: false, reason: 'store has no owner login' }
  const foreign = ownerEmails.filter((email) => !isQaEmail(email))
  if (foreign.length) return { ok: false, reason: `store has a login outside @${QA_EMAIL_DOMAIN}` }
  return { ok: true, reason: 'qa store' }
}

export async function readQaTenant(db: AdminClient, slug: string): Promise<{ tenant: QaTenantRow | null; emails: (string | null)[] }> {
  const { data, error } = await db.from('tenants').select('id, slug, name, order_backend, created_at').eq('slug', slug).maybeSingle()
  if (error) throw new Error(`tenant lookup: ${error.message}`)
  if (!data) return { tenant: null, emails: [] }
  const tenant = data as unknown as QaTenantRow
  const { data: users, error: usersError } = await db.from('app_users').select('email').eq('tenant_id', tenant.id)
  if (usersError) throw new Error(`app_users lookup: ${usersError.message}`)
  return { tenant, emails: (users ?? []).map((row) => (row as { email: string | null }).email) }
}

/** Throws unless `slug` is a QA store by all three tests. Every login on it must be a test login too. */
export async function assertQaStore(db: AdminClient, slug: string): Promise<QaTenantRow> {
  const { tenant, emails } = await readQaTenant(db, slug)
  const verdict = judgeQaStore(tenant, emails)
  if (!verdict.ok || !tenant) throw new Error(`Refusing "${slug}": ${verdict.reason}`)
  return tenant
}

export function assertRows(label: string, rows: unknown[] | null, expected: number): void {
  const count = rows?.length ?? 0
  if (count !== expected) throw new Error(`${label}: expected ${expected} row(s), got ${count}`)
  console.log(`  ✓ ${label}: ${count}`)
}

export function must<T>(label: string, result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  if (result.data === null) throw new Error(`${label}: no data`)
  return result.data
}

// ── Manifest ────────────────────────────────────────────────────────────────

export interface QaAccount {
  key: 'owner' | 'manager' | 'cashier' | 'kitchen' | 'branch'
  label: string
  email: string
  password: string
  userId: string
  permissions: string[] | null
  outletId: string | null
  /** What this login is for, in one line (printed with the credentials). */
  proves: string
}

export interface QaManifest {
  version: 1
  slug: string
  tenantId: string
  name: string
  who: string
  createdAt: string
  baseUrl: string
  accounts: QaAccount[]
  outlets: { a: string; b: string }
  orderTypes: Record<string, string>
  paymentMethods: Record<string, string>
  categories: Record<string, string>
  /** Dish name → id. */
  items: Record<string, string>
  vouchers: Record<string, string>
  ingredients: Record<string, string>
  bundleId: string | null
  loyaltyProgramId: string | null
  historyOrderIds: string[]
}

export function manifestPath(slug: string): string {
  return join(STORES_DIR, `${slug}.json`)
}

export function writeManifest(manifest: QaManifest): string {
  mkdirSync(STORES_DIR, { recursive: true })
  const path = manifestPath(manifest.slug)
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  return path
}

export function readManifest(slug: string): QaManifest {
  const path = manifestPath(slug)
  if (!existsSync(path)) throw new Error(`No manifest for ${slug} (${path}). It was created on another machine or already destroyed.`)
  return JSON.parse(readFileSync(path, 'utf8')) as QaManifest
}

export function listManifests(): QaManifest[] {
  if (!existsSync(STORES_DIR)) return []
  return readdirSync(STORES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(STORES_DIR, file), 'utf8')) as QaManifest)
}

export function removeManifest(slug: string): void {
  const path = manifestPath(slug)
  if (existsSync(path)) unlinkSync(path)
}

/** The newest manifest, for commands run without a slug (`QA_STORE` env wins). */
export function currentManifest(): QaManifest {
  const wanted = process.env.QA_STORE
  if (wanted) return readManifest(wanted)
  const all = listManifests().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (!all.length) throw new Error('No QA store on this machine. Run: npm run qa:store -- create --who <you>')
  return all[0]
}

export function storeUrl(slug: string, path = ''): string {
  return `http://${slug}.localhost:${QA_PORT}${path}`
}
