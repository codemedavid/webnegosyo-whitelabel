-- A recipe describes a yield. Only a confirmed batch moves stock. Keep the
-- existing client guard: neither leg may be entered directly by a client.
alter table public.stock_movements drop constraint stock_movements_reason_ck,
  add constraint stock_movements_reason_ck check (reason in
    ('receive','stocktake','waste','sale','void','transfer_out','transfer_in','prep_in','prep_out')) not valid;

create or replace function public.inventory_prep_batch(
  p_tenant uuid, p_item uuid, p_outlet uuid, p_quantity numeric,
  p_request_id uuid, p_expected jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recipe public.recipes%rowtype;
  prior public.stock_movements%rowtype;
  output record;
  input record;
  inputs jsonb;
  plan jsonb;
  batch_yield numeric;
  available numeric;
  batch_id uuid := gen_random_uuid();
begin
  if actor is null or not coalesce(public.app_user_has_permission(p_tenant, 'inventory')
      and public.app_user_may_reach_branch(p_tenant, p_outlet), false)
      or not exists (select 1 from public.tenants where id=p_tenant and inventory_enabled)
      or (p_outlet is not null and not exists (
        select 1 from public.outlets where id=p_outlet and tenant_id=p_tenant and is_active)) then
    raise exception 'You need inventory permission at this location.' using errcode='42501';
  end if;
  if p_quantity is null or p_quantity <= 0 or p_quantity >= 1e12 or p_quantity <> round(p_quantity,4) then
    raise exception 'Enter a positive quantity with up to four decimal places.';
  end if;

  -- Serialize retries, including a response lost after commit. Never use
  -- INSERT ON CONFLICT DO NOTHING here: BEFORE INSERT already moved stock.
  if p_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || p_request_id::text,0));
    select * into prior from public.stock_movements
      where tenant_id=p_tenant and client_request_id=p_request_id;
    if found then
      if prior.reason='prep_in' and prior.inventory_item_id=p_item and prior.created_by=actor
          and prior.outlet_id is not distinct from p_outlet and prior.quantity_delta=p_quantity then
        return jsonb_build_object('recorded',true,'id',prior.id,'retry',true);
      end if;
      raise exception 'This request was already used. Check stock history.';
    end if;
  end if;

  select * into recipe from public.recipes
    where tenant_id=p_tenant and target_type='prep_item' and prep_item_id=p_item for update;
  if not found or recipe.yield_quantity is null or recipe.yield_quantity <= 0 or recipe.yield_unit_id is null then
    raise exception 'Save a prep recipe with a positive yield first.';
  end if;
  perform 1 from public.recipe_components where tenant_id=p_tenant and recipe_id=recipe.id for share;
  if not found then raise exception 'Add ingredients to this prep recipe first.'; end if;

  -- Same item locks as apply_stock_movement, in stable order. A shortage
  -- cannot be covered from a different branch or the store-wide roll-up.
  perform 1 from public.inventory_items i where i.tenant_id=p_tenant and
    (i.id=p_item or i.id in (select c.inventory_item_id from public.recipe_components c
      where c.tenant_id=p_tenant and c.recipe_id=recipe.id)) order by i.id for update;
  perform 1 from public.inventory_units u where u.tenant_id=p_tenant and
    u.id in (select c.unit_id from public.recipe_components c where c.recipe_id=recipe.id
             union select i.stock_unit_id from public.inventory_items i join public.recipe_components c
               on i.id=c.inventory_item_id where c.recipe_id=recipe.id) for share;
  select i.name,i.stock_unit_id,u.abbreviation,u.dimension,u.to_base_factor,
         y.dimension as yield_dimension,y.to_base_factor as yield_factor
    into output from public.inventory_items i
    join public.inventory_units u on u.id=i.stock_unit_id and u.tenant_id=i.tenant_id
    join public.inventory_units y on y.id=recipe.yield_unit_id and y.tenant_id=i.tenant_id
   where i.tenant_id=p_tenant and i.id=p_item and i.is_prep and i.is_active for share of u,y;
  if not found or (output.dimension='count') <> (output.yield_dimension='count') then
    raise exception 'Check the active prep item and its yield unit.';
  end if;
  batch_yield := recipe.yield_quantity * output.yield_factor / output.to_base_factor;

  -- Convert each line before grouping repeated ingredients. Round once to
  -- the ledger precision. A nested prep is taken from its own shelf.
  with lines as (
    select c.inventory_item_id as id, i.name,i.stock_unit_id,u.abbreviation,
      coalesce(i.is_active and c.inventory_item_id<>p_item and c.quantity>0
        and (u.dimension='count')=(v.dimension='count'), false) as valid,
      c.quantity * v.to_base_factor / u.to_base_factor as amount
    from public.recipe_components c
    left join public.inventory_items i on i.id=c.inventory_item_id and i.tenant_id=p_tenant
    left join public.inventory_units u on u.id=i.stock_unit_id and u.tenant_id=p_tenant
    left join public.inventory_units v on v.id=c.unit_id and v.tenant_id=p_tenant
    where c.recipe_id=recipe.id and c.tenant_id=p_tenant
  ), totals as (
    select id,name,stock_unit_id,abbreviation,
      case when bool_and(valid) then round(sum(amount)*p_quantity/batch_yield,4) end as qty
    from lines group by id,name,stock_unit_id,abbreviation
  )
  select jsonb_agg(jsonb_build_object('id',id,'name',name,'unitId',stock_unit_id,
    'unit',abbreviation,'quantity',qty) order by id) into inputs from totals;
  if inputs is null or exists (select 1 from jsonb_array_elements(inputs) x
      where coalesce((x->>'quantity')::numeric,0)<=0 or (x->>'quantity')::numeric>=1e12) then
    raise exception 'Check the ingredient quantities, active items and compatible units in the prep recipe.';
  end if;
  plan := jsonb_build_object('item',p_item,'outlet',p_outlet,'quantity',p_quantity,
    'unitId',output.stock_unit_id,'unit',output.abbreviation,'inputs',inputs);
  if p_request_id is null then return plan; end if;
  if plan is distinct from p_expected then
    raise exception 'The recipe or quantity changed. Review the batch again.';
  end if;

  for input in select * from jsonb_to_recordset(inputs) as x(id uuid,name text,"unitId" uuid,unit text,quantity numeric)
  loop
    select current_qty into available from public.inventory_stock
      where tenant_id=p_tenant and inventory_item_id=input.id and outlet_id is not distinct from p_outlet;
    if coalesce(available,0)<input.quantity then
      raise exception 'Not enough % here. Need % %, have % %.',input.name,trim_scale(input.quantity),input.unit,
        trim_scale(coalesce(available,0)),input.unit;
    end if;
    insert into public.stock_movements(tenant_id,outlet_id,inventory_item_id,reason,quantity_delta,
      entered_quantity,entered_unit_id,created_by,note)
    values (p_tenant,p_outlet,input.id,'prep_out',-input.quantity,input.quantity,input."unitId",actor,
      'For ' || output.name || ' · Batch ' || batch_id::text);
  end loop;
  insert into public.stock_movements(id,tenant_id,outlet_id,inventory_item_id,reason,quantity_delta,
    entered_quantity,entered_unit_id,created_by,client_request_id,note)
  values (batch_id,p_tenant,p_outlet,p_item,'prep_in',p_quantity,p_quantity,output.stock_unit_id,
    actor,p_request_id,'Batch ' || batch_id::text);
  return jsonb_build_object('recorded',true,'id',batch_id);
end;
$$;
revoke all on function public.inventory_prep_batch(uuid,uuid,uuid,numeric,uuid,jsonb) from public,anon;
grant execute on function public.inventory_prep_batch(uuid,uuid,uuid,numeric,uuid,jsonb) to authenticated;
