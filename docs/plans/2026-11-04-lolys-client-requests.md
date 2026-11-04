# Loly's Cafe — 7 client requests (plan, 2026-11-04)

Status: **APPROVED 2026-11-04 — building** (decisions below).
Client: Loly's Cafe (`lolys-cafe`, d0b006a9-…, platform backend, single location, inventory + auto-86 ON).
Research: 10 read-only agents over clean `origin/main` (4b6beefe) + SELECT-only probes of the live DB.

## Live facts that shape the plan (Loly's, last 14 days)

- 150 orders: 149 POS, 1 web. Two cashier shifts/day (~12:00–19:45, ~19:45–02:00), 8 of 11 days with 2+ staff.
- POS orders are created `confirmed` (`SELF_CONFIRMING_SOURCES`). The `placed · pending` label in
  `order_status_events` is hard-coded by `report-pos-sale.ts:46`, not the real status.
- Kitchen pattern: placed→preparing median ~55 min, bursts of up to 9/min, 62 orders preparing→ready in <5 s
  ⇒ staff clear the queue in batches from the Orders screen, not live from the Kitchen board.
- Devices: iOS build 53 (= app 1.0.16, has Kitchen Confirm) seen 11-03; build 52 last seen 10-29.
- `order_items.special_instructions` is **empty on every row platform-wide (180 days)**: no screen lets anyone type an item note.
- Inventory: 31 dishes have recipes; 8 ingredients ≤ 0 (4 negative, low -3200); 297 of 369 sale movements
  left a balance below zero; 25 of 26 dishes that need an empty ingredient are still on sale.
- `receipt.reprinted` exists in the activity taxonomy but nothing writes it (0 rows).

## Ground rules (don't break what exists)

1. Build in a fresh worktree off `origin/main` (local `main` is behind). Stage explicit paths only; never stash.
2. Platform Supabase first; Convex stores keep working (degrade with a message, never ₱0 / blank).
3. Additive only: new optional fields/params with today's behaviour as the default. Existing SQL scopes keep their
   exact answers (parity suites stay green unchanged).
4. Both receipt-layout copies change byte-identically (`receipt-layout-parity.test.ts`).
5. New buttons use the shared `Button` + icons (`screen-primitives.test.ts`).
6. Every migration: PGlite runner first → apply to platform → probe objects as the real role → regen types.
7. Live probes are SELECT-only with `statement_timeout = '5s'`; no writes to Loly's data. Write tests use the demo store.
8. Release: the app has no working OTA channel ⇒ app parts ship in **1.0.17 binary**; web parts ship on Vercel.

---

## 1. Per-line-item notes, visible in the kitchen

**Root cause.** The data path for item notes already exists end to end (`PosCartLine.note` → `special_instructions`
→ KDS `TicketCard.tsx:175`, chit, receipts, order detail, web admin, Messenger) — but **no input exists**:
`ModifierSheet` has no note field and the web `item-detail-modal.tsx` holds `specialInstructions` state with no
textarea. What the client typed was the **order-level** checkout question ("Notes") stored in `customer_data`,
which the KDS never renders (`TicketCard.tsx:101` reads only table number) and the chit can't carry
(`KitchenChitOrder` has no `customerData`).

**Plan.**
- POS: tap a cart line → "Note for kitchen" sheet: quick chips (No onion · Less ice · No sugar · Spicy · Extra sauce ·
  Take-out) + free text (≤1000 chars). Same field inside `ModifierSheet`. A line with a note shows a 📝 line under it.
- Pure `setLineNote(cart, key, note)` in `pos-cart.ts`: re-keys the line (note is part of `lineKey`), merges into an
  identical line, and **moves item discounts / gov-discount keys to the new key** (`pos-discount-session.ts:134`
  would otherwise drop them).
- Order-level note on the kitchen: `kitchenNotesOf(customerData)` (reuses `classifyDetailKey` word sets, excludes
  rider notes) → yellow "NOTE" banner on the ticket + `NOTE:` on the chit. Item notes on tickets get a boxed,
  larger style.
- Web storefront: restore the note textarea; fix `useCart.tsx:690` so two different notes stay two lines.
- Storage: reuse `special_instructions` — **no migration**, Convex already has `specialInstructions`.

**Tests.** `pos-cart.test.ts` (re-key, merge, clear, discount follows), CartSheet/ModifierSheet note entry,
`TicketCard.test.tsx` banner, `kitchen-chit.test.ts`, `pos-order` / `order-edit-cart` / `supabase-orders` round trip,
receipt parity, web cart two-notes test.

## 2. Order History: Today + date range + item summary

**Exists.** Orders tab has a "Pick dates" pill (single day / range, store business day) but `presets={[]}`, so no
one-tap Today. Dated reads stop at 2,000 orders silently; Export ignores the picked range. Per-item figures that
reconcile to net sales already exist server-side (`report_sales_by_item`, `report_sales_summary`).

