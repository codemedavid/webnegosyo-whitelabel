// "Only my branch" for a dish a branch manager just added
// (20261115120000_limit_menu_item_to_my_branch.sql), pinned in PGlite as the
// role that really runs each query. Builds outlets / menu_items /
// outlet_menu_items with the live write policies (20261026130000, verbatim),
// runs the REAL migration, and asserts affected rows per account:
//   - baseline: a branch manager cannot write another branch's row through RLS
//     (the reason the function exists); a store-wide menu account can (the
//     path the app uses for everyone else) and its delete affects 1 row;
//   - the function takes a fresh dish off every OTHER active branch, never the
//     caller's own, never an inactive branch, and returns how many;
//   - refused (42501): a second call, no `menu`, a store-wide account, the
//     owner, another store's manager, a dish older than 30 minutes, a fresh
//     dish someone ELSE added, a dish that already has branch settings; anon
//     cannot execute it at all.
const { PGlite } = require('@electric-sql/pglite')
const assert = require('node:assert/strict')
const { installPlatformAuth, as, asAnon, reset, readMigration } = require('./lib/platform-auth.cjs')

const T = 'aaaaaaaa-0000-4000-8000-000000000001'
const T_OTHER = 'bbbbbbbb-0000-4000-8000-000000000001'
const O = {
  a: 'a0000000-0000-4000-8000-00000000000a',
  b: 'a0000000-0000-4000-8000-00000000000b',
  c: 'a0000000-0000-4000-8000-00000000000c',
  closed: 'a0000000-0000-4000-8000-0000000000dd',
  other: 'b0000000-0000-4000-8000-00000000000a',
}
const U = {
  branchMenu: '00000000-0000-4000-8000-000000000001',
  branchCashier: '00000000-0000-4000-8000-000000000002',
  storeMenu: '00000000-0000-4000-8000-000000000003',
  owner: '00000000-0000-4000-8000-000000000004',
  otherBranchMenu: '00000000-0000-4000-8000-000000000005',
}

// Helper bodies copied verbatim from the live platform functions (2026-11-15).
const STUB = `
  create table public.tenants (id uuid primary key, name text);
  create table public.app_users (
    user_id uuid not null, tenant_id uuid, role text not null,
    is_owner boolean default false, outlet_id uuid, permissions text[]
  );
  create table public.outlets (
    id uuid primary key, tenant_id uuid not null references public.tenants(id),
    name text not null, is_active boolean not null default true
  );
  create table public.menu_items (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants(id),
    name text not null,
    created_at timestamptz not null default now()
  );
  create table public.outlet_menu_items (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null references public.tenants(id),
    outlet_id uuid not null references public.outlets(id),
    menu_item_id uuid not null references public.menu_items(id),
    is_listed boolean not null default true,
    is_available boolean not null default true,
    price numeric(10,2),
    discounted_price numeric(10,2),
    discount_cleared boolean not null default false
  );
  create table public.store_activity (
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid not null, kind text not null, actor_user_id uuid,
    subject_type text, subject_ref text, occurred_at timestamptz not null default now()
  );
  create unique index outlet_menu_items_outlet_item_uq on public.outlet_menu_items(outlet_id, menu_item_id);
  alter table public.outlet_menu_items enable row level security;

  create or replace function public.app_user_has_permission(p_tenant_id uuid, p_permission text)
   returns boolean language sql stable security definer set search_path to ''
  as $function$
    select exists (
      select 1
        from public.app_users au
       where au.user_id = auth.uid()
         and (
           au.role = 'superadmin'
           or (
             au.role = 'admin'
             and au.tenant_id = p_tenant_id
             and (
               au.is_owner is true
               or (au.permissions is null and p_permission <> all (array['activity_view', 'approve_requests', 'expenses', 'cash_manage', 'assistant']))
               or p_permission = any (au.permissions)
               or (p_permission in ('kitchen', 'tables') and 'orders' = any (au.permissions))
               or (p_permission = 'reports' and 'analytics' = any (au.permissions))
             )
           )
         )
    );
  $function$;
  create or replace function public.app_user_may_reach_branch(target_tenant_id uuid, target_outlet_id uuid)
   returns boolean language sql stable set search_path to 'public', 'pg_temp'
  as $function$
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
  create or replace function public.app_user_is_superadmin() returns boolean language sql stable
  as $$ select exists (select 1 from public.app_users au where au.user_id = auth.uid() and au.role = 'superadmin') $$;

  create policy outlet_menu_items_select_public on public.outlet_menu_items for select using (true);
  create policy outlet_menu_items_insert_staff on public.outlet_menu_items for insert to authenticated
    with check (
      (public.app_user_has_permission(tenant_id, 'menu') or public.app_user_has_permission(tenant_id, 'store_setup'))
      and (public.app_user_is_superadmin() or public.app_user_may_reach_branch(tenant_id, outlet_id)));
  create policy outlet_menu_items_update_staff on public.outlet_menu_items for update to authenticated
    using (
      (public.app_user_has_permission(tenant_id, 'menu') or public.app_user_has_permission(tenant_id, 'store_setup'))
      and (public.app_user_is_superadmin() or public.app_user_may_reach_branch(tenant_id, outlet_id)))
    with check (
      (public.app_user_has_permission(tenant_id, 'menu') or public.app_user_has_permission(tenant_id, 'store_setup'))
      and (public.app_user_is_superadmin() or public.app_user_may_reach_branch(tenant_id, outlet_id)));
  create policy outlet_menu_items_delete_staff on public.outlet_menu_items for delete to authenticated
    using (
      (public.app_user_has_permission(tenant_id, 'menu') or public.app_user_has_permission(tenant_id, 'store_setup'))
      and (public.app_user_is_superadmin() or public.app_user_may_reach_branch(tenant_id, outlet_id)));
`

