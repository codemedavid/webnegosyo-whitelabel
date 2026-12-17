// Staff management reads (drawer list, drawer report, Whole day), pinned in
// PGlite as the role that really runs each query. The pages read drawers with
// the signed-in person's own session: staff_shifts by business day, their
// shift_cash_movements, and report_shift_sales for the money. This checks
// that one store can never see another store's staff or drawer data, and a
// branch-locked manager can never see another branch's, whatever filter the
// page sends:
//   * owner B sees none of store A's drawers, cash moves or sales, even when
//     asking for store A's tenant id or a store A drawer id;
//   * the business-day range filter the pages use returns exactly the days
//     asked for (a cashier with two drawers on one day included);
//   * a manager locked to branch A1 never sees A2's drawers or their sales;
//   * anon sees nothing.
// Loads the REAL migration chain through lib/cash-chain.cjs.
const assert = require('node:assert/strict')
const { as, asAnon, reset } = require('./lib/platform-auth.cjs')
const { buildCashDb, CASHIER_CHAIN } = require('./lib/cash-chain.cjs')

const T_A = 'aaaaaaaa-0000-4000-8000-000000000001'
const T_B = 'bbbbbbbb-0000-4000-8000-000000000001'
const A1 = 'aaaaaaaa-0000-4000-8000-0000000000a1'
const A2 = 'aaaaaaaa-0000-4000-8000-0000000000a2'
const B1 = 'bbbbbbbb-0000-4000-8000-0000000000b1'
const U = {
  ownerA: '00000000-0000-4000-8000-000000000001',
  cashierA: '00000000-0000-4000-8000-000000000002',
  a1Mgr: '00000000-0000-4000-8000-000000000003',
  a2Cashier: '00000000-0000-4000-8000-000000000004',
  ownerB: '00000000-0000-4000-8000-000000000005',
  cashierB: '00000000-0000-4000-8000-000000000006',
}
// Drawers: [id, tenant, outlet, staff, name, opened (Manila), closed (Manila)].
const DRAWERS = [
  ['5a000000-0000-4000-8000-000000000001', T_A, A1, U.cashierA, 'Ana', '2026-12-15T08:00:00+08:00', '2026-12-15T16:00:00+08:00'],
  ['5a000000-0000-4000-8000-000000000002', T_A, A1, U.cashierA, 'Ana', '2026-12-16T07:00:00+08:00', '2026-12-16T12:00:00+08:00'],
  ['5a000000-0000-4000-8000-000000000003', T_A, A1, U.cashierA, 'Ana', '2026-12-16T17:00:00+08:00', '2026-12-16T23:00:00+08:00'],
  ['5a000000-0000-4000-8000-000000000004', T_A, A2, U.a2Cashier, 'Ben', '2026-12-16T09:00:00+08:00', '2026-12-16T18:00:00+08:00'],
  ['5b000000-0000-4000-8000-000000000001', T_B, B1, U.cashierB, 'Bea', '2026-12-16T09:00:00+08:00', '2026-12-16T18:00:00+08:00'],
]
const ID = Object.fromEntries(DRAWERS.map((d, i) => [['a15', 'a16am', 'a16pm', 'a2', 'b'][i], d[0]]))

const PEOPLE = `
  create table if not exists public.staff_approval_pins (user_id uuid, tenant_id uuid, pin_hash text, failed_attempts integer default 0,
    locked_until timestamptz, updated_at timestamptz default now(), lock_count integer default 0, primary key (user_id, tenant_id));
  insert into tenants (id) values ('${T_A}'), ('${T_B}');
  insert into outlets (id, tenant_id) values ('${A1}', '${T_A}'), ('${A2}', '${T_A}'), ('${B1}', '${T_B}');
  insert into auth.users select unnest(array[${Object.values(U).map((id) => `'${id}'::uuid`).join(',')}]);
  insert into app_users (user_id, role, tenant_id, is_owner, permissions, outlet_id, display_name) values
    ('${U.ownerA}',    'admin', '${T_A}', true,  '{}',             null,    'Olivia'),
    ('${U.cashierA}',  'admin', '${T_A}', false, '{pos}',          '${A1}', 'Ana'),
    ('${U.a1Mgr}',     'admin', '${T_A}', false, '{cash_manage}',  '${A1}', 'Mara'),
    ('${U.a2Cashier}', 'admin', '${T_A}', false, '{pos}',          '${A2}', 'Ben'),
    ('${U.ownerB}',    'admin', '${T_B}', true,  '{}',             null,    'Bo'),
    ('${U.cashierB}',  'admin', '${T_B}', false, '{pos}',          '${B1}', 'Bea');
`

let checks = 0
function eq(actual, expected, message) {
  checks += 1
  assert.deepEqual(actual, expected, message)
}
async function refused(promise, codes, message) {
  checks += 1
  await assert.rejects(promise, (error) => {
    assert.ok(codes.includes(error.code), `${message}: expected SQLSTATE ${codes.join('/')}, got ${error.code} (${error.message})`)
    return true
  }, message)
}
async function rows(db, uid, sql, params) {
  if (uid === 'anon') await asAnon(db)
  else await as(db, 'authenticated', uid)
  const result = await db.query(sql, params)
  await reset(db)
  return result.rows
}
const ids = (list) => list.map((row) => row.id).sort()

