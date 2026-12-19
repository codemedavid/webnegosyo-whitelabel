# Operating hours per branch

Status: BUILT on `feat/branch-operating-hours` (from origin/main, 2026-11-28). The server check lives in
`src/lib/checkout/place-order/gates.ts` (`resolveBranch` reads the branch's hours, `checkStoreOpen` judges
them) and runs after the branch is resolved, for the web checkout and the customer app alike.
Live on sample-demo 2026-11-28 (`.claude/skills/verify-webnegosyo/drive/branch-hours.spec.ts`, desktop): picker
labels, closed branch refused with no row, open branch took exactly one order on that branch, the same call
forged onto the closed branch refused (`refused: true`, no row), admin form saved a week and cleared it to NULL.
sample-demo restored afterwards.

## Where it stands today

- `outlets.operating_hours` (jsonb, same shape as `tenants.operating_hours`) and `outlets.timezone` have existed since
  `20260730120000_multi_branch_outlets.sql`. **No migration is needed.**
- Nothing can set them: the branch form carries the value through untouched ("No editor yet", `src/lib/outlets/outlet-form.ts`).
  Live platform: 30 active branches in 14 stores, **0 with hours**, 2 with a timezone. 1 of those stores enforces hours.
- Everything that decides "open or closed" reads the STORE's hours only:
  - closed banner + add-to-cart/checkout blocks: `useStoreOpenStatus(tenant)` (menu, item page, cart, checkout)
  - the server guard: `loadOrderWriteChecks` → `getClosedOrderError` (platform/Supabase path) and `createOrderConvex`
  - scheduled-order slots: `useCheckoutSchedule({ operatingHours: tenant.operating_hours })`
- The branch picker card already reads the branch's own hours, but a branch without hours reads as **open 24/7**
  (missing hours = open), even when the store has hours. That's a small bug this work fixes.

## What changes

### 1. One rule for a branch's hours (pure, tested)
`src/lib/outlets/branch-hours.ts` → `resolveBranchHours(outlet, tenant)`:
- branch has its own hours → use them (timezone: branch's, else the store's)
- branch has none → **"Same as store"**: the store's hours and timezone
- no branch (single-location store, or branch not picked yet) → the store's hours, exactly as today

Whether being closed BLOCKS orders stays the store's one switch (`enforce_operating_hours`, "Close the storefront outside
these hours"). Scheduled/advance orders still go through, as today.

### 2. Admin: set hours on each branch (web)
- Pull the day grid out of `OperatingHoursCard` into a shared `OperatingHoursEditor` (same look: day switch, open/close
  times, "Copy Monday to all"). The store Hours page keeps using it unchanged.
- Branch form (`src/components/admin/outlet-form.tsx`) gets an **Opening hours** section:
  `( ) Same as store hours` (default, stores `null`) / `( ) Own hours for this branch` (shows the grid, prefilled from the
  store's hours so the owner only edits the difference).
- Validate the hours shape on save in `normalizeOutletWrite` (HH:MM, days "0".."6"), so the form and the server agree.
- Store Hours page: one line under the card when the store has branches with their own hours ("2 branches use their own
  hours — edit them in Branches").

### 3. Storefront uses the chosen branch's hours
- `useStoreOpenStatus` takes the effective hours (store, or the selected branch's) instead of the tenant row; the four
  callers pass the selected branch where the storefront knows it (`outlet.selectedOutletId` in checkout/cart; menu + item
  page via the stored branch selection).
- Scheduled-order slots use the selected branch's hours.
- Branch picker card falls back to the store's hours (fixes the 24/7 "Open").

### 4. Server guard uses the order's branch
- `loadOrderWriteChecks` (platform path) and `createOrderConvex` read the order's branch row (`id` + `tenant_id` matched,
  one extra indexed read, only when an `outletId` is sent) and check `resolveBranchHours` with the store's enforce switch.
- An `outletId` that isn't this store's → ignore it and use the store's hours (never "open").

### Not in this change (say so if you want them)
- **Merchant app**: it has no branch editor today, so hours are set on the web. The register doesn't enforce hours now and
  won't after this.
- **Messenger** "hours & location" reply and "Only when open/closed" keep the store's hours (the chat isn't tied to a branch).
- A per-branch "close outside hours" switch — the store-wide switch covers every branch.

## Tests
- Unit: `resolveBranchHours` (own / inherit / timezone fallback / no branch), form mapping both ways, hours validation,
  picker-card fallback, `getClosedOrderError` with a branch closed while the store is open and the reverse, foreign
  `outletId` ignored, Convex path.
- Existing `store-open-status` + checkout tests stay green.

## Proving it works (sample-demo only)
1. Give one sample-demo branch hours that are closed right now, store-wide switch on.
2. Storefront: pick that branch → closed banner + blocked checkout; pick another branch → orders normally; picker card shows
   "Closed · Opens …".
3. Server: an ASAP order to the closed branch is refused (`createOrderAction`), one to an open branch goes through;
   checked by reading the `orders` row.
4. Put sample-demo back exactly as it was.
