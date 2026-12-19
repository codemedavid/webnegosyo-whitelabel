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
//   * anon sees nothing;
//   * two drawers open at the same time: each drawer report (scope 'cashier',
//     what the pages ask for) holds only its own cashier's sales, and a late
//     sale after midnight belongs to the drawer's business day.
// Loads the REAL migration chain through lib/cash-chain.cjs.
const assert = require('node:assert/strict')
const { as, asAnon, reset } = require('./lib/platform-auth.cjs')
const { buildCashDb, CASHIER_CHAIN, readMigration } = require('./lib/cash-chain.cjs')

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

// Two drawers open at once in store B (Bea and Cy), past midnight, plus an
// online order in the same hours that belongs to neither.
const CY = '00000000-0000-4000-8000-000000000007'
const NIGHT = { bea: '5b000000-0000-4000-8000-000000000002', cy: '5b000000-0000-4000-8000-000000000003' }
const NO = (n) => `0b000000-0000-4000-8000-${String(n).padStart(12, '0')}`
async function checkOverlappingDrawers(db) {
  await reset(db)
  await db.exec(`
    insert into auth.users (id) values ('${CY}');
    insert into app_users (user_id, role, tenant_id, is_owner, permissions, outlet_id, display_name)
      values ('${CY}', 'admin', '${T_B}', false, '{pos}', '${B1}', 'Cy');`)
  for (const [id, staff, name] of [[NIGHT.bea, U.cashierB, 'Bea'], [NIGHT.cy, CY, 'Cy']]) {
    await db.query(
      `insert into staff_shifts (id, tenant_id, outlet_id, staff_user_id, staff_name, status, opening_float, opened_at)
       values ($1, $2, $3, $4, $5, 'open', 2000, '2026-12-16T23:40:00+08:00')`,
      [id, T_B, B1, staff, name],
    )
    await db.query(`update staff_shifts set status = 'closed', closed_at = '2026-12-17T03:30:00+08:00', expected_cash = 2000, closing_count = 2000 where id = $1`, [id])
  }
  await db.exec(`alter table staff_shifts disable trigger user`)
  await db.query(`update staff_shifts set opened_at = '2026-12-16T23:40:00+08:00', business_day = '2026-12-16' where id = any($1)`, [[NIGHT.bea, NIGHT.cy]])
  await db.exec(`alter table staff_shifts enable trigger user`)
  const pos = (uid) => JSON.stringify({ pos: { cashierId: uid } })
  // [n, at (Manila), total, source, cashier, method]
  const orders = [
    [1, '2026-12-16T23:55:00+08:00', 150, 'pos', U.cashierB, 'Cash'],
    [2, '2026-12-17T01:10:00+08:00', 220, 'pos', CY, 'Cash'],
    [3, '2026-12-17T02:20:00+08:00', 140, 'pos', U.cashierB, 'GCash'],
    [4, '2026-12-17T02:45:00+08:00', 300, 'web', null, 'GCash'],
    [5, '2026-12-17T03:15:00+08:00', 199, 'pos', CY, 'Cash'],
  ]
  for (const [n, at, total, source, cashier, method] of orders) {
    await db.query(
      `insert into orders (id, tenant_id, outlet_id, created_at, total, status, payment_status, source, customer_data, payment_method_name, daily_number)
       values ($1, $2, $3, $4, $5, 'delivered', 'paid', $6, $7::jsonb, $8, $9)`,
      [NO(n), T_B, B1, at, total, source, cashier ? pos(cashier) : '{}', method, n],
    )
  }
  const report = async (uid, shift, scope) => (await rows(db, uid, 'select public.report_shift_sales($1::uuid, $2::text) as r', [shift, scope]))[0].r
  const paid = (r) => Object.fromEntries(r.payments.map((p) => [p.label, p.cents]))
  const receipts = (r) => r.receipts.map((x) => x.orderId).sort()

  const bea = await report(U.ownerB, NIGHT.bea, 'cashier')
  eq(receipts(bea), [NO(1), NO(3)], 'owner view: Bea’s drawer report lists only Bea’s sales')
  eq(paid(bea), { Cash: 15000, GCash: 14000 }, 'owner view: Bea’s sales by payment are hers alone')
  const cy = await report(U.ownerB, NIGHT.cy, 'cashier')
  eq(receipts(cy), [NO(2), NO(5)], 'owner view: Cy’s drawer report lists only Cy’s sales, the 3:15 AM one included')
  eq(paid(cy), { Cash: 41900 }, 'owner view: Cy’s sales by payment are his alone')
  const store = await report(U.ownerB, NIGHT.bea, 'window')
  eq(receipts(store).length, 5, 'the store-wide answer (not used by drawer reports) holds both cashiers and the online order')
  eq(await report(U.cashierB, NIGHT.bea, 'cashier'), bea, 'Bea reads the same report of her own drawer')
  await refused(report(U.cashierB, NIGHT.cy, 'cashier'), ['42501'], 'Bea cannot read Cy’s drawer')
  const night = await rows(db, U.ownerB, DRAWER_LIST, [T_B, '2026-12-16', '2026-12-16'])
  eq(ids(night), [ID.b, NIGHT.bea, NIGHT.cy].sort(), 'drawers that run past midnight stay on the business day they opened')
}