**Plan.**
- Preset chips: **Today · Yesterday · Last 7 days · This month · Custom**; "Live queue" stays the default.
- Dated list uses the windowed reader (up to 10,000) and shows "Showing first N" if capped. Export uses the picked range.
- New **"Item summary"** toggle under the period bar (only when dates are picked): Item · Qty · Net sales, sorted by
  sales, totals row = `report_sales_summary` net (exact), coverage note for orders saved without dishes. Reads via the
  caller's session (`report_sales_by_item`), never service role; >93 days split into windows and merged by item key.
- **Print / Share** the summary as a slip (`cash-slips` builder, 32/48 cols).
- Permission: summary needs `reports` (an `orders`-only cashier sees the list, not the money; message says to ask the
  owner). Convex stores: "available on platform stores".

**Tests.** Preset windows around Manila midnight + cutoff, reader totals = summary, 42501/22023 mapping, split/merge,
permission gate, cap notice, slip layout 32/48.

## 3. End-of-shift report per cashier, printable

**Exists.** Shift sales screen + printable "SHIFT REPORT" slip (`report_shift_sales`, same sales model as Reports).
**Gaps:** it counts the whole store during the shift's hours (not *her* sales); the slip prints **no items**; items are
capped at top 50 and folded to 5 on screen; End shift never offers it; a cashier can't reopen a past shift.

**Plan.**
- SQL: `report_shift_sales(p_shift_id, p_scope default 'window')` + new `'cashier'` scope = POS orders whose
  `customer_data.pos.cashierId` = shift holder (mirrors `belongsToDrawer`), items uncapped (≤500 + truncated flag),
  void list, cash block (expected / counted / difference — hidden until she counted, blind-count rule kept).
  `'window'` returns exactly today's answer. New migration + PGlite runner.
- Slip: "SHIFT REPORT · so far / · closed" (never "X/Z-READING"), store, cashier, times, orders, gross, discounts, net,
  PAID BY, cash expected vs counted, **ITEMS SOLD** (qty + amount, names wrap on 58 mm) with "Items total = Net",
  voids, receipt range, signature line.
- Buttons: End shift result/remit steps → "Print my shift report"; remittance screen; new "My shifts" list on the
  Drawer with Reprint. Screen opens on "My sales" for her own shift. No new permission (holder check is the gate).

**Tests.** SQL runner (other cashier / online / no-cashierId excluded, void, edited order, items = net, roles:
holder ok, other cashier 42501, manager ok, blind+open no money), parser, slip snapshots 32/48, screen-mount tests.

## 4. Kitchen Confirm on the kitchen view

**Exists (1.0.16).** POS orders land on the board as `confirmed`, ring, show **Confirm**; tap → `preparing`; the
cashier's app gets a banner + chime and the order card shows "✓ Kitchen confirmed". Items are on the same card.
Loly's data shows they're not using it yet (batch clearing).

**Gaps & plan.**
- Rollout: put 1.0.16+ on the **kitchen tablet**, keep it on the Kitchen screen (ring only plays while focused), show
  the owner the Confirm button. ← biggest win, no code.
- The "✓ Kitchen confirmed" chip disappears at `ready` → keep a "✓ Kitchen" chip through ready/delivered.
- Optional toggle "Show new online orders on kitchen board" (default off): pending tickets with **Accept** (→ preparing),
  payment checks stay with the cashier. Low value for Loly's (1 web order / 14 days) — build only if you want it.
- Later (not in this round): push to a backgrounded cashier phone; `kitchen_confirmed_at` column to tell a kitchen
  confirm from a cashier "Preparing" tap.

**Tests.** `kitchen-tickets` / `kitchen-confirm` / `TicketCard` / `OrderCard` chip, mount guardrails unchanged.

## 5. Show the items on each order (not just the summary)

**Exists.** App order cards show "3 items · ₱450"; the web admin list shows "Items: N" + money even though the items are
already loaded. Only the Kitchen board lists dishes.

**Plan.**
- `OrderItemPreview`: up to 4 lines "2× Iced Latte · Large", "+N more", 📝 marker on noted lines, "Combo:" prefix.
  Dashboard shows 2 lines. Header toggle **Compact / With items** saved per device.
- Data: one batched `getAllOrderItems({orderIds})` for the orders on screen (200 ids/request, paged past 1000 rows),
  first ~300 orders only on big dated views; Convex reuses the existing shared subscription. Missing items → falls back
  to "N items", never blank. Memoised per-order map keeps card re-renders minimal.
- Web admin orders list: render item lines from the already-loaded `order_items` (no new query).

**Tests.** Preview limits/labels/notes/combo/fallback, OrderCard compact vs items, adapter 450 ids → 3 requests under the
1000-row fake, `orders.tsx` mount test, web list renders lines.

## 6. Inventory: block or warn when out of stock / not enough

