# Merchant app: easy product/category editing + "only at these branches"

Status: PLAN — waiting for the owner's OK (2026-11-15). No code written.

## Where we are today (webnegosyo-app)

- `app/(main)/product/[productId].tsx` — one long form. Save = `Alert("Saved")` then back.
  No unsaved-changes guard, no "Save & add another", no duplicate. Category = a sideways
  scroll of pills (stores have up to 99 categories). Description must be ≥10 chars
  (the web dropped that rule; 748 live dishes have none, so they can't be re-saved in the app).
- Branches are NOT in the product editor. They live on a separate screen
  (`branch-menu.tsx`, Manage → Branches → Branch products): one switch per dish per branch.
  So "add a dish only for Pasig" = save the dish (it goes live at EVERY branch), find
  another screen, open the dish, switch the other branches off one by one.
- `categories.tsx` / `category/[categoryId].tsx` — fine for name/icon/order; the editor
  doesn't show what's inside the section and has no branch control.
- Data: `outlet_menu_items` is override-only/opt-out (no row = sold everywhere at the
  store price). Live: 7 multi-branch stores, 3 using overrides, 229 "not sold here" rows,
  6 branch-locked accounts. Writes: `menu`/`store_setup` + `app_user_may_reach_branch`.

## Plan

### A. Product editor
1. Order: Photo · Name · Price · Category → **Where it's sold** → On menu / Featured →
   Options (variations & add-ons) → Ingredients · Cost.
2. Category = one row "Category · Rice meals ›" → searchable sheet, with "+ New category"
   inside the sheet (create without leaving the dish).
3. Sticky bottom bar: hidden while nothing changed; "Save changes" + Discard when dirty;
   a new dish gets "Save" and "Save & add another" (keeps the category).
4. Edit-save stays on the page with a small "Saved" confirmation (no Alert, no bounce back).
5. Leaving with unsaved changes asks "Discard changes?".
6. Description optional (≤2000), like the web.
7. "Duplicate" on an existing dish (copy → new-dish form, name "… (copy)", same branches).

### B. "Where it's sold" (stores with 2+ active branches)
- Two choices: **All branches** (default) / **Only some branches** → checklist of
  branches, summary "Sold at 2 of 4 branches". Helper: "Branches you add later will sell it too."
- Saved with the main Save. New dish: insert `menu_items`, then write the branch rows.
  If the branch write fails the dish is already live everywhere → red banner with Retry,
  never a silent success.
- New pure module `lib/product-branches.ts` (desired branches ⇄ override writes, reusing
  `planBranchListingWrite` so a branch price / sale / sold-out mark is never lost) and
  `setBranchListings(tenant, item, desired)` in `branch-menu-service.ts`: one read, one
  upsert, one delete, **asserting affected rows** (RLS refusals are silent).
- (Decision 2) optional "Price here" per ticked branch (blank = store price).

### C. Products list
- Grouped by category with headers when "All" is selected; "+ Add" on each header
  opens a new dish with that category picked.
- A quiet branch line on dishes that differ ("2 of 4 branches", "Not at Pasig") from the
  existing `describeBranchSummary`; dishes sold everywhere show nothing.

### D. Categories
- Category editor shows "Products in this section" (tap to edit, "+ Add product here").
- (Decision 1) "Where it's sold" for the section.

### Not changing
Storefront, POS and web read the same `outlet_menu_items` rows through the shared
resolver, so they follow automatically. No migration in the recommended path.

## Decisions for the owner
1. Category branches: **bulk** (applies to the dishes in it now; no migration) vs a real
   per-branch category (new table; future dishes follow; touches storefront, POS, web admin).
2. Per-branch price in the app editor: yes / later.
3. Branch-locked managers adding a dish: RLS lets them write only their own branch, so
   they can't make it "only my branch". Keep today's behaviour (goes everywhere, picker
   hidden, note shown) vs a small server route that does it for them.

## Proof before "done"
- Jest: `product-branches` pure tests, service affected-row tests over the fake tables,
  editor mount test (new dish with 2 of 3 branches → exactly 1 not-listed row).
- Platform SQL as the real roles in a rolled-back transaction: owner writes 1 row; staff
  without `menu` 0 rows / 42501; branch-locked account refused for another branch.
- Simulator walk on the test store: add a dish for one branch, see it on that branch's
  register/storefront and NOT on the other; edit; category bulk apply. Screenshots.
- Ships with the next app build (app-only change).