async function seed(db) {
  await reset(db)
  for (const [id, tenant, outlet, staff, name, opened, closed] of DRAWERS) {
    await db.query(
      `insert into staff_shifts (id, tenant_id, outlet_id, staff_user_id, staff_name, status, opening_float, opened_at)
       values ($1, $2, $3, $4, $5, 'open', 2000, $6)`,
      [id, tenant, outlet, staff, name, opened],
    )
    await db.query(
      `insert into shift_cash_movements (tenant_id, shift_id, kind, amount, reason, recorded_by_name)
       values ($1, $2, 'pay_out', 150, 'Ice', $3)`,
      [tenant, id, name],
    )
    await db.query(
      `update staff_shifts set status = 'closed', closed_at = $2, expected_cash = 5000, closing_count = 4950 where id = $1`,
      [id, closed],
    )
  }
  // Server-stamped business days (opened_at may be server-clocked; pin them
  // to the seeded days so the range checks read like the pages' queries).
  await db.exec(`alter table staff_shifts disable trigger user`)
  for (const [id, , , , , opened] of DRAWERS) {
    await db.query(`update staff_shifts set opened_at = $2, business_day = ($2::timestamptz at time zone 'Asia/Manila')::date where id = $1`, [id, opened])
  }
  await db.exec(`alter table staff_shifts enable trigger user`)
}

// The drawer list's query: one store, a business-day range, newest first.
const DRAWER_LIST = `
  select s.id, s.business_day::text as day,
         coalesce((select json_agg(m.kind) from shift_cash_movements m where m.shift_id = s.id), '[]') as moves
    from staff_shifts s
   where s.tenant_id = $1 and s.business_day >= $2 and s.business_day <= $3
   order by s.opened_at desc`

async function checkStoreIsolation(db) {
  const all = await rows(db, U.ownerB, 'select id from staff_shifts')
  eq(ids(all), [ID.b], 'owner B sees only store B drawers with no filter')
  eq(await rows(db, U.ownerB, DRAWER_LIST, [T_A, '2026-12-01', '2026-12-31']), [], 'owner B asking for store A by id gets nothing')
  eq(await rows(db, U.ownerB, 'select id from staff_shifts where id = $1', [ID.a16am]), [], 'owner B opening a store A drawer link gets nothing')
  eq(await rows(db, U.ownerB, 'select id from shift_cash_movements where shift_id = $1', [ID.a16am]), [], 'owner B sees no store A cash moves')
  eq((await rows(db, U.ownerB, 'select shift_id from shift_cash_movements')).map((r) => r.shift_id), [ID.b], 'owner B sees only its own cash moves')
  eq(await rows(db, U.cashierB, 'select id from staff_shifts where tenant_id = $1', [T_A]), [], 'store B staff see none of store A')
  await refused(rows(db, U.ownerB, 'select public.report_shift_sales($1)', [ID.a16am]), ['42501', 'P0002'], 'owner B cannot read a store A drawer’s sales')
  await refused(rows(db, U.ownerA, 'select public.report_shift_sales($1)', [ID.b]), ['42501', 'P0002'], 'owner A cannot read a store B drawer’s sales')
  eq(await rows(db, 'anon', 'select id from staff_shifts'), [], 'anon sees no drawers')
  eq(await rows(db, 'anon', 'select id from shift_cash_movements'), [], 'anon sees no cash moves')
}

async function checkBusinessDayRange(db) {
  const day = await rows(db, U.ownerA, DRAWER_LIST, [T_A, '2026-12-16', '2026-12-16'])
  eq(ids(day), [ID.a16am, ID.a16pm, ID.a2].sort(), 'one business day: both of Ana’s drawers and Ben’s, not the day before')
  eq(day.every((r) => r.day === '2026-12-16'), true, 'every row is on the day asked for')
  eq(day.find((r) => r.id === ID.a16pm).moves, ['pay_out'], 'each drawer carries its own cash moves')
  const range = await rows(db, U.ownerA, DRAWER_LIST, [T_A, '2026-12-15', '2026-12-16'])
  eq(range.length, 4, 'a two-day range covers both days')
  eq(await rows(db, U.ownerA, DRAWER_LIST, [T_A, '2026-12-17', '2026-12-17']), [], 'a day with no drawers is empty')
  const staffDay = await rows(db, U.ownerA, `${DRAWER_LIST.replace('order by', 'and s.staff_user_id = $4 order by')}`, [T_A, '2026-12-16', '2026-12-16', U.cashierA])
  eq(staffDay.length, 2, 'Ana’s Whole day on Dec 16 has two drawers')
}

async function checkBranchLock(db) {
  const seen = await rows(db, U.a1Mgr, 'select id from staff_shifts')
  eq(ids(seen), [ID.a15, ID.a16am, ID.a16pm].sort(), 'a manager locked to A1 sees only A1 drawers')
  eq(await rows(db, U.a1Mgr, 'select id from staff_shifts where id = $1', [ID.a2]), [], 'nor an A2 drawer by link')
  eq(await rows(db, U.a1Mgr, 'select id from shift_cash_movements where shift_id = $1', [ID.a2]), [], 'nor its cash moves')
  await refused(rows(db, U.a1Mgr, 'select public.report_shift_sales($1)', [ID.a2]), ['42501'], 'nor its sales')
  const sales = await rows(db, U.a1Mgr, 'select public.report_shift_sales($1) as r', [ID.a16am])
  eq(sales.length, 1, 'but reads its own branch’s drawer sales')
  const owner = await rows(db, U.ownerA, 'select public.report_shift_sales($1) as r', [ID.a2])
  eq(owner.length, 1, 'the owner reads every branch')
}

async function main() {
  const db = await buildCashDb({ through: CASHIER_CHAIN[CASHIER_CHAIN.length - 1], beforeCashier: (d) => d.exec(PEOPLE) })
  try {
    await seed(db)
    await checkStoreIsolation(db)
    await checkBusinessDayRange(db)
    await checkBranchLock(db)
    console.log(`Staff management isolation: ${checks} checks passed (store A vs B drawers, cash moves and sales; business-day ranges; branch lock).`)
  } finally {
    await db.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
