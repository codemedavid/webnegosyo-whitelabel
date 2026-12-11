# Subscriptions everyone can see

Owner request (2026-12-11): every store sees its plan, its amount and its next
billing date on the web and in the merchant app; it gets reminders (in-app,
push, email) and can pay by GCash/bank or on Messenger, then upload a receipt
that we review within 3 days. The team sees who to ask for payment, with an
owner per store and a contact log. Stores pay different amounts (₱649 test
pricing, ₱999, ₱1,499, 6 months at ₱5,499, ₱999 × 6), and all of them must be
manageable.

## What the live data says (read-only, 2026-12-11)

| Fact | Number |
|---|---|
| Stores | 341 |
| Stores with a `tenant_subscriptions` row | 188 (all created before Aug 2026) |
| Stores with NO row | 153, **55 of them took orders in the last 30 days** |
| Funnel clients (₱1,499 ×8, ₱999 ×2, 6-month ₱5,499 ×1) with a row | **0** |
| Rows whose price is not ₱649 | 1 (₱0) |
| Rows past `paid_through` | 165 (most are the 2026-08-30 backfill, no payment on record) |
| Stores that ever paid (ledger) | 42 (63 payments; amounts seen ₱649, ₱999) |

So the billing system describes almost none of the paying clients, and nothing
creates a row for a new store. Reminders built on today's rows would message
~150 dormant stores with wrong amounts and miss every real ₱1,499 client.

Per-store draft: `.claude/billing/reconciliation-2026-12-11.csv` in the main
checkout (gitignored: it names clients; the repo is public). Its
`*_OWNER_FILLS` columns are for the owner.

## Rules this design keeps

- **Unconfirmed plan = no price, no reminders, never chased**, but a store the gate holds is told it is on hold (found walking sample-demo, 2026-12-11).

- **Nothing is sent to a store until the owner has confirmed its plan.** A
  store gets reminders only when `plan_code` is set, and the owner sets it per
  store from the worklist ("Set plan"). No bulk UPDATE of live rows
  (no-live-data-repairs); new stores get a row at creation.
- **The ledger stays the truth.** Approving a receipt goes through the same
  `markPaid` that "Mark paid" uses (ledger row first, then `paid_through`).
- **The gate is unchanged.** `resolveSubscriptionAccess` still decides on-hold.
  The bill engine reuses it for the hold day, so the page and the gate agree.
- **Merchants never write billing.** Receipts are inserted by a server action
  with the service role after checking the caller is the owner or a store-wide
  admin. Approve/reject needs `subscriptions.edit`.
- **No pay button, link or price call-to-action in the merchant app** (App
  Store 3.1.1/3.1.3, owner 2026-11-15). The app shows plan, amount due, next
  billing date, status and history; paying happens on the web or Messenger.

## Data (one migration, additive)

`tenant_subscriptions` gains:
- `plan_code text` (CHECK: `monthly_649`, `monthly_999`, `monthly_1499`,
  `six_month_full`, `six_month_installment`, `custom`, `free`). NULL = not
  confirmed yet → no reminders, worklist "Set plan".
- `billing_months smallint NOT NULL DEFAULT 1` (1–12): months one bill buys.
- `cycle_price_php numeric(10,2)` NULL = `monthly_price_php × billing_months`.
- `collector_user_id uuid` → `auth.users`: the team member who asks this store.

`subscription_payment_submissions` (merchant receipts): tenant, submitted_by,
amount, reference, paid_on, method, receipt_path (private bucket
`subscription-receipts`), note, status `pending|approved|rejected`,
`review_due_at = created_at + 3 days`, reviewed_by/at, reject_reason,
payment_id → `subscription_payments`. A live (non-rejected) reference number is
unique per method, so the same GCash ref can't be sent twice. RLS: owner and
store-wide admins of the store may SELECT; no client writes.

`subscription_collection_contacts` (team log): tenant, staff user, channel
(`messenger|sms|call|email|in_person|other`), note, promised_on, next_follow_up,
created_at. Service role only.

`subscription_notices` (reminder outbox): tenant, due_day, step, channel,
status, error, created_at; UNIQUE (tenant, due_day, step, channel) is the
once-only guarantee. Service role only.

## Engines (pure, tested)

- `src/lib/billing/plans.ts`: the plan catalog (label, monthly price, months,
  cycle price) and `planForLead(paymentTerm, amount)`.
- `src/lib/billing/current-bill.ts` (byte-identical copy in
  `webnegosyo-app/lib/billing/`, parity test): `resolveCurrentBill(sub,
  pendingSubmissions, today)` → state (`not_set_up`, `paid_ahead`, `due_soon`
  ≤7 days, `due_today`, `late`, `on_hold`, `cancelled`), amount due, due day,
  days to/past due, the period the next payment buys, `reviewPending`.
  Property tests: due day = paid_through + 1; hold day agrees with the gate;
  amount = cycle price; never negative.
- `src/lib/billing/reminder-schedule.ts`: steps `d-7`, `d-3`, `d0`, `late3`,
  `late7`; at most one step per store per day; nothing for `not_set_up`,
  `cancelled`, a pending receipt, or `free`.
- `src/lib/billing/collections-worklist.ts`: groups **Receipts to review**
  (oldest deadline first) → **Missed promise** → **Ask now** (late or due today,
  trading first) → **Promised** → **Set plan** (no confirmed plan but trading)
  → **Dormant** (collapsed). Each row: amount owed, days late, months behind,
  orders 30d, collector, last contact ("asked today by X" warns before a second
  ask), next follow-up, contact phone/email.

## Screens

- **Store web `/[tenant]/subscription`** (rewritten): plan + amount + next
  billing date + countdown, how to pay (`platform_payment_methods`: GCash QR,
  bank), "Message us on Messenger", upload receipt (image ≤5 MB, amount,
  reference, date), pending receipts with "we'll check by <date>", history.
- **Admin banner** in the tenant admin (owner/store-wide only): due in ≤7 days,
  due today, late, on hold, receipt under review.
- **Superadmin** `/superadmin/subscriptions/collections` "Who to ask": the
  worklist, "Mine" / "Everyone" filter, log a contact, assign a collector,
  review receipts (image, Approve → markPaid, Reject with reason), Set plan.
- **Merchant app**: Manage → Subscription screen + Home banner (same engine).

## Reminders

Daily Vercel cron `/api/billing/reminders/tick` (CRON_SECRET). For each store
with a confirmed plan whose step falls today: claim the notice row, then send
email (owner's account email, Resend over HTTPS, skipped when
`RESEND_API_KEY`/`BILLING_EMAIL_FROM` are missing) and an Expo push to the
owner's devices. Kill switch: `BILLING_REMINDERS_ENABLED=true` required.

## New stores

The onboarding build creates the row from its checkout lead
(`planForLead`): paid monthly ₱1,499 → `monthly_1499`, `paid_through` = live
day + 1 month − 1; `six_month_full` → 7 months (6 + 1 bonus) etc. Superadmin-
created stores get no plan (worklist "Set plan").

## Proof

- PGlite runner over the real migration: anon/authenticated cannot write any
  new table; an owner reads only their own receipts; staff without store-wide
  access read none; the unique reference holds.
- Apply to platform, probe objects + roles, regenerate types.
- Browser walk on `sample-demo`: subscription page, upload, superadmin
  approve, banner. Simulator walk of the app screen.
- Owner: fill the reconciliation sheet; three real merchants (₱649, ₱1,499,
  6-month) confirm their screen before reminders are switched on.
