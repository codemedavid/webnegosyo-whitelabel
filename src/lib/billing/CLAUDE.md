# Subscriptions (plans, receipts, Who to ask, reminders)

Plan: `docs/plans/2026-12-11-subscriptions-everyone-can-see.md`. Migration `20261211120000` APPLIED + probed on platform 2026-12-11.

- **One bill engine** `current-bill.ts`, byte-identical in `webnegosyo-app/lib/billing/` (parity test): due day = paid_through + 1, hold day = the gate's `blockedFromDayKey` (property test). The gate (`resolveSubscriptionAccess`) is unchanged.
- **`plan_code` NULL = unconfirmed**: no price shown anywhere (owner 2026-11-15: never show a price as owed), no reminders, Who to ask lists it under "Set plan". A store the gate holds is still TOLD it is on hold. The team confirms plans in Who to ask (`setStorePlanAction`); never bulk-UPDATE live rows. A paid set-up order inserts the row (`subscriptionRowFromLead`, insert-only).
- **Receipts**: `POST /api/subscription/receipts` (owner or store-wide admin; sniffed file into the private bucket `subscription-receipts` at `<tenant>/<id>.<ext>`); one live row per (method, reference). Approval = `reviewReceiptAction` → `markPaid` (CAS pending → approved). Client roles only SELECT their own store's receipts.
- **Who to ask** `/superadmin/subscriptions/collections` (`subscriptions.view`; edits need `subscriptions.edit`): `collections-worklist.ts` groups review, missed promise, ask now, promised, due soon, set plan, dormant. Contact log and collector are service-role writes.
- **Reminders** `/api/billing/reminders/tick` (daily cron, CRON_SECRET) are OFF unless `BILLING_REMINDERS_ENABLED=true`. Email via Resend (`RESEND_API_KEY`, `BILLING_EMAIL_FROM`; skipped when unset) + push to OWNERS' devices only. `subscription_notices` UNIQUE (tenant, due_day, step, channel) is the once-only claim.
- **App**: read-only Subscription screen + Home banner + Manage row (owner / store-wide). No pay button, link or payment details in the app (App Store 3.1.1/3.1.3); `lib/session-no-billing-gate.test.ts` keeps billing out of sign-in.
