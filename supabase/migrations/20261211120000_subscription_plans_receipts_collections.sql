-- Subscriptions everyone can see (docs/plans/2026-12-11-subscriptions-everyone-can-see.md).
--
-- Additive only: new columns default to "nothing confirmed", new tables start
-- empty. No existing row is changed (owner 2026-10-14: no live data repairs);
-- the owner confirms each store's plan from the worklist instead.
--
--  1. tenant_subscriptions: the plan each store agreed to, how many months one
--     bill buys, the price of that bill, and who on the team asks this store.
--  2. subscription_payment_submissions: a merchant's "I paid, here's the
--     receipt". Reviewed by the team within 3 days. Approving one writes the
--     ledger through the same markPaid path as "Mark paid".
--  3. subscription_collection_contacts: the team's log of asking a store.
--  4. subscription_notices: the reminder outbox. Its UNIQUE key is the
--     once-only guarantee for every reminder step and channel.
--  5. Private bucket subscription-receipts (service role only, like
--     expense-receipts).
--
-- Every write to the new tables is service role. Merchants read their own
-- receipts; nobody on a client role writes billing.

-- ---------------------------------------------------------------------------
-- 1. The agreed plan
-- ---------------------------------------------------------------------------

alter table public.tenant_subscriptions
  add column if not exists plan_code text,
  add column if not exists billing_months smallint not null default 1,
  add column if not exists cycle_price_php numeric(10, 2),
  add column if not exists collector_user_id uuid references auth.users(id) on delete set null,
  add column if not exists plan_confirmed_at timestamptz,
  add column if not exists plan_confirmed_by uuid references auth.users(id) on delete set null;

alter table public.tenant_subscriptions
  drop constraint if exists tenant_subscriptions_plan_code_check,
  add constraint tenant_subscriptions_plan_code_check check (
    plan_code is null or plan_code in (
      'monthly_649', 'monthly_999', 'monthly_1499',
      'six_month_full', 'six_month_installment', 'custom', 'free'
    )
  ),
  drop constraint if exists tenant_subscriptions_billing_months_check,
  add constraint tenant_subscriptions_billing_months_check check (billing_months between 1 and 12),
  drop constraint if exists tenant_subscriptions_cycle_price_check,
  add constraint tenant_subscriptions_cycle_price_check check (cycle_price_php is null or cycle_price_php >= 0);

comment on column public.tenant_subscriptions.plan_code is
  'The plan the owner CONFIRMED for this store (src/lib/billing/plans.ts). NULL = not confirmed: '
  'the store gets no reminders and sits under "Set plan" on the worklist.';
comment on column public.tenant_subscriptions.billing_months is
  'Months one bill buys: 1 for monthly and installment plans, 6 (or 7 with a bonus month) for prepaid.';
comment on column public.tenant_subscriptions.cycle_price_php is
  'Amount of one bill. NULL = monthly_price_php x billing_months.';
comment on column public.tenant_subscriptions.collector_user_id is
  'The team member who asks this store for payment (worklist "Mine").';

create index if not exists tenant_subscriptions_collector_idx
  on public.tenant_subscriptions (collector_user_id) where collector_user_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Receipts a merchant sends
-- ---------------------------------------------------------------------------

create table if not exists public.subscription_payment_submissions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  submitted_by uuid references auth.users(id) on delete set null,
  amount_php numeric(10, 2) not null,
  method text not null,
  reference text not null,
  paid_on date not null,
  receipt_path text,
  note text,
  status text not null default 'pending',
  review_due_at timestamptz not null default (now() + interval '3 days'),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  payment_id uuid references public.subscription_payments(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint subscription_payment_submissions_status_check
    check (status in ('pending', 'approved', 'rejected')),
  constraint subscription_payment_submissions_method_check
    check (method in ('gcash', 'bank', 'cash', 'other')),
  constraint subscription_payment_submissions_amount_check
    check (amount_php > 0 and amount_php <= 100000),
  constraint subscription_payment_submissions_reference_check
    check (char_length(btrim(reference)) between 4 and 64),
  constraint subscription_payment_submissions_note_check
    check (note is null or char_length(note) <= 500),
  constraint subscription_payment_submissions_reject_reason_check
    check (reject_reason is null or char_length(reject_reason) <= 300),
  -- <tenant>/<submission>.<ext>, so a path can never point at another store's file.
  constraint subscription_payment_submissions_receipt_path_check
    check (receipt_path is null or receipt_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  constraint subscription_payment_submissions_review_check
    check ((status = 'pending') = (reviewed_at is null))
);

-- The same transfer reference can't be sent twice (two uploads of one GCash
-- receipt, or one receipt claimed by two stores). A rejected one frees it.
create unique index if not exists subscription_payment_submissions_reference_uniq
  on public.subscription_payment_submissions (method, lower(btrim(reference)))
  where status <> 'rejected';

