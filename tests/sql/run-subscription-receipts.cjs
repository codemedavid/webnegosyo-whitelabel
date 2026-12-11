// Subscriptions everyone can see (docs/plans/2026-12-11-subscriptions-everyone-can-see.md),
// pinned in an isolated PostgreSQL (PGlite) as the role that really runs each query.
//
// Runs the REAL subscription migrations (20260808130000, 20260818120000) and
// then 20261211120000 over a stub of the platform schema.
// `app_user_may_reach_branch` is copied verbatim from the live platform DB
// (pg_get_functiondef, 2026-12-11).
//
// Every write asserts the AFFECTED ROWS or the SQLSTATE: RLS refusals are
// silent (0 rows), so "no error" is never taken as success.
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { installPlatformAuth, as, asAnon, reset, readMigration } = require('./lib/platform-auth.cjs')

const T_A = 'aaaaaaaa-0000-4000-8000-000000000001'
const T_B = 'bbbbbbbb-0000-4000-8000-000000000001'
const OUT_A1 = 'aaaaaaaa-0000-4000-8000-0000000000a1'

const U = {
  owner: '00000000-0000-4000-8000-000000000001',
  storeWide: '00000000-0000-4000-8000-000000000002',
  branch: '00000000-0000-4000-8000-000000000003',
  ownerB: '00000000-0000-4000-8000-000000000004',
  superadmin: '00000000-0000-4000-8000-000000000005',
}

const STUB_SCHEMA = `
  create table tenants (id uuid primary key, name text);
  create table outlets (id uuid primary key, tenant_id uuid not null references tenants(id) on delete cascade);
  create table app_users (
    user_id uuid primary key, role text not null, tenant_id uuid,
    is_owner boolean not null default false, permissions text[], outlet_id uuid
  );
  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
  );

  -- Copied from live on 2026-12-11 (pg_get_functiondef).
  CREATE OR REPLACE FUNCTION public.app_user_may_reach_branch(target_tenant_id uuid, target_outlet_id uuid)
   RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public', 'pg_temp'
  AS $function$
    SELECT EXISTS (
      SELECT 1
        FROM app_users au
       WHERE au.user_id = auth.uid()
         AND au.tenant_id = target_tenant_id
         AND au.role = ANY (ARRAY['admin','superadmin'])
         AND (
           au.outlet_id IS NULL
           OR COALESCE(au.is_owner, false)
           OR au.outlet_id = target_outlet_id
         )
    );
  $function$;
`

const SEED = `
  insert into tenants (id, name) values ('${T_A}', 'A'), ('${T_B}', 'B');
  insert into outlets (id, tenant_id) values ('${OUT_A1}', '${T_A}');
  insert into auth.users select unnest(array[${Object.values(U).map((id) => `'${id}'::uuid`).join(',')}]);
  insert into app_users (user_id, role, tenant_id, is_owner, permissions, outlet_id) values
    ('${U.owner}',      'admin',      '${T_A}', true,  '{}',      null),
    ('${U.storeWide}',  'admin',      '${T_A}', false, null,      null),
    ('${U.branch}',     'admin',      '${T_A}', false, '{pos}',   '${OUT_A1}'),
    ('${U.ownerB}',     'admin',      '${T_B}', true,  '{}',      null),
    ('${U.superadmin}', 'superadmin', null,     false, null,      null);
`

let checks = 0
function eq(actual, expected, message) {
  checks += 1
  assert.deepEqual(actual, expected, message)
}
async function refused(promise, code, message) {
  checks += 1
  await assert.rejects(promise, (error) => {
    assert.equal(error.code, code, `${message}: expected SQLSTATE ${code}, got ${error.code} (${error.message})`)
    return true
  }, message)
}
const rows = async (db, sql, params) => (await db.query(sql, params)).rows
const affected = async (db, sql, params) => (await db.query(sql, params)).affectedRows

