/**
 * Disposable QA stores on the shared platform Supabase.
 *
 *   npm run qa:store -- create --who david          # new store + 5 logins, printed once, saved in .stores/
 *   npm run qa:store -- list                        # QA stores on this machine (+ any qa- store in the DB)
 *   npm run qa:store -- info [slug]                 # logins + links again
 *   npm run qa:store -- reset [slug]                # destroy it and build a fresh one (new slug + logins)
 *   npm run qa:store -- destroy <slug>              # delete store, logins and every row it made
 *   npm run qa:store -- destroy --stale 7           # every qa- store older than 7 days
 *
 * Guarded: see lib.ts (`qa-` slug + `QA · ` name + every login @webnegosyo.test).
 */
import { createQaStore, destroyQaStore } from './build'
import {
  QA_NAME_PREFIX,
  QA_SLUG_PREFIX,
  currentManifest,
  listManifests,
  newQaSlug,
  readManifest,
  removeManifest,
  serviceClient,
  storeUrl,
  writeManifest,
  type QaManifest,
} from './lib'

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

function positional(): string | undefined {
  const args = process.argv.slice(3).filter((arg, i, all) => !arg.startsWith('--') && !(all[i - 1]?.startsWith('--')))
  return args[0]
}

export function printManifest(manifest: QaManifest) {
  const url = (path: string) => storeUrl(manifest.slug, path)
  console.log(`\n━━ ${manifest.name} ━━`)
  console.log(`slug       ${manifest.slug}`)
  console.log(`tenant     ${manifest.tenantId}`)
  console.log(`storefront ${url('/menu')}`)
  console.log(`admin      ${url('/admin')}   (login: ${url('/login')})`)
  console.log('\nLogins (also valid in the merchant app):')
  for (const account of manifest.accounts) {
    console.log(`  ${account.key.padEnd(8)} ${account.email.padEnd(48)} ${account.password}`)
    console.log(`  ${''.padEnd(8)} ↳ ${account.proves}`)
  }
  console.log('\nTry: vouchers QA10OFF · QA50PESO (₱300+) · QAHALFFRIES (one Fries) — combo "Inasal Meal Deal" ₱229 — Halo-Halo is sold out — Leche Flan has 3 left at Main Branch')
  console.log(`Dev server: PLATFORM_ROOT_DOMAIN=localhost:3100 npx next dev -p 3100  (or .claude/skills/verify-webnegosyo/bin/launch.sh)`)
}

async function create() {
  const who = flag('who') ?? process.env.USER ?? 'tester'
  const slug = newQaSlug(who)
  const db = serviceClient()
  const manifest = await createQaStore(db, { slug, who })
  const path = writeManifest(manifest)
  printManifest(manifest)
  console.log(`\nManifest (logins, ids): ${path}`)
}

/**
 * A fresh copy: destroy the old store, build a new one for the same tester.
 * The slug (and so the logins) change on purpose: storefront and tenant caches
 * are keyed by slug, and a rebuilt store under the old slug could be served
 * from a cache that still names the deleted tenant.
 */
async function reset() {
  const slug = positional() ?? currentManifest().slug
  const old = readManifest(slug)
  const db = serviceClient()
  console.log(`Replacing ${slug} with a fresh store for ${old.who}…`)
  await destroyQaStore(db, slug, old.accounts.map((account) => account.userId))
  removeManifest(slug)
  const manifest = await createQaStore(db, { slug: newQaSlug(old.who), who: old.who })
  writeManifest(manifest)
  printManifest(manifest)
}

async function destroy() {
  const db = serviceClient()
  const staleDays = flag('stale')
  if (staleDays) {
    const cutoff = new Date(Date.now() - Number(staleDays) * 86_400_000).toISOString()
    const { data, error } = await db.from('tenants').select('slug, name, created_at').like('slug', `${QA_SLUG_PREFIX}%`).like('name', `${QA_NAME_PREFIX}%`).lt('created_at', cutoff)
    if (error) throw new Error(error.message)
    console.log(`${data?.length ?? 0} QA store(s) older than ${staleDays} days`)
    for (const row of data ?? []) {
      const known = listManifests().find((manifest) => manifest.slug === row.slug)?.accounts.map((account) => account.userId) ?? []
      await destroyQaStore(db, row.slug as string, known)
      removeManifest(row.slug as string)
    }
    return
  }
  const slug = positional()
  if (!slug) throw new Error('destroy needs a slug (or --stale <days>)')
  const known = listManifests().find((manifest) => manifest.slug === slug)?.accounts.map((account) => account.userId) ?? []
  await destroyQaStore(db, slug, known)
  removeManifest(slug)
}

async function list() {
  const local = listManifests()
  const db = serviceClient()
  const { data, error } = await db.from('tenants').select('slug, name, created_at').like('slug', `${QA_SLUG_PREFIX}%`).like('name', `${QA_NAME_PREFIX}%`).order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  const mine = new Set(local.map((manifest) => manifest.slug))
  console.log('QA stores in the platform database:')
  for (const row of data ?? []) {
    const days = Math.floor((Date.now() - new Date(row.created_at as string).getTime()) / 86_400_000)
    console.log(`  ${(row.slug as string).padEnd(28)} ${String(row.name).padEnd(32)} ${days}d old ${mine.has(row.slug as string) ? '(logins on this machine)' : ''}`)
  }
  if (!data?.length) console.log('  (none)')
}

async function main() {
  const command = process.argv[2]
  if (command === 'create') return create()
  if (command === 'reset') return reset()
  if (command === 'destroy') return destroy()
  if (command === 'list') return list()
  if (command === 'info') return printManifest(positional() ? readManifest(positional()!) : currentManifest())
  console.log('usage: npm run qa:store -- create --who <you> | list | info [slug] | reset [slug] | destroy <slug> | destroy --stale <days>')
  process.exit(command ? 1 : 0)
}

main().catch((error) => {
  console.error(`\nqa:store failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
