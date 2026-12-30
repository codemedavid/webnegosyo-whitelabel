-- Run as a single transaction. Only creates temporary fixture data on sample-demo.
begin;
set local statement_timeout='5s';
set local lock_timeout='500ms';
do $seed$
declare
  t uuid;
  owner_id uuid;
  g uuid := gen_random_uuid();
  brew uuid := gen_random_uuid();
  grounds uuid := gen_random_uuid();
  water uuid := gen_random_uuid();
  recipe uuid := gen_random_uuid();
begin
  select a.tenant_id,a.user_id into strict t,owner_id from public.app_users a
    join public.tenants s on s.id=a.tenant_id where s.slug='sample-demo' and a.is_owner and s.inventory_enabled;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('probe.tenant',t::text,true);
  perform set_config('probe.item',brew::text,true);
  perform set_config('probe.grounds',grounds::text,true);
  perform set_config('probe.water',water::text,true);
  select id into g from public.inventory_units where tenant_id=t and dimension='weight' and to_base_factor=1 limit 1;
  if g is null then
    insert into public.inventory_units(tenant_id,name,abbreviation,dimension,to_base_factor)
      values(t,'Test gram','t_g','weight',1) returning id into g;
  end if;
  insert into public.inventory_items(id,tenant_id,name,stock_unit_id,is_prep) values
    (grounds,t,'Probe grounds',g,false),(water,t,'Probe water',g,false),(brew,t,'Probe brew',g,true);
  insert into public.recipes(id,tenant_id,target_type,prep_item_id,yield_quantity,yield_unit_id)
    values(recipe,t,'prep_item',brew,800,g);
  insert into public.recipe_components(tenant_id,recipe_id,inventory_item_id,quantity,unit_id)
    values(t,recipe,grounds,120,g),(t,recipe,water,900,g);
  insert into public.stock_movements(tenant_id,inventory_item_id,reason,quantity_delta)
    values(t,grounds,'receive',120),(t,water,'receive',900),(t,brew,'sale',-75);
end;
$seed$;
set local role authenticated;
do $check$
declare
  t uuid := current_setting('probe.tenant')::uuid;
  brew uuid := current_setting('probe.item')::uuid;
  grounds uuid := current_setting('probe.grounds')::uuid;
  water uuid := current_setting('probe.water')::uuid;
  key uuid := gen_random_uuid();
  plan jsonb;
begin
  plan := public.inventory_prep_batch(t,brew,null,800,null,null);
  perform public.inventory_prep_batch(t,brew,null,800,key,plan);
  perform public.inventory_prep_batch(t,brew,null,800,key,plan);
  if (select count(*) from public.stock_movements where tenant_id=t and inventory_item_id in (brew,grounds,water)
      and reason in ('prep_in','prep_out')) <> 3 or
     (select count(*) from public.inventory_stock where tenant_id=t and outlet_id is null and
      ((inventory_item_id=brew and current_qty=800 and counted_at is not null) or (inventory_item_id in (grounds,water) and current_qty=0))) <> 3
    then raise exception 'Unexpected movements or balances'; end if;
end;
$check$;
select reason,quantity_delta,balance_after from public.stock_movements
 where tenant_id=current_setting('probe.tenant')::uuid and inventory_item_id in
 (current_setting('probe.item')::uuid,current_setting('probe.grounds')::uuid,current_setting('probe.water')::uuid)
 and reason in ('prep_in','prep_out');
rollback;
