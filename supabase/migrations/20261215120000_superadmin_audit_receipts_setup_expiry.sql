-- Super admin client management (mobile console parity), three small pieces:
--
-- 1. platform_audit_log — who changed a client's billing or standing, and from
--    what to what. Pausing a store, changing its price, its due day, its branch
--    or seat allowances, or switching it off used to leave no trace: the
--    payment ledger records payments only. Service role only: the web console
--    and the mobile bridge write it after their own permission check.
-- 2. subscription_payments.receipt_path + the private `subscription-receipts`
--    bucket — an optional photo of the GCash/bank proof on a recorded payment.
--    The object path is `<tenant_id>/<uuid>.<ext>`; only the service role
--    reads or writes the bucket (signed links, ID-photo pattern 20261014160000).
-- 3. store_onboardings.token_expires_at — a paid buyer's set-up link used to
--    work forever. New links carry an expiry; NULL (links issued before this
--    migration) keeps working until it is reissued, so nobody mid-set-up is
--    locked out by the deploy.

-- ============================================
-- 1. Audit log
-- ============================================
create table if not exists public.platform_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  tenant_id uuid references public.tenants(id) on delete set null,
  action text not null check (char_length(action) between 1 and 80),
  before jsonb,
  after jsonb,
  -- 'web' (console) or 'app' (mobile bridge). Free text, checked for shape.
  source text check (source is null or source ~ '^[a-z_]{1,20}$'),
  created_at timestamptz not null default now()
);

create index if not exists platform_audit_log_tenant_created_idx
  on public.platform_audit_log (tenant_id, created_at desc);
create index if not exists platform_audit_log_created_idx
  on public.platform_audit_log (created_at desc);

alter table public.platform_audit_log enable row level security;
revoke all on public.platform_audit_log from anon, authenticated;

comment on table public.platform_audit_log is
  'Who changed a client''s billing or standing (pause, price, due day, allowances, active). '
  'Append-only by convention; service role only.';

-- ============================================
-- 2. Payment receipts
-- ============================================
alter table public.subscription_payments
  add column if not exists receipt_path text;

alter table public.subscription_payments
  drop constraint if exists subscription_payments_receipt_path_check;
alter table public.subscription_payments
  add constraint subscription_payments_receipt_path_check
  check (
    receipt_path is null
    or receipt_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'
  );

comment on column public.subscription_payments.receipt_path is
  'Object path in the private subscription-receipts bucket (<tenant_id>/<uuid>.<ext>), or NULL.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('subscription-receipts', 'subscription-receipts', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ============================================
-- 3. Set-up link expiry
-- ============================================
alter table public.store_onboardings
  add column if not exists token_expires_at timestamptz;

comment on column public.store_onboardings.token_expires_at is
  'When the buyer''s set-up link stops opening the wizard. NULL = issued before expiry existed.';

-- ============================================
-- Rollback (manual)
-- ============================================
-- alter table public.store_onboardings drop column if exists token_expires_at;
-- (Empty the bucket through the Storage API first.)
-- delete from storage.buckets where id = 'subscription-receipts';
-- alter table public.subscription_payments drop constraint if exists subscription_payments_receipt_path_check;
-- alter table public.subscription_payments drop column if exists receipt_path;
-- drop table if exists public.platform_audit_log;