create index if not exists subscription_payment_submissions_tenant_idx
  on public.subscription_payment_submissions (tenant_id, created_at desc);
create index if not exists subscription_payment_submissions_pending_idx
  on public.subscription_payment_submissions (review_due_at) where status = 'pending';

alter table public.subscription_payment_submissions enable row level security;

-- Read: the owner and store-wide admins of THIS store (app_user_may_reach_branch
-- with a NULL branch = store-wide only). A branch-locked account sees none.
drop policy if exists subscription_payment_submissions_select_store on public.subscription_payment_submissions;
create policy subscription_payment_submissions_select_store on public.subscription_payment_submissions
  for select to authenticated
  using (public.app_user_may_reach_branch(tenant_id, null));

revoke insert, update, delete, truncate on public.subscription_payment_submissions from anon, authenticated;
revoke all on public.subscription_payment_submissions from anon;
grant select on public.subscription_payment_submissions to authenticated;

comment on table public.subscription_payment_submissions is
  'A merchant''s "I paid" with its receipt. Inserted by the server (service role) after checking the '
  'caller is the owner or a store-wide admin; reviewed by the team (subscriptions.edit) within 3 days. '
  'Approval writes subscription_payments through markPaid and links payment_id.';

-- ---------------------------------------------------------------------------
-- 3. The team's contact log
-- ---------------------------------------------------------------------------

create table if not exists public.subscription_collection_contacts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  staff_user_id uuid references auth.users(id) on delete set null,
  channel text not null,
  note text,
  promised_on date,
  next_follow_up date,
  created_at timestamptz not null default now(),
  constraint subscription_collection_contacts_channel_check
    check (channel in ('messenger', 'sms', 'call', 'email', 'in_person', 'other')),
  constraint subscription_collection_contacts_note_check
    check (note is null or char_length(note) <= 1000)
);

create index if not exists subscription_collection_contacts_tenant_idx
  on public.subscription_collection_contacts (tenant_id, created_at desc);

alter table public.subscription_collection_contacts enable row level security;
revoke all on public.subscription_collection_contacts from anon, authenticated;

comment on table public.subscription_collection_contacts is
  'Who on the team asked which store for payment, how, and what they promised. Service role only '
  '(the superadmin console checks subscriptions.view / subscriptions.edit).';

-- ---------------------------------------------------------------------------
-- 4. Reminder outbox
-- ---------------------------------------------------------------------------

create table if not exists public.subscription_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  due_day date not null,
  step text not null,
  channel text not null,
  status text not null default 'claimed',
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint subscription_notices_step_check
    check (step in ('d-7', 'd-3', 'd0', 'late3', 'late7')),
  constraint subscription_notices_channel_check
    check (channel in ('email', 'push')),
  constraint subscription_notices_status_check
    check (status in ('claimed', 'sent', 'skipped', 'failed')),
  constraint subscription_notices_once unique (tenant_id, due_day, step, channel)
);

create index if not exists subscription_notices_tenant_idx
  on public.subscription_notices (tenant_id, created_at desc);

alter table public.subscription_notices enable row level security;
revoke all on public.subscription_notices from anon, authenticated;

comment on table public.subscription_notices is
  'One row per reminder step and channel for a bill (due_day). The UNIQUE key is the once-only '
  'claim: a second tick inserts nothing and sends nothing. Service role only.';

-- ---------------------------------------------------------------------------
-- 5. Receipt files
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('subscription-receipts', 'subscription-receipts', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Rollback (manual):
--   delete from storage.buckets where id = 'subscription-receipts';  -- empty it first
--   drop table public.subscription_notices;
--   drop table public.subscription_collection_contacts;
--   drop table public.subscription_payment_submissions;
--   alter table public.tenant_subscriptions
--     drop column plan_code, drop column billing_months, drop column cycle_price_php,
--     drop column collector_user_id, drop column plan_confirmed_at, drop column plan_confirmed_by;
