-- Find an auth login by email, for the superadmin "Add Admin User" dialog.
--
-- When removing a store user, deleting its auth login can be refused for good
-- (append-only history such as loyalty_program_versions.created_by blocks the
-- ON DELETE SET NULL). Re-adding the same email then needs the leftover
-- login's id so it can be reused (src/lib/auth/detached-login.ts).
--
-- The admin API has no lookup by email, and its user list fails on this
-- project ("Database error finding users": 88 rows inserted by SQL carry NULL
-- token columns GoTrue cannot scan). This reads auth.users directly instead.
--
-- Service role only: an email → id oracle must never reach anon/authenticated.

create or replace function public.auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
  from auth.users u
  where lower(u.email) = lower(btrim(p_email))
    and u.deleted_at is null
  order by u.created_at
  limit 1
$$;

revoke all on function public.auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.auth_user_id_by_email(text) to service_role;

comment on function public.auth_user_id_by_email(text) is
  'Service role only. Auth login id for an email (case-insensitive), or NULL. Used to reuse a store login whose delete was refused.';
