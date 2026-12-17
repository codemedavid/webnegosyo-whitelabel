-- "Only my branch" for a dish a branch manager has just added (merchant app).
--
-- Plan: docs/plans/2026-11-15-app-menu-editing-and-branches.md (decision 3).
--
-- `outlet_menu_items` is override-only / opt-out: no row = the branch sells
-- the dish. So "sold only at Pasig" is stored as one is_listed = false row for
-- every OTHER branch. A store-wide account writes those rows itself through RLS
-- (20261026130000). A branch-locked account may only write its OWN branch's
-- row (app_user_may_reach_branch), so it could never say "only my branch":
-- every dish it added went on every branch's menu.
--
-- This function writes those rows for it, under narrow conditions:
--   * the caller holds `menu` at the dish's store and is branch-locked
--     (app_users.outlet_id set, not the owner) — store-wide accounts and the
--     owner are refused because they write the rows themselves;
--   * the dish was created in the last 30 minutes BY THIS CALLER: Store
--     Activity's `menu.item_added` line (written by the menu_items trigger in
--     the same transaction as the insert) names its actor — so a branch
--     manager can never pull a dish the owner just added off other branches;
--   * no branch has an opinion about the dish yet (a fresh dish, so this can
--     never take a dish another branch already set up off its menu).
-- It grants less than the caller already has: `menu` lets a branch manager
-- delete the dish outright (menu_items_delete_staff is not branch-scoped).
--
-- Returns the number of branches the dish was taken off (0 = the store has
-- no other active branch). Store Activity still records each row: the
-- outlet_menu_items trigger reads auth.uid(), which SECURITY DEFINER keeps.
--
-- Additive: one new function. Rollback:
--   drop function if exists public.limit_menu_item_to_my_branch(uuid);

create or replace function public.limit_menu_item_to_my_branch(p_menu_item_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_created timestamptz;
  v_outlet uuid;
  v_count integer;
begin
  -- The row lock makes two taps (or a retry racing the first call) queue up;
  -- the second then finds the first one's rows and is refused below.
  select mi.tenant_id, mi.created_at
    into v_tenant, v_created
    from public.menu_items mi
   where mi.id = p_menu_item_id
     for update;

  if v_tenant is null then
    raise exception 'dish not found' using errcode = 'P0002';
  end if;

  if not public.app_user_has_permission(v_tenant, 'menu') then
    raise exception 'you cannot edit this menu' using errcode = '42501';
  end if;

  select au.outlet_id
    into v_outlet
    from public.app_users au
   where au.user_id = auth.uid()
     and au.tenant_id = v_tenant
     and au.role = 'admin'
     and au.outlet_id is not null
     and coalesce(au.is_owner, false) = false
   limit 1;

  if v_outlet is null then
    raise exception 'only a branch account uses this; store-wide accounts choose branches directly'
      using errcode = '42501';
  end if;

  if v_created is null or v_created < now() - interval '30 minutes' then
    raise exception 'only a dish you just added can be limited to your branch'
      using errcode = '42501';
  end if;

  -- Indexed: store_activity_tenant_subject_time_idx.
  if not exists (
    select 1
      from public.store_activity sa
     where sa.tenant_id = v_tenant
       and sa.subject_type = 'menu_item'
       and sa.subject_ref = p_menu_item_id::text
       and sa.occurred_at > now() - interval '31 minutes'
       and sa.kind = 'menu.item_added'
       and sa.actor_user_id = auth.uid()
  ) then
    raise exception 'only a dish you added yourself can be limited to your branch'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.outlet_menu_items omi where omi.menu_item_id = p_menu_item_id
  ) then
    raise exception 'this dish already has branch settings' using errcode = '42501';
  end if;

  insert into public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, is_listed)
  select v_tenant, o.id, p_menu_item_id, false
    from public.outlets o
   where o.tenant_id = v_tenant
     and o.is_active
     and o.id <> v_outlet
  on conflict (outlet_id, menu_item_id) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.limit_menu_item_to_my_branch(uuid) is
  'Branch-locked account with menu: take a dish IT added in the last 30 minutes, '
  'with no branch settings yet, off every other active branch. Returns rows written.';

revoke all on function public.limit_menu_item_to_my_branch(uuid) from public, anon;
grant execute on function public.limit_menu_item_to_my_branch(uuid) to authenticated, service_role;