const SEED = `
  insert into public.tenants values ('${T}', 'Store'), ('${T_OTHER}', 'Other');
  insert into public.outlets values
    ('${O.a}', '${T}', 'Pasig', true), ('${O.b}', '${T}', 'Makati', true),
    ('${O.c}', '${T}', 'QC', true), ('${O.closed}', '${T}', 'Closed', false),
    ('${O.other}', '${T_OTHER}', 'Elsewhere', true);
  insert into public.app_users (user_id, tenant_id, role, is_owner, outlet_id, permissions) values
    ('${U.branchMenu}', '${T}', 'admin', false, '${O.a}', array['menu']),
    ('${U.branchCashier}', '${T}', 'admin', false, '${O.a}', array['pos']),
    ('${U.storeMenu}', '${T}', 'admin', false, null, array['menu']),
    ('${U.owner}', '${T}', 'admin', true, null, array[]::text[]),
    ('${U.otherBranchMenu}', '${T_OTHER}', 'admin', false, '${O.other}', array['menu']);
`

async function main() {
  const db = new PGlite()
  let checks = 0
  const check = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message)
    checks += 1
  }

  try {
    await installPlatformAuth(db)
    await db.exec(STUB)
    await db.exec(SEED)
    await db.exec(readMigration('20261115120000_limit_menu_item_to_my_branch.sql'))

    // A dish as the menu_items trigger leaves it: the row plus Store
    // Activity's `menu.item_added` line naming who added it.
    const newDish = async (minutesAgo = 0, addedBy = U.branchMenu) => {
      await reset(db)
      const { rows } = await db.query(
        `insert into public.menu_items (tenant_id, name, created_at)
         values ($1, 'Pasig special', now() - make_interval(mins => $2)) returning id`,
        [T, minutesAgo],
      )
      await db.query(
        `insert into public.store_activity (tenant_id, kind, actor_user_id, subject_type, subject_ref, occurred_at)
         values ($1, 'menu.item_added', $2, 'menu_item', $3, now() - make_interval(mins => $4))`,
        [T, addedBy, rows[0].id, minutesAgo],
      )
      return rows[0].id
    }
    const rowsFor = async (dishId) => {
      await reset(db)
      const { rows } = await db.query(
        'select outlet_id, is_listed from public.outlet_menu_items where menu_item_id = $1 order by outlet_id',
        [dishId],
      )
      return rows.map((r) => `${r.outlet_id}:${r.is_listed}`)
    }
    /** The function's answer as `uid`, or the SQLSTATE it raised. */
    const callAs = async (uid, dishId, role = 'authenticated') => {
      if (role === 'anon') await asAnon(db)
      else await as(db, role, uid)
      try {
        const { rows } = await db.query('select public.limit_menu_item_to_my_branch($1) as n', [dishId])
        return rows[0].n
      } catch (error) {
        return error.code
      } finally {
        await reset(db)
      }
    }
    /** Affected rows of a direct RLS insert for one branch row; a refusal is 0. */
    const directInsert = async (uid, dishId, outletId) => {
      await as(db, 'authenticated', uid)
      try {
        const { rows } = await db.query(
          `insert into public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, is_listed)
           values ($1, $2, $3, false) returning id`,
          [T, outletId, dishId],
        )
        return rows.length
      } catch (error) {
        if (error.code === '42501') return 0
        throw error
      } finally {
        await reset(db)
      }
    }

    // Baseline: why the function exists, and that the app's direct path works.
    const baseline = await newDish()
    check(await directInsert(U.branchMenu, baseline, O.b), 0, 'branch manager cannot write another branch through RLS')
    check(await directInsert(U.branchMenu, baseline, O.a), 1, 'branch manager writes its own branch through RLS')
    check(await directInsert(U.storeMenu, baseline, O.b), 1, 'store-wide menu account writes any branch through RLS')
    await as(db, 'authenticated', U.storeMenu)
    const del = await db.query('delete from public.outlet_menu_items where menu_item_id = $1 and outlet_id = $2 returning id', [baseline, O.b])
    await reset(db)
    check(del.rows.length, 1, 'store-wide menu account delete affects exactly one row')

    // The happy path: off every other ACTIVE branch, never its own.
    const fresh = await newDish(5)
    check(await callAs(U.branchMenu, fresh), 2, 'returns the number of branches it took the dish off')
    check(await rowsFor(fresh), [`${O.b}:false`, `${O.c}:false`], 'rows for Makati + QC only (not Pasig, not the closed branch)')
    check(await callAs(U.branchMenu, fresh), '42501', 'a second call is refused (the dish now has branch settings)')
    check(await rowsFor(fresh), [`${O.b}:false`, `${O.c}:false`], 'the refused call wrote nothing')

    // Who may not.
    const target = await newDish()
    check(await callAs(U.branchCashier, target), '42501', 'branch account without menu')
    check(await callAs(U.storeMenu, target), '42501', 'store-wide account (writes rows itself)')
    check(await callAs(U.owner, target), '42501', 'owner (writes rows itself)')
    check(await callAs(U.otherBranchMenu, target), '42501', "another store's branch manager")
    check(await callAs(null, target, 'anon'), '42501', 'anon cannot execute it')
    check(await rowsFor(target), [], 'none of the refused callers wrote a row')

    // Which dishes may not.
    check(await callAs(U.branchMenu, await newDish(31)), '42501', 'a dish older than 30 minutes')
    const ownersDish = await newDish(5, U.owner)
    check(await callAs(U.branchMenu, ownersDish), '42501', 'a fresh dish the OWNER added')
    check(await rowsFor(ownersDish), [], "the owner's dish stays on every branch")
    const configured = await newDish()
    check(await directInsert(U.branchMenu, configured, O.a), 1, 'setup: the dish has its own-branch row')
    check(await callAs(U.branchMenu, configured), '42501', 'a dish that already has branch settings')
    check(await callAs(U.branchMenu, '99999999-0000-4000-8000-000000000000'), 'P0002', 'an unknown dish')

    console.log(`limit_menu_item_to_my_branch: ${checks} checks passed`)
  } finally {
    await db.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
