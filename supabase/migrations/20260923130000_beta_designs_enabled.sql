-- Beta designs: registered storefront/checkout designs not released yet
-- (src/lib/beta-designs.ts), e.g. the BiteSpeed storefront pack.
--
-- Superadmins may always pick a beta design. This flag, set by a superadmin
-- in the tenant form, lets a store's own admins pick them too. It gates only
-- the CHOICE: a beta design already saved on a store keeps rendering.
--
-- Constant default: added as metadata only (no table rewrite), and every
-- existing store stays out of the beta.

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS beta_designs_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN tenants.beta_designs_enabled IS
  'Store admins may pick beta (unreleased) designs in the Branding Studio. Superadmins always may.';

-- Store admins must not opt their own store in. Re-create the privileged-column
-- guard (20260923120000_lock_tenant_privileged_columns.sql) with the new flag
-- added; the body is otherwise unchanged.
CREATE OR REPLACE FUNCTION public.guard_tenant_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  privileged constant text[] := array[
    'id', 'created_at', 'domain', 'slug', 'is_active',
    'mapbox_enabled', 'enable_order_management', 'lalamove_enabled',
    'menu_engineering_enabled', 'bundles_enabled', 'pairing_rules_enabled',
    'app_enabled', 'inventory_enabled', 'modifier_groups_enabled',
    'multi_branch_enabled', 'max_outlets', 'max_staff_per_branch',
    'loyverse_enabled', 'mcp_enabled', 'presell_enabled',
    'customer_hub_enabled', 'loyalty_enabled', 'loyalty_shadow',
    'qr_handoff_enabled', 'ios_app_store_id', 'android_package_name',
    'messenger_page_id', 'storefront_pack', 'beta_designs_enabled',
    'convex_deployment_url', 'convex_schema_version',
    'convex_auth_enforced', 'convex_public_reads',
    'order_backend', 'supabase_order_url', 'supabase_order_anon_key',
    'supabase_order_service_key', 'supabase_order_db_url',
    'supabase_order_schema_version'
  ];
  old_row jsonb;
  new_row jsonb;
  col text;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if exists (
    select 1 from public.app_users au
    where au.user_id = auth.uid() and au.role = 'superadmin'
  ) then
    return new;
  end if;

  old_row := to_jsonb(old);
  new_row := to_jsonb(new);

  foreach col in array privileged loop
    if (new_row -> col) is distinct from (old_row -> col) then
      raise exception 'Only a platform administrator can change tenants.%', col
        using errcode = '42501';
    end if;
  end loop;

  return new;
end;
$function$;
