-- Customer app: alcohol is left out of every store app (owner, 2026-11-13;
-- the apps are rated 4+ / Everyone). Detection is by name
-- (src/lib/app-store-listing/alcohol.ts); this column holds App Studio's
-- corrections: { notAlcohol: { categoryIds, itemIds }, alcohol: { categoryIds, itemIds } }.
--
-- tenant_apps stays service-role only (REVOKE ALL from anon/authenticated in
-- 20261026150000); a new column inherits that.
-- Plan: docs/plans/2026-11-13-customer-app-store-listing-autofill.md

ALTER TABLE public.tenant_apps
  ADD COLUMN IF NOT EXISTS menu_rules jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tenant_apps_menu_rules_object' AND conrelid = 'public.tenant_apps'::regclass
  ) THEN
    ALTER TABLE public.tenant_apps
      ADD CONSTRAINT tenant_apps_menu_rules_object CHECK (jsonb_typeof(menu_rules) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.tenant_apps.menu_rules IS
  'App Studio corrections to the app''s alcohol filter: {notAlcohol:{categoryIds,itemIds}, alcohol:{categoryIds,itemIds}}.';
