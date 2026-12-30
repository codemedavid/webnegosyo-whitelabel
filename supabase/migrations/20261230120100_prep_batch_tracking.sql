-- A first batch establishes a real shelf just like a delivery. Reuse the
-- ledger's existing opening correction for pre-tracking sales. Keep these
-- triggers specific to prep_in so other stock operations are unchanged.
create or replace function inventory_private.open_prep_tracking()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform inventory_private.open_shelf_tracking(
    new.tenant_id, new.inventory_item_id, new.outlet_id, new.created_by, new.created_at
  );
  return new;
end;
$$;
revoke all on function inventory_private.open_prep_tracking() from public, anon, authenticated;

create trigger stock_movements_06_open_prep_tracking
  before insert on public.stock_movements for each row
  when (new.reason = 'prep_in')
  execute function inventory_private.open_prep_tracking();

create trigger stock_movements_mark_prep_counted
  after insert on public.stock_movements for each row
  when (new.reason = 'prep_in')
  execute function public.stock_movements_mark_counted();
