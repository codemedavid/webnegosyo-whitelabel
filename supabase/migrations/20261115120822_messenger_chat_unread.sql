-- Unread chats + "a customer wrote" pushes (2026-11-16).
--
-- The app's Chats badge counted open orders whose customer's last_inbound_at
-- was after the order. last_inbound_at moves on every button tap too, so a
-- customer tapping "Confirm order" lit the badge, and nothing ever cleared it:
-- opening the chat changed no data.
--
-- 1. last_customer_message_at: when the customer last WROTE something a person
--    should read (text, photo, sticker, file). Button taps and opening the chat
--    from a link don't move it. Written by the webhook (service role) only.
-- 2. staff_read_at: when someone on the team last read the chat (opened it in
--    the app, or answered from the app / Page Inbox). Shared by the store, like
--    Page Inbox's read state. Unread = last_customer_message_at > staff_read_at.
--    Staff move it only through messenger_mark_chat_read (forward only, the
--    server clock, only on a chat the caller may read).
-- 3. message_alert_at: when the store's phones were last buzzed for this chat's
--    messages. Service role only (never granted): the once-per-quiet-period
--    claim for the "Ana wrote" push (see src/lib/messenger/staff-alert-deps.ts).
--    messenger_claim_message_alert(session, gap) takes it in one statement:
--    never pushed, the last push is older than the gap, or someone read the
--    chat since the last push. Service role only.
-- 4. messenger_unread_chats(tenant): the badge. SECURITY INVOKER, so the chats
--    policy (app_user_may_read_messenger_chat) decides which chats count.
--    Bounded to 7 days (Meta's reply window is 24 hours anyway).
-- 5. messenger_chats returns the two readable columns (list rows show bold
--    while unread) and takes p_waiting_only: the chats still waiting for a
--    person, longest wait first, however far down the newest-first list they
--    fell (the list put them on top only when they were on its first page).
--    Same body otherwise; the signature changes, so it is dropped and created
--    again in this transaction (20261115073959 did the same). Callers that
--    name only the first three arguments (app 1.0.21) keep working.

alter table public.messenger_sessions
  add column if not exists last_customer_message_at timestamptz,
  add column if not exists staff_read_at timestamptz,
  add column if not exists message_alert_at timestamptz;

comment on column public.messenger_sessions.last_customer_message_at is
  'When the customer last wrote something a person should read (not a button tap). Service role writes only.';
comment on column public.messenger_sessions.staff_read_at is
  'When someone on the team last read this chat. Moved forward by messenger_mark_chat_read or by a staff reply.';
comment on column public.messenger_sessions.message_alert_at is
  'When the store''s phones were last pushed for this chat''s messages (service role only).';

grant select (last_customer_message_at, staff_read_at) on public.messenger_sessions to authenticated;

create index if not exists messenger_sessions_unread_idx
  on public.messenger_sessions (tenant_id, last_customer_message_at)
  where last_customer_message_at is not null;

-- Opening a chat marks it read for the store. Returns the stored time, or NULL
-- when the caller may not read this chat (nothing is written).
create or replace function public.messenger_mark_chat_read(p_session_id uuid)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_read_at timestamptz;
begin
  update public.messenger_sessions s
     set staff_read_at = greatest(coalesce(s.staff_read_at, '-infinity'::timestamptz), now())
   where s.id = p_session_id
     and public.app_user_may_read_messenger_chat(s.tenant_id, s.psid)
  returning s.staff_read_at into v_read_at;
  return v_read_at;
end;
$$;

revoke all on function public.messenger_mark_chat_read(uuid) from public, anon;
grant execute on function public.messenger_mark_chat_read(uuid) to authenticated, service_role;

create or replace function public.messenger_claim_message_alert(p_session_id uuid, p_gap_seconds integer default 600)
returns boolean
language sql
volatile
security invoker
set search_path = ''
as $$
  with claimed as (
    update public.messenger_sessions s
       set message_alert_at = now()
     where s.id = p_session_id
       and (
         s.message_alert_at is null
         or s.message_alert_at < now() - make_interval(secs => greatest(coalesce(p_gap_seconds, 600), 0))
         or (s.staff_read_at is not null and s.staff_read_at > s.message_alert_at)
       )
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.messenger_claim_message_alert(uuid, integer) from public, anon, authenticated;
grant execute on function public.messenger_claim_message_alert(uuid, integer) to service_role;

create or replace function public.messenger_unread_chats(p_tenant_id uuid)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::integer
    from public.messenger_sessions s
   where s.tenant_id = p_tenant_id
     and s.last_customer_message_at > now() - interval '7 days'
     and s.last_customer_message_at > coalesce(s.staff_read_at, '-infinity'::timestamptz);
$$;

revoke all on function public.messenger_unread_chats(uuid) from public, anon;
grant execute on function public.messenger_unread_chats(uuid) to authenticated, service_role;

drop function if exists public.messenger_chats(uuid, integer, timestamptz);
drop function if exists public.messenger_chats(uuid, integer, timestamptz, boolean);

create function public.messenger_chats(
  p_tenant_id uuid, p_limit integer default 30, p_before timestamptz default null, p_waiting_only boolean default false
)
returns table (
  session_id uuid,
  first_name text,
  last_name text,
  profile_pic_url text,
  last_message_at timestamptz,
  last_message_preview text,
  last_inbound_at timestamptz,
  bot_paused_until timestamptz,
  order_id uuid,
  order_daily_number integer,
  order_status text,
  order_created_at timestamptz,
  needs_reply_since timestamptz,
  last_customer_message_at timestamptz,
  staff_read_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.id, s.first_name, s.last_name, s.profile_pic_url, s.last_message_at, s.last_message_preview,
         s.last_inbound_at, s.bot_paused_until,
         o.id, o.daily_number, o.status, o.created_at,
         s.needs_reply_since,
         s.last_customer_message_at, s.staff_read_at
    from public.messenger_sessions s
    left join lateral (
      select o.id, o.daily_number, o.status::text as status, o.created_at
        from public.orders o
       where o.tenant_id = s.tenant_id
         and o.customer_data ? 'messenger_psid'
         and o.customer_data ->> 'messenger_psid' = s.psid
       order by o.created_at desc
       limit 1
    ) o on true
   where s.tenant_id = p_tenant_id
     and s.last_message_at is not null
     and (p_before is null or s.last_message_at < p_before)
     and (not coalesce(p_waiting_only, false) or s.needs_reply_since is not null)
   order by case when coalesce(p_waiting_only, false) then s.needs_reply_since end asc nulls last,
            s.last_message_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 50);
$$;

revoke all on function public.messenger_chats(uuid, integer, timestamptz, boolean) from public, anon;
grant execute on function public.messenger_chats(uuid, integer, timestamptz, boolean) to authenticated, service_role;
