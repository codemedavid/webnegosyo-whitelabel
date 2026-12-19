-- ===========================================================================
-- Cash > Shifts counts per cashier (JAD, 2026-12-19: "Count per cashier").
--
-- Before: each Shifts row asked report_shift_sales(id) for the WHOLE store's
-- sales during that drawer's hours, one call per drawer (up to 465 calls on a
-- 93-day range). Two drawers open at once counted the same orders twice in
-- the total card, and the page cost ~7 s of database time (Security, PR 187).
--
-- Now two calls answer the page:
--
--   report_shift_drawer_totals(p_shift_ids uuid[])
--     For each drawer: its OWN cashier's sales — exactly the figures the
--     drawer report prints (report_shift_sales p_scope 'cashier',
--     20261104140000): orders and net from reporting.order_figures over
--     cash.cashier_order_ids, money by payment method from
--     reporting.payment_buckets_of over the same orders. At most 100
--     distinct drawers per call; a drawer the caller may not read is left
--     out (who may read one is report_shift_sales's rule: the holder, or a
--     cash manager reaching its branch). Blind + open + uncounted for a
--     non-manager: hidden. Non-platform store: unavailable. Open longer than
--     93 days: too_long (not added up), like report_shift_sales.
--
--   report_sales_outside_drawers(p_tenant, p_from, p_to, p_outlet)
--     Live orders in [p_from, p_to) that no drawer holds: online orders, and
--     POS orders rung by someone with no drawer open. The test is the drawer
--     rule itself (cash.cashier_order_ids / belongsToDrawer): source 'pos',
--     a non-empty customer_data.pos.cashierId equal to a drawer's
--     staff_user_id, the drawer's branch, created in [opened_at, closed_at or
--     now()). Who may ask: report_period_sales's rule (`reports`; a
--     branch-locked account only its own branch; ≤ 93 days).
--
-- So Σ drawers + outside = every live order once, never twice.
--
-- Performance: one order_figures pass per store over the drawers' span
-- (cash.drawers_totals), instead of two report calls per drawer; no items,
-- receipts or voids lists. The outside call is one pass over the range with
-- an EXISTS per POS order. Measured on staging (Seed Staff Cafe, 44 drawers):
-- see the PR.
-- NOT APPLIED to the platform database by this branch (staging only).
-- ===========================================================================

set lock_timeout = '3s';

