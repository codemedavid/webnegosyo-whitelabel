-- ===========================================================================
-- Record a ledger row when a staff session marks a non-POS order PAID.
--
-- Hadassah's Atelier, 2026-12-12 & 2026-12-13:
--   Web orders paid by GCash / Maribank / Card (e.g. Order #6 ₱150 Maribank,
--   Order #12 ₱230 Gcash, Order #5 ₱1,105 Debit/Credit Card) were confirmed
--   via "Yes — payment received", which only updated orders.payment_status =
--   'paid' without inserting an order_payments row. Reports (payment_buckets)
--   still showed them via its collected_cents - ledger_cents fallback, but
--   End Shift ("Check GCash, Maya and cards" -> preview_shift_close ->
--   cash.shift_expected) and summarizeShiftDrawer only count POS orders or
--   order_payments rows recorded in the shift window — so those verified
--   online payments were silently missing from shift reconciliation.
--
-- Scope, on purpose:
--  * UPDATE of payment_status INTO 'paid' or 'verified' only.
--  * Non-POS orders only (source IS DISTINCT FROM 'pos'). POS sales already
--    carry customer_data.pos.cashierId and are counted by cash.shift_expected.
--  * Authenticated staff sessions only (auth.uid() IS NOT NULL). Automated
--    webhooks / service_role writes are untouched.
--  * Idempotent: if order_payments already has any row for this order (e.g.
--    the Collect sheet or updated app already wrote the ledger row before
--    marking paid), this trigger is a no-op — never double-counts.
--  * Requires a positive total and a recorded payment method on the order.
--  * Does not touch payment_status, so order_payments_sync_amount_paid
--    updating orders.amount_paid cannot recurse.
-- ===========================================================================

set lock_timeout = '3s';

create or replace function public.orders_record_verified_online_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_method_name text := nullif(btrim(coalesce(new.payment_method_name, '')), '');
begin
  if v_uid is null then
    return new;
  end if;
  if coalesce(new.total, 0) <= 0 then
    return new;
  end if;
  if new.payment_method_id is null and v_method_name is null then
    return new;
  end if;
  if exists (select 1 from public.order_payments p where p.order_id = new.id) then
    return new;
  end if;

  insert into public.order_payments (
    tenant_id,
    order_id,
    kind,
    amount,
    payment_method_id,
    payment_method_name,
    reference,
    recorded_by,
    outlet_id
  ) values (
    new.tenant_id,
    new.id,
    'charge',
    new.total,
    new.payment_method_id,
    v_method_name,
    nullif(btrim(coalesce(new.payment_proof_reference, '')), ''),
    v_uid,
    new.outlet_id
  );

  return new;
end;
$$;

revoke all on function public.orders_record_verified_online_payment() from public, anon, authenticated;

drop trigger if exists orders_record_verified_online_payment on public.orders;
create trigger orders_record_verified_online_payment
  after update of payment_status on public.orders
  for each row
  when (
    new.payment_status in ('paid', 'verified')
    and old.payment_status is distinct from new.payment_status
    and new.source is distinct from 'pos'
  )
  execute function public.orders_record_verified_online_payment();

-- ===========================================================================
-- Rollback (manual)
-- ===========================================================================
-- drop trigger if exists orders_record_verified_online_payment on public.orders;
-- drop function if exists public.orders_record_verified_online_payment();
