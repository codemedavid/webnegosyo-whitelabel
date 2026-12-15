-- New clients pay ₱999/month (JAD, 2026-12-16).
--
-- Only the column DEFAULT changes. Every existing tenant_subscriptions row keeps
-- the monthly_price_php it already has: no UPDATE runs here. A row created from
-- now on (first payment, or a new store) starts at 999 unless a price is given.
ALTER TABLE public.tenant_subscriptions
  ALTER COLUMN monthly_price_php SET DEFAULT 999;
