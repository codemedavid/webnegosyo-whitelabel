-- "No thank-you page" after an order (owner, 2026-11-12).
--
-- confirmation_redirect gains 'off': the checkout's Complete Order button
-- loads until the order is SAVED, then opens order tracking — no thank-you
-- page at all (src/lib/checkout/tracking-redirect.ts skipsThankYouPage).
-- 'instant' keeps its meaning: the thank-you page shows while the order
-- saves, then tracking. Messenger hand-offs, kiosks and stores without order
-- management still show the thank-you page whatever this says.
--
-- New stores start on 'off'. Existing rows are NOT touched here: which
-- existing stores move to 'off' is an owner decision made per store.
--
-- Code that predates 'off' reads it as 'instant' (readConfirmationRedirect),
-- so applying this before the deploy changes nothing for customers.

alter table public.tenants
  drop constraint if exists tenants_confirmation_redirect_check,
  add constraint tenants_confirmation_redirect_check check (
    confirmation_redirect in ('off', 'instant', 'countdown', 'stay')
    and confirmation_redirect_seconds between 3 and 60
  );

alter table public.tenants
  alter column confirmation_redirect set default 'off';

comment on column public.tenants.confirmation_redirect is
  'After an order is saved: off (no thank-you page: the button loads until saved, then tracking; default), instant (thank-you page while saving, then tracking), countdown (thank-you page then tracking after confirmation_redirect_seconds), stay (thank-you page).';