**Exists.** Web checkout refuses; the register only shows a banner; 86'd dishes vanish from the POS grid; no tile counts;
auto-86 fires only at the zero crossing (why 25/26 dishes are still on sale). ~70% of the fix is already built in
unmerged worktrees from 2026-11-03: `inventory-oos` (state-based auto-86, counted_at, "sell anyway until end of day"),
`inv-checkout` (option/text-addon gaps), `inv-orderstock` (atomic claim), `inv-dbsec` (permission hardening),
`inv-app` (greyed "Sold out" tiles, "N left" badges, add-time + Charge warnings, option ceilings).

**Plan (finish, don't rewrite).**
- Merge order: inventory-oos → inv-checkout → inv-orderstock → inv-dbsec → inv-app (inv-app depends on inventory-oos).
- Migrations, in order: `20261103120000` → `20261103130000…130300` → `20261103140000` → new `tenants.pos_stock_policy`
  (`'warn' | 'block'`, default `'warn'`). Each applied + probed before the code that reads it deploys.
- Register dialog (replaces the plain alert): **"Only 5 left — you're adding 7"** → [Sell 5] [Sell anyway] [Cancel].
  Policy `block` ⇒ "Sell anyway" needs a manager PIN (reuse `ManagerApprovalSheet`); offline ⇒ allowed + flagged.
  Re-read stock after each sale + on a timer so badges don't go stale. Failed stock read never blocks a sale.
- Storefront: menu cards show "Sold out" at 0 and "Only N left" when low; cart-page stepper capped; checkout guard
  stays the hard refusal.
- Loly's setup: their counts are wrong (‑3200). After deploy they need an opening **stocktake** (owner does it in the
  app) — otherwise stock reads 0/negative and everything shows sold out. We tell them, we don't edit their data.

**Tests.** All worktree suites + SQL runners, policy resolver (Sell N clamp), PIN path + offline skip, re-read after
sale, storefront card at 0 while switched on, cart cap, journey: 5 in stock / order 7 → dialog, web cart capped at 5,
checkout refuses 7.

## 7. Reprint invoice

**Root cause.** "Reprint Receipt" exists on the order screen but sits inside the actions block, which is hidden once an
order is **delivered** — every finished Loly's sale. It is also hidden (no explanation) on a device without a cashier
printer.

**Plan.**
- Pure `reprintGate(order, printers)` → show on every non-pending, non-cancelled order incl. delivered; without a
  printer show "No receipt printer on this device — Printer settings".
- Reprint also from the order-card overflow, the Drawer's recent sales and the sale-complete banner.
- Receipt shows **"REPRINT · date time"** under the order number (both layout copies; web print too). Never a new
  number. Auto-print and the first print after tender stay unmarked.
- "Reprint kitchen chit" on order detail (kitchen printer), also marked REPRINT. Printer picker when 2+ cashier printers.
- Audit: `POST /api/staff/receipt-reprinted` (bearer, service-role insert of `receipt.reprinted`, deduped); printing
  never waits on it.

**Tests.** `reprint-gate.test.ts` (delivered/pending/cancelled/no printer/kitchen-only), receipt parity + REPRINT line,
BIR footer unchanged, auto-print stays unmarked (`receipt-autoprint-mount`), chit reprint, activity route.

---

## Build plan (10 agents, file ownership so they don't collide)

| # | Agent | Owns | Depends on |
|---|---|---|---|
| 1 | Notes — app | pos-cart, ModifierSheet, CartSheet note sheet, TicketCard banner, kitchen-chit | — |
| 2 | Notes — web | item-detail-modal, useCart, web order list note display | — |
| 3 | Orders list + history | orders.tsx, OrderCard, OrderItemPreview, presets, item summary + slip, web orders list | — |
| 4 | Shift report | migration + runner, shift-sales.ts, shift-report slip, end-shift/remittance/My shifts | — |
| 5 | Kitchen | kitchen-confirm chip, optional pending toggle | 1 (TicketCard) → sequenced after 1 |
| 6 | Inventory — server | merge oos/checkout/orderstock/dbsec, policy migration, storefront cards + cart cap | — |
| 7 | Inventory — register | merge inv-app, stock dialog + PIN, stale re-read | 6 |
| 8 | Reprint | reprintGate, order detail, REPRINT marker (both layouts), chit reprint, audit route | — |
| 9 | Test & data verifier | runs every suite, SQL runners, live SELECT probes, simulator walkthrough on demo store | all |
| 10 | Reviewer | code + security + DB review of each stream before merge | all |

Order: 1,2,3,4,6,8 in parallel worktrees → 5 and 7 → 9 + 10 → one PR, migrations applied + probed → Vercel deploy →
1.0.17 binary (iOS + APK) → walkthrough with Loly's.

## Owner decisions (2026-11-04)

1. Register stock rule: default **Warn**; a store may opt into Block (manager PIN).
2. Request 5 (item lines on order cards): **dropped**.
3. Accept online/pending orders on the kitchen board: **dropped** (rollout + persistent chip only).
4. Cashiers see sales reports for **their own shift only**; whole-store figures need `reports` (or `cash_manage` for the shift store lens).