// Cash > Shifts counts per cashier (20261219100000): one call for the rows,
// one for the online and other orders, and together they hold every order once.
async function checkShiftsPerCashier(db) {
  const totals = async (uid, list) => (await rows(db, uid, 'select public.report_shift_drawer_totals($1::uuid[]) as r', [list]))[0].r.shifts
  const outside = async (uid, tenant, outlet) =>
    (await rows(db, uid, 'select public.report_sales_outside_drawers($1, $2, $3, $4) as r', [
      tenant, '2026-12-16T04:00:00+08:00', '2026-12-17T04:00:00+08:00', outlet,
    ]))[0].r
  const byId = (list) => Object.fromEntries(list.map((row) => [row.shiftId, row]))
  const paid = (row) => Object.fromEntries(row.payments.map((p) => [p.label, p.cents]))

  const night = byId(await totals(U.ownerB, [NIGHT.bea, NIGHT.cy, NIGHT.bea, null]))
  eq(Object.keys(night).sort(), [NIGHT.bea, NIGHT.cy].sort(), 'rows: each drawer once, repeats and blanks dropped')
  eq([night[NIGHT.bea].status, night[NIGHT.bea].orders, night[NIGHT.bea].netCents], ['ok', 2, 29000], 'rows: Bea’s row is her own 2 sales, ₱290')
  eq(paid(night[NIGHT.bea]), { Cash: 15000, GCash: 14000 }, 'rows: Bea’s cash and GCash are hers alone')
  eq([night[NIGHT.cy].orders, night[NIGHT.cy].netCents], [2, 41900], 'rows: Cy’s row is his own 2 sales, ₱419')
  const drawerReport = (await rows(db, U.ownerB, 'select public.report_shift_sales($1::uuid, $2::text) as r', [NIGHT.bea, 'cashier']))[0].r
  eq([night[NIGHT.bea].orders, night[NIGHT.bea].netCents], [drawerReport.summary.orders, drawerReport.summary.netCents], 'rows match the drawer report')
  // Added up in one pass, each drawer's money by method is exactly its own drawer report's.
  const byKey = (list) => [...list].map((p) => ({ key: p.key, label: p.label, cents: p.cents, count: p.count })).sort((a, b) => a.key.localeCompare(b.key))
  for (const shift of [NIGHT.bea, NIGHT.cy]) {
    const own = (await rows(db, U.ownerB, 'select public.report_shift_sales($1::uuid, $2::text) as r', [shift, 'cashier']))[0].r
    eq(byKey(night[shift].payments), byKey(own.payments), 'one pass gives each drawer the payments its drawer report prints')
  }

  const online = await outside(U.ownerB, T_B, null)
  eq([online.source, online.orders, online.netCents], ['server', 1, 30000], 'outside drawers: only the online order, ₱300')
  eq(paid(online), { GCash: 30000 }, 'outside drawers: paid by GCash')
  const sumRows = night[NIGHT.bea].netCents + night[NIGHT.cy].netCents + online.netCents
  eq(sumRows, 15000 + 22000 + 14000 + 30000 + 19900, 'drawers plus outside = every order of the night once, no double count')
  eq((await outside(U.ownerB, T_B, B1)).orders, 1, 'outside drawers for one branch')

  eq(await totals(U.ownerA, [NIGHT.bea, NIGHT.cy]), [], 'another store’s owner gets no rows for these drawers')
  eq((await totals(U.cashierB, [NIGHT.bea, NIGHT.cy])).map((r) => r.shiftId), [NIGHT.bea], 'a cashier gets her own drawer only')
  await refused(outside(U.ownerA, T_B, null), ['42501'], 'another store’s owner cannot read its outside orders')
  await refused(outside(U.cashierB, T_B, null), ['42501'], 'a cashier without Reports cannot read the outside orders')
  await refused(rows(db, 'anon', 'select public.report_shift_drawer_totals($1::uuid[])', [[NIGHT.bea]]), ['42501'], 'anon gets no rows')
  const many = Array.from({ length: 101 }, (_, i) => `5c000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
  await refused(totals(U.ownerB, many), ['22023'], 'at most 100 drawers per call')
}

async function main() {
  const db = await buildCashDb({ through: CASHIER_CHAIN[CASHIER_CHAIN.length - 1], beforeCashier: (d) => d.exec(PEOPLE) })
  try {
    await seed(db)
    await checkStoreIsolation(db)
    await checkBusinessDayRange(db)
    await checkBranchLock(db)
    // The drawer reports ask for the cashier's own sales (p_scope 'cashier', 20261104140000).
    await db.exec(readMigration('20261104140000_shift_report_cashier_scope.sql'))
    await checkOverlappingDrawers(db)
    await db.exec(readMigration('20261219100000_shift_drawer_totals.sql'))
    await checkShiftsPerCashier(db)
    console.log(`Staff management isolation: ${checks} checks passed (store A vs B drawers, cash moves and sales; business-day ranges; branch lock; drawers open at once; Shifts per cashier).`)
  } finally {
    await db.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