function insertSubmission(db, { tenant = T_A, reference = 'GC-1000001', method = 'gcash', amount = 1499, path = null, status = 'pending' } = {}) {
  const reviewed = status === 'pending' ? 'null' : 'now()'
  return db.query(
    `insert into subscription_payment_submissions (tenant_id, submitted_by, amount_php, method, reference, paid_on, receipt_path, status, reviewed_at)
     values ($1, $2, $3, $4, $5, current_date, $6, $7, ${reviewed}) returning id`,
    [tenant, U.owner, amount, method, reference, path, status]
  )
}

async function main() {
  const db = new PGlite()
  await installPlatformAuth(db)
  await db.exec(STUB_SCHEMA)
  await db.exec(SEED)
  await db.exec(readMigration('20260808130000_subscriptions_and_limits.sql'))
  await db.exec(readMigration('20260818120000_subscription_billing_anchor.sql'))
  await db.exec(readMigration('20261211120000_subscription_plans_receipts_collections.sql'))
  // Running it twice must be harmless (re-applied by hand after a partial run).
  await db.exec(readMigration('20261211120000_subscription_plans_receipts_collections.sql'))

  // --- shape ---------------------------------------------------------------
  await reset(db)
  const sub = (await rows(db, 'select plan_code, billing_months, cycle_price_php, collector_user_id from tenant_subscriptions where tenant_id = $1', [T_A]))[0]
  eq(sub, { plan_code: null, billing_months: 1, cycle_price_php: null, collector_user_id: null }, 'existing rows start unconfirmed: no plan, monthly, no cycle price, no collector')
  await refused(db.query("update tenant_subscriptions set plan_code = 'gold' where tenant_id = $1", [T_A]), '23514', 'an unknown plan code is refused')
  await refused(db.query('update tenant_subscriptions set billing_months = 13 where tenant_id = $1', [T_A]), '23514', 'more than 12 months in one bill is refused')
  eq(await affected(db, "update tenant_subscriptions set plan_code = 'six_month_full', billing_months = 7, cycle_price_php = 5499 where tenant_id = $1", [T_A]), 1, 'a 6 + 1 prepaid plan fits')
  eq((await rows(db, "select public from storage.buckets where id = 'subscription-receipts'"))[0], { public: false }, 'the receipt bucket is private')

  // --- receipts: constraints -------------------------------------------------
  const first = (await insertSubmission(db, { path: `${T_A}/aaaaaaaa-0000-4000-8000-00000000f001.jpg` })).rows
  eq(first.length, 1, 'the server (table owner / service role) files a receipt')
  await refused(insertSubmission(db, { reference: ' gc-1000001 ' }), '23505', 'the same GCash reference (any case, spaces) cannot be sent twice')
  eq((await insertSubmission(db, { reference: 'GC-1000001', method: 'bank' })).rows.length, 1, 'the same number on another method is a different transfer')
  await refused(insertSubmission(db, { reference: 'abc' }), '23514', 'a reference under 4 characters is refused')
  await refused(insertSubmission(db, { amount: 0, reference: 'GC-2' + '000000' }), '23514', 'a zero amount is refused')
  await refused(insertSubmission(db, { reference: 'GC-3000000', path: '../other/x.jpg' }), '23514', 'a receipt path outside <tenant>/<id>.<ext> is refused')
  await refused(insertSubmission(db, { reference: 'GC-4000000', status: 'approved' }).then(() => db.query("update subscription_payment_submissions set reviewed_at = null where reference = 'GC-4000000'")), '23514', 'a reviewed receipt must keep its review time')
  eq(await affected(db, "update subscription_payment_submissions set status = 'rejected', reviewed_at = now(), reject_reason = 'blurred' where reference = 'GC-1000001' and method = 'gcash'"), 1, 'reject the first')
  eq((await insertSubmission(db, { reference: 'GC-1000001' })).rows.length, 1, 'a rejected reference may be sent again')
  eq((await insertSubmission(db, { tenant: T_B, reference: 'B-5000000' })).rows.length, 1, 'store B files one too')

  // --- receipts: who reads ---------------------------------------------------
  await as(db, 'authenticated', U.owner)
  const ownerSees = await rows(db, 'select distinct tenant_id from subscription_payment_submissions')
  eq(ownerSees, [{ tenant_id: T_A }], 'the owner reads only their store\'s receipts')
  await as(db, 'authenticated', U.storeWide)
  eq((await rows(db, 'select count(*)::int n from subscription_payment_submissions'))[0].n > 0, true, 'a store-wide admin reads them too')
  await as(db, 'authenticated', U.branch)
  eq((await rows(db, 'select count(*)::int n from subscription_payment_submissions'))[0].n, 0, 'a branch-locked account reads none')
  await as(db, 'authenticated', U.ownerB)
  eq((await rows(db, 'select distinct tenant_id from subscription_payment_submissions')), [{ tenant_id: T_B }], 'another store\'s owner reads only their own')
  await asAnon(db)
  await refused(db.query('select 1 from subscription_payment_submissions'), '42501', 'anon cannot read receipts at all')

  // --- receipts: nobody on a client role writes ------------------------------
  await as(db, 'authenticated', U.owner)
  await refused(insertSubmission(db, { reference: 'GC-9000001' }), '42501', 'the owner cannot insert a receipt directly (the server does, after its checks)')
  await refused(db.query("update subscription_payment_submissions set status = 'approved', reviewed_at = now()"), '42501', 'the owner cannot approve their own receipt')
  await refused(db.query('delete from subscription_payment_submissions'), '42501', 'the owner cannot delete a receipt')
  await as(db, 'authenticated', U.superadmin)
  await refused(db.query("update subscription_payment_submissions set status = 'approved', reviewed_at = now()"), '42501', 'even a superadmin session does not write receipts from the browser')

  // --- the plan: a merchant still cannot change their own bill ----------------
  await as(db, 'authenticated', U.owner)
  eq(await affected(db, "update tenant_subscriptions set plan_code = 'free', cycle_price_php = 0 where tenant_id = $1", [T_A]), 0, 'the owner cannot set their own plan or price (0 rows: superadmin-only write policy)')
  eq((await rows(db, 'select plan_code from tenant_subscriptions where tenant_id = $1', [T_A]))[0], { plan_code: 'six_month_full' }, 'and reads their confirmed plan')

  // --- contacts and notices: service role only --------------------------------
  for (const table of ['subscription_collection_contacts', 'subscription_notices']) {
    for (const uid of [U.owner, U.superadmin]) {
      await as(db, 'authenticated', uid)
      await refused(db.query(`select 1 from ${table}`), '42501', `${table}: no client read (${uid === U.owner ? 'owner' : 'superadmin session'})`)
    }
    await asAnon(db)
    await refused(db.query(`select 1 from ${table}`), '42501', `${table}: no anon read`)
  }

  await as(db, 'service_role', null)
  eq(await affected(db, "insert into subscription_collection_contacts (tenant_id, staff_user_id, channel, note, promised_on) values ($1, $2, 'messenger', 'will pay Friday', current_date + 2)", [T_A, U.superadmin]), 1, 'the service role logs a contact')
  await refused(db.query("insert into subscription_collection_contacts (tenant_id, channel) values ($1, 'pigeon')", [T_A]), '23514', 'an unknown channel is refused')
  const notice = "insert into subscription_notices (tenant_id, due_day, step, channel) values ($1, current_date, 'd-3', 'email') on conflict do nothing"
  eq(await affected(db, notice, [T_A]), 1, 'the first tick claims the d-3 email')
  eq(await affected(db, notice, [T_A]), 0, 'a second tick claims nothing: each reminder goes once')
  eq(await affected(db, "insert into subscription_notices (tenant_id, due_day, step, channel) values ($1, current_date, 'd-3', 'push')", [T_A]), 1, 'the push for the same step is its own claim')
  await refused(db.query("insert into subscription_notices (tenant_id, due_day, step, channel) values ($1, current_date, 'd-30', 'email')", [T_A]), '23514', 'an unknown step is refused')

  await reset(db)
  console.log(`subscription receipts: ${checks} checks passed`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