-- ---------------------------------------------------------------------------
-- cash.drawers_totals: many drawers of one store in ONE pass. For each
-- drawer, its own sales (cash.cashier_order_ids): orders and net from
-- reporting.order_figures, money per payment method by the body of
-- reporting.payment_buckets_of (20261104140000) with every step partitioned
-- by drawer (aliases, slices and buckets are per drawer, exactly as one
-- payment_buckets_of call per drawer would answer). One order_figures pass
-- over the drawers' span instead of two calls per drawer: per-call cost,
-- not data, was what a 465-drawer page paid for. Drawers with no sales are
-- absent from the answer. Internal: the public function decides who may ask.
-- ---------------------------------------------------------------------------
create or replace function cash.drawers_totals(p_tenant uuid, p_shift_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_from timestamptz;
  v_to timestamptz;
  v jsonb;
begin
  select min(s.opened_at), max(coalesce(s.closed_at, now()))
    into v_from, v_to
    from public.staff_shifts s
   where s.id = any (p_shift_ids) and s.tenant_id = p_tenant;
  if v_from is null then
    return '{}'::jsonb;
  end if;
  execute $q$
    with mine as (
      select s.id as shift_id, x.order_id
        from public.staff_shifts s,
             unnest(cash.cashier_order_ids(s, coalesce(s.closed_at, now()))) as x(order_id)
       where s.id = any ($4) and s.tenant_id = $1
    ),
    live as (
      select
        m.shift_id, f.order_id, f.placed_at, f.collected_cents, f.ledger_cents, f.net_cents,
        f.method_id as own_id,
        nullif(reporting.trim_text(f.method_name), '') as own_name,
        reporting.method_key(f.method_id, f.method_name) as own_key
      from reporting.order_figures($1, $2, $3, null, false) f
      join mine m on m.order_id = f.order_id
      where f.is_live
    ),
    totals as (
      select l.shift_id, count(*) as orders, coalesce(sum(l.net_cents), 0)::bigint as net
        from live l group by l.shift_id
    ),
    ledger as (
      select
        o.shift_id,
        o.order_id,
        p.payment_method_id,
        nullif(reporting.trim_text(p.payment_method_name), '') as name,
        p.payment_method_name as raw_name,
        p.created_at,
        reporting.cents(p.amount) * case when lower(reporting.trim_text(coalesce(p.kind, ''))) = 'refund' then -1 else 1 end as cents,
        o.own_id, o.own_name, o.own_key
      from live o
      join public.order_payments p on p.order_id = o.order_id
      where p.order_id = any (array(select l.order_id from live l))
    ),
    parts as (
      select
        l.shift_id,
        l.order_id,
        case
          when (l.payment_method_id is null and l.name is null) or (l.name is null and l.payment_method_id = l.own_id) then l.own_key
          else reporting.method_key(l.payment_method_id, l.raw_name)
        end as key,
        case
          when (l.payment_method_id is null and l.name is null) or (l.name is null and l.payment_method_id = l.own_id) then l.own_id
          else l.payment_method_id
        end as method_id,
        case
          when (l.payment_method_id is null and l.name is null) or (l.name is null and l.payment_method_id = l.own_id)
            then coalesce(l.own_name, 'Not recorded')
          else coalesce(l.name, 'Not recorded')
        end as label,
        l.created_at as at,
        l.cents
      from ledger l
      union all
      select o.shift_id, o.order_id, o.own_key, o.own_id, coalesce(o.own_name, 'Not recorded'), o.placed_at, o.collected_cents - o.ledger_cents
      from live o
      where o.collected_cents - o.ledger_cents <> 0
    ),
    aliases as (
      select p.shift_id, 'name:' || reporting.fold_name(p.label) as name_key, min(p.key) as id_key
      from parts p
      where p.key like 'id:%' and p.label <> 'Not recorded'
      group by 1, 2
      having count(distinct p.key) = 1
    ),
    keyed as (
      select
        p.shift_id,
        p.order_id,
        coalesce(a.id_key, p.key) as key,
        p.label,
        p.at,
        p.cents
      from parts p
      left join aliases a on a.shift_id = p.shift_id and a.name_key = p.key
    ),
    slices as (
      select k.shift_id, k.order_id, k.key
      from keyed k
      group by k.shift_id, k.order_id, k.key
      having sum(k.cents) <> 0
    ),
    buckets as (
      select
        k.shift_id,
        k.key,
        (array_agg(k.label order by (k.label <> 'Not recorded') desc, k.at desc, k.label collate "C"))[1] as label,
        sum(k.cents)::bigint as cents,
        count(distinct k.order_id) as orders
      from keyed k
      join slices s on s.shift_id = k.shift_id and s.order_id = k.order_id and s.key = k.key
      group by k.shift_id, k.key
    )
    select coalesce(jsonb_object_agg(t.shift_id::text, jsonb_build_object(
             'orders', t.orders,
             'netCents', t.net,
             'payments', coalesce((
               select jsonb_agg(jsonb_build_object('key', b.key, 'label', b.label, 'cents', b.cents, 'count', b.orders)
                                order by b.cents desc, b.label collate "C", b.key)
                 from buckets b where b.shift_id = t.shift_id), '[]'::jsonb))), '{}'::jsonb)
      from totals t
  $q$ into v
  using p_tenant, v_from, v_to, p_shift_ids;
  return v;
end;
$fn$;

revoke all on function cash.drawers_totals(uuid, uuid[]) from public, anon, authenticated;
grant execute on function cash.drawers_totals(uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- report_shift_drawer_totals(p_shift_ids): the Shifts table's rows.
-- ---------------------------------------------------------------------------
create or replace function public.report_shift_drawer_totals(p_shift_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.staff_shifts%rowtype;
  v_to timestamptz;
  v_reach boolean;
  v_manager boolean;
  v_wanted uuid[];
  v_row jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_add jsonb := '{}'::jsonb;
  v_sums jsonb := '{}'::jsonb;
  v_tenant uuid;
  v_ids_json jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in to see shift sales.' using errcode = '42501';
  end if;
  v_wanted := array(select distinct x from unnest(coalesce(p_shift_ids, '{}'::uuid[])) as u(x) where x is not null);
  if cardinality(v_wanted) > 100 then
    raise exception 'Ask for at most 100 drawers at a time.' using errcode = '22023';
  end if;
  -- Who may see what, per drawer; the ones to add up are collected per store.
  for s in
    select * from public.staff_shifts where id = any (v_wanted) order by opened_at desc
  loop
    v_reach := public.app_user_may_reach_branch(s.tenant_id, s.outlet_id);
    v_manager := v_reach and public.app_user_manages_cash(s.tenant_id);
    continue when not (v_manager or (v_reach and s.staff_user_id = v_uid));
    v_to := coalesce(s.closed_at, now());
    if cash.tenant_order_backend(s.tenant_id) is distinct from 'platform' then
      v_row := jsonb_build_object('status', 'unavailable');
    elsif v_to - s.opened_at > interval '93 days' then
      v_row := jsonb_build_object('status', 'too_long');
    elsif s.is_blind and s.status = 'open' and not v_manager
          and not exists (select 1 from public.shift_counts c where c.shift_id = s.id) then
      v_row := jsonb_build_object('status', 'hidden');
    else
      v_row := jsonb_build_object('status', 'ok');
      v_add := v_add || jsonb_build_object(s.tenant_id::text, coalesce(v_add -> s.tenant_id::text, '[]'::jsonb) || to_jsonb(s.id));
    end if;
    v_rows := v_rows || jsonb_build_array(v_row || jsonb_build_object('shiftId', s.id));
  end loop;

  -- One pass per store for every drawer to add up.
  for v_tenant, v_ids_json in select key::uuid, value from jsonb_each(v_add) loop
    v_sums := v_sums || cash.drawers_totals(v_tenant, array(select jsonb_array_elements_text(v_ids_json)::uuid));
  end loop;

  select coalesce(jsonb_agg(
           case when r ->> 'status' = 'ok'
                then r || coalesce(v_sums -> (r ->> 'shiftId'), '{"orders": 0, "netCents": 0, "payments": []}'::jsonb)
                else r end
           order by ord), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(v_rows) with ordinality as e(r, ord);
  return jsonb_build_object('shifts', v_rows);
end;
$$;

comment on function public.report_shift_drawer_totals(uuid[]) is
  'Cash > Shifts rows: each drawer''s own cashier''s sales (orders, net, payments), the figures of report_shift_sales p_scope cashier. Holder or cash_manage with branch reach; others left out. ≤ 100 distinct drawers. Blind+open+uncounted non-manager: hidden; non-platform: unavailable; > 93 days: too_long. 20261219100000.';

revoke all on function public.report_shift_drawer_totals(uuid[]) from public, anon;
grant execute on function public.report_shift_drawer_totals(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- report_sales_outside_drawers: the "Online and other orders" line.
-- ---------------------------------------------------------------------------
create or replace function public.report_sales_outside_drawers(
  p_tenant uuid, p_from timestamptz, p_to timestamptz, p_outlet uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ids uuid[];
  v jsonb;
begin
  if p_tenant is null or p_from is null or p_to is null then
    raise exception 'A report needs a store and a time window.' using errcode = '22023';
  end if;
  if p_to <= p_from then
    raise exception 'A report''s window must end after it starts.' using errcode = '22023';
  end if;
  if p_to - p_from > interval '93 days' then
    raise exception 'A report covers at most 93 days.' using errcode = '22023';
  end if;
  if v_uid is null or not public.app_user_has_permission(p_tenant, 'reports') then
    raise exception 'Sales reports need the Reports permission.' using errcode = '42501';
  end if;
  if not (public.app_user_may_reach_branch(p_tenant, p_outlet)
          or exists (select 1 from public.app_users au where au.user_id = v_uid and au.role = 'superadmin')) then
    raise exception 'This account can only see its own branch.' using errcode = '42501';
  end if;
  if p_outlet is not null and not exists (select 1 from public.outlets o where o.id = p_outlet and o.tenant_id = p_tenant) then
    raise exception 'That branch belongs to a different store.' using errcode = '42501';
  end if;
  if cash.tenant_order_backend(p_tenant) is distinct from 'platform' then
    return jsonb_build_object('source', 'unavailable');
  end if;

  -- Every order in the window (at the branch asked for) that no drawer holds,
  -- live or not: the sums below keep the live ones, as everywhere else. The
  -- branch is applied here, so the figures read the store window narrowed to
  -- these ids, like cash.cashier_sales.
  execute $q$
    select coalesce(array_agg(o.id), '{}'::uuid[])
      from public.orders o
     where o.tenant_id = $1
       and o.created_at >= $2 and o.created_at < $3
       and ($4::uuid is null or cash.order_outlet(o.outlet_id, o.customer_data) is not distinct from $4)
       and not (
         o.source = 'pos'
         and cash.pos_cashier(o.customer_data) <> ''
         and exists (
           select 1 from public.staff_shifts s
            where s.tenant_id = $1
              and s.staff_user_id is not null
              and s.staff_user_id::text = cash.pos_cashier(o.customer_data)
              and cash.order_outlet(o.outlet_id, o.customer_data) is not distinct from s.outlet_id::text
              and o.created_at >= s.opened_at
              and o.created_at < coalesce(s.closed_at, now())))
  $q$ into v_ids
  using p_tenant, p_from, p_to, p_outlet::text;

  execute $q$
    with t as (
      select count(*) as orders, coalesce(sum(f.net_cents), 0)::bigint as net
        from reporting.order_figures($1, $2, $3, null, false) f
       where f.order_id = any ($4) and f.is_live
    )
    select jsonb_build_object(
      'source', 'server',
      'orders', (select t.orders from t),
      'netCents', (select t.net from t),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object('key', p.method_key, 'label', p.label, 'cents', p.cents, 'count', p.orders)
                         order by p.cents desc, p.label collate "C", p.method_key)
          from reporting.payment_buckets_of($1, $2, $3, null, false, $4) p), '[]'::jsonb))
  $q$ into v
  using p_tenant, p_from, p_to, v_ids;
  return v;
end;
$$;

comment on function public.report_sales_outside_drawers(uuid, timestamptz, timestamptz, uuid) is
  'Cash > Shifts "Online and other orders": live orders in [p_from, p_to) that no drawer holds (the drawer rule of cash.cashier_order_ids), with orders, net and payments. Needs reports; branch-locked callers only their branch; ≤ 93 days. 20261219100000.';

revoke all on function public.report_sales_outside_drawers(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.report_sales_outside_drawers(uuid, timestamptz, timestamptz, uuid) to authenticated;

-- ===========================================================================
-- Rollback (manual)
-- ===========================================================================
-- drop function if exists public.report_sales_outside_drawers(uuid, timestamptz, timestamptz, uuid);
-- drop function if exists public.report_shift_drawer_totals(uuid[]);
-- drop function if exists cash.drawers_totals(uuid, uuid[]);
