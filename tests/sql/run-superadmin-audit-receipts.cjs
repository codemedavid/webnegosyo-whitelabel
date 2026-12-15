// Super admin client management (20261215120000_superadmin_audit_receipts_setup_expiry.sql),
// pinned in an isolated PostgreSQL (PGlite) as the role that really runs each query.
//
//   platform_audit_log   service role only: anon and signed-in users (store
//                        owners AND superadmins) can neither read nor write it,
//                        so a store cannot read or forge the change history.
//   receipt_path         only `<uuid>/<uuid>.(jpg|png|webp)`, never a path that
//                        climbs out of a folder or names another file type.
//   subscription-receipts the bucket is private, 5 MB, photos only.
//   token_expires_at     nullable, so links issued before the deploy still work.
//   The migration is safe to run twice.
//
// Stubs keep only the columns the migration touches.
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { installPlatformAuth, as, asAnon, reset, readMigration } = require('./lib/platform-auth.cjs')

const MIGRATION = '20261215120000_superadmin_audit_receipts_setup_expiry.sql'
const TENANT = 'aaaaaaaa-0000-4000-8000-000000000001'
const SUPER = '00000000-0000-4000-8000-000000000001'
const OWNER = '00000000-0000-4000-8000-000000000002'
const FILE = 'cccccccc-0000-4000-8000-000000000001'

const STUB_SCHEMA = `
  create table tenants (id uuid primary key);
  create table subscription_payments (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references tenants(id) on delete cascade,
    amount_php numeric not null default 0
  );
  create table store_onboardings (id uuid primary key default gen_random_uuid(), status text not null);
  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
  );
`

let checks = 0
function check(condition, message) {
  assert.ok(condition, message)
  checks += 1
}

async function refused(db, sql, params, code, message) {
  try {
    await db.query(sql, params)
  } catch (error) {
    assert.equal(error.code, code, `${message}: expected ${code}, got ${error.code} (${error.message})`)
    checks += 1
    return
  }
  assert.fail(`${message}: the statement went through`)
}

async function admin(db, sql, params = []) {
  await reset(db)
  return (await db.query(sql, params)).rows
}

async function checkAuditLog(db) {
  await admin(db, 'insert into auth.users (id) values ($1), ($2)', [SUPER, OWNER])
  await admin(db, 'insert into tenants (id) values ($1)', [TENANT])

  await as(db, 'service_role', null)
  await db.query(
    `insert into platform_audit_log (actor_id, tenant_id, action, before, after, source)
     values ($1, $2, 'subscription.pause', '{"status":"active"}', '{"status":"paused"}', 'app')`,
    [SUPER, TENANT]
  )
  check((await db.query('select count(*)::int as n from platform_audit_log')).rows[0].n === 1, 'service role writes the log')

  for (const [role, uid] of [['authenticated', OWNER], ['authenticated', SUPER]]) {
    await as(db, role, uid)
    await refused(db, 'select * from platform_audit_log', [], '42501', `${role} ${uid} reads the log`)
    await refused(
      db,
      "insert into platform_audit_log (actor_id, tenant_id, action) values ($1, $2, 'tenant.active')",
      [uid, TENANT],
      '42501',
      `${role} ${uid} forges a log row`
    )
    await refused(db, 'delete from platform_audit_log', [], '42501', `${role} ${uid} wipes the log`)
  }
  await asAnon(db)
  await refused(db, 'select * from platform_audit_log', [], '42501', 'anon reads the log')

  await as(db, 'service_role', null)
  await refused(
    db,
    "insert into platform_audit_log (action, source) values ('subscription.price', 'Web; drop')",
    [],
    '23514',
    'a source that is not a short lowercase word'
  )
  await refused(db, "insert into platform_audit_log (action) values ('')", [], '23514', 'an empty action')

  // Deleting a store keeps its history, unlinked.
  await admin(db, 'delete from tenants where id = $1', [TENANT])
  const rows = await admin(db, 'select tenant_id from platform_audit_log')
  check(rows.length === 1 && rows[0].tenant_id === null, 'a deleted store keeps its change history')
  await admin(db, 'insert into tenants (id) values ($1)', [TENANT])
}

async function checkReceiptPath(db) {
  const insert = 'insert into subscription_payments (tenant_id, receipt_path) values ($1, $2)'
  await admin(db, insert, [TENANT, null])
  await admin(db, insert, [TENANT, `${TENANT}/${FILE}.jpg`])
  check(true, 'a payment with no receipt, and one with a photo, both save')
  for (const bad of [
    `${TENANT}/../${FILE}.jpg`,
    `${TENANT}/${FILE}.html`,
    `${FILE}.jpg`,
    `${TENANT}/${FILE}.jpg/extra`,
  ]) {
    await reset(db)
    await refused(db, insert, [TENANT, bad], '23514', `receipt path ${bad}`)
  }
}

async function checkBucket(db) {
  const bucket = (await admin(db, "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'subscription-receipts'"))[0]
  check(bucket && bucket.public === false, 'the receipt bucket is private')
  check(Number(bucket.file_size_limit) === 5242880, 'the receipt bucket takes 5 MB at most')
  assert.deepEqual(bucket.allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp'])
  checks += 1
}

async function checkSetupExpiry(db) {
  await admin(db, "insert into store_onboardings (status) values ('awaiting_details')")
  const row = (await admin(db, 'select token_expires_at from store_onboardings'))[0]
  check(row.token_expires_at === null, 'an existing set-up link has no expiry, so it keeps working')
  await admin(db, "update store_onboardings set token_expires_at = now() + interval '14 days'")
  check((await admin(db, 'select count(*)::int as n from store_onboardings where token_expires_at > now()'))[0].n === 1, 'a new link stores its expiry')
}

async function main() {
  const db = new PGlite()
  try {
    await installPlatformAuth(db)
    await db.exec(STUB_SCHEMA)
    await db.exec(readMigration(MIGRATION))
    await db.exec(readMigration(MIGRATION))
    check(true, 'the migration runs twice')

    await checkAuditLog(db)
    await checkReceiptPath(db)
    await checkBucket(db)
    await checkSetupExpiry(db)
    console.log(`Super admin audit, receipts and set-up link expiry: ${checks} checks passed.`)
  } finally {
    await db.close()
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
