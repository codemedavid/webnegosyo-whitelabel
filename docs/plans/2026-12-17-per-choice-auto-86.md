# Auto-86 and stock caps for dishes stocked per choice — evidence and plan

2026-12-17. Branch `feat/per-choice-auto86`, on top of `fix/recipe-per-choice-coverage` (7e93fe20). Status: **built 2026-12-17 with decisions A–D as recommended (owner: "Yes, build it"); not deployed.** Results under "Proof: results".

## The question

Some dishes carry no ingredients on the dish itself: each REQUIRED choice has its own recipe (Xin Chao: Size 16 oz / 22 oz). Sales deduct those recipes (`resolveLineRecipePortions`), and checkout already refuses a size that can't be made. But auto-86, the dish stock cap, the "turn back on?" check and the "why hidden" list read the base recipe only, so such a dish is never hidden or capped. Should it be, and by what rule?

## Evidence (read-only; how to re-run it at the end)

### 1. Who is affected, and can their shelves be trusted

Every platform store with a dish whose ingredients sit only on choices, judged with `dishRecipeCoverage` (required groups only):

| Store | Policy | Per-choice dishes (required group) | Shelf trust |
|---|---|---|---|
| xin-chao | **block** (never-counted = judged as 0) | Avocado / Brown / Coconut Coffee, Dirty Matcha, Salted Milo | **Low.** Brewed Coffee, Coconut milk, Salt Cream, Premium Matcha were never counted and never moved, so `block` reads them as 0. Fresh Milk 10.8 g, Milo 5.4 g, Evap 3.7 g. Avocado Ice Cream, Matcha Drizzle and Sugar Syrup are inactive (no opinion). 3 branches; the 28 orders it ever had were deleted on 12-15, so it has **no sales history** |
| uncle-drei | warn | Pizza (5 flavours), Pork Siomai, French Fries | Good: ledger replay ends within 1 pc / 0.05 g of the table on 2 of the ingredients |
| keto-lifestyle | warn | Premium Shirataki Dry Rice | Good: replay drift 0 |
| cafeteria | warn | Caramel Latte (Hot has a recipe, Cold has none, so never judged) | No sales |
| lolys-cafe, keto (Protein Shirataki) | — | recipes on an **optional** group, so out of scope by design | — |
| yonykub | — | Spanish Latte's choice recipe points at an option that no longer exists (**orphan**): sales don't deduct it either | Data finding, out of scope |

Store-wide replayed balance = `inventory_items.current_qty` (branch rows included) on every store: auto-86 judges the roll-up, the storefront the branch.

### 2. Backtest over the last 30 days (proposed rule, real `resolveProducibleUnits`)

The ledger (`stock_movements`, every row) is replayed into the shelf auto-86 sees, one write at a time. At each write the proposed rule is applied: hide only when no on-sale choice of a stocked required group can make one serving. The result is then checked against what sold (`order_items`, with the size picked) and against the next physical count.

| Dish | Would be hidden | Sold while hidden | Hide/show per day (max) | Outside check |
|---|---|---|---|---|
| Xin Chao: all 5 drinks | the whole 30 days, still today | 0 (store has no orders) | 1 | The real `getMenuStockAvailability` gives **every size 0** store-wide and at all 3 branches. Checkout already refuses them; the menu shows them anyway |
| Uncle Drei: Pizza | 2 spells, 83.5 h, every flavour at 0 pc | **0** (8 sold outside those spells) | 1 | No later stocktake; sales agree it was out |
| Uncle Drei: Siomai, Fries; Keto: Shirataki; Cafeteria: Latte | never | — | — | — |

The rule hid nothing that sold, and flicker was at most one hide per day. For Xin Chao the outcome is decided by one setting, not by stock: under `block`, an ingredient nobody counts (Brewed Coffee) reads 0.

### 3. Measured, not changed: dishes with BOTH a base recipe and choice recipes

Here the base recipe decides alone today. "Dead on the menu" means the base says it can be made but no configuration can, so the dish is shown while checkout refuses every way to order it.

| Dish | Dead on menu | Sold meanwhile (register) | Next count |
|---|---|---|---|
| Keto: Christmas Special Iced Coffee | 2 spells, 95 h (Ice read 40 g) | 1 | +14,060 g Ice: **the shelf was wrong** |
| Keto: Dirty Matcha | 2 spells, 22.6 h (Uji Matcha −2 g) | 0 | +1,010 g: **the shelf was wrong** |
| ~50 others on 4 stores | never | — | — |

In both cases the physical count showed the shelf understated stock. Extending the rule to these dishes would have hidden drinks the store could make. This confirms leaving them as they are.

### 4. A gap that predates this work

Auto-86 judges a dish only when one of its ingredients **moves**. Xin Chao's Americano Coffee and Passion Fruit Juice (base recipes of never-counted, never-moved ingredients) have a dish cap of 0 everywhere and are still on sale. Classic Matcha was hidden only because Fresh Milk moved. With the new rule, Xin Chao's 5 drinks are hidden at their next Condensed or Fresh Milk movement. Every one of them uses one of the two, so this happens at the next count or delivery, not on deploy. The dish cap of 0 (menu card "sold out") applies right away on deploy, because the cap is read live.

## The rule

A **per-choice dish** has no base recipe with ingredients, and `dishRecipeCoverage` says it is covered (a required group has a choice with a stocked recipe). All other dishes keep the current code path.

A per-choice dish **cannot be made** when, for some stocked required group, no on-sale choice can make one serving with base plus that choice's recipe (`resolveProducibleUnits` with the choice id, as checkout does). These choices are never "out":
- a choice with no recipe
- a simple-stock choice
- a choice that is another dish
- a choice whose recipe names nothing judgeable

So such a dish is never hidden while one of those exists. Choices switched off by hand are left out (decision A). If a group has only switched-off choices, the rule has no opinion.

Each group is judged on its own, and the dish is out when any group is out. This is exact for one stocked group (every store today). With two stocked groups that share an ingredient, it can keep a dish on that is really short. It never hides one that can be made: the same side the system already errs on.

## Changes

1. `src/lib/inventory/choice-producible.ts` (new, pure): `judgePerChoiceDish(item, recipes, components, shelf, units)` returns `{ canBeMade: boolean | null, outChoices, stockedChoiceIds }`. This is the one definition, built on `dishRecipeCoverage` / `stockedChoiceIdsByDish` / `normalizeModifierGroups`.
2. `auto-86.ts` `decideAuto86`: takes each dish's option JSON. Base dishes keep the identical call. Per-choice dishes: `canBeMade === false` → off; a dish this system hid → back on when not false. Snooze is unchanged.
3. `auto-86-service.ts`: a moved ingredient also reaches dishes through choice recipes. A dish reached only that way is judged only if it is a per-choice dish (its full recipes plus `modifier_groups` are read). Base dishes are judged on exactly the same triggers as today.
4. `auto-86-blame.ts`: a hidden per-choice dish names the empty ingredients of its stocked choices.
5. `dish-availability.ts`: turning a per-choice dish on while it can't be made lists the ingredients that alone stop a size, so the owner sees "Record a count / Sell anyway" instead of a silent turn-on.
6. `menu-ceilings.ts`: a per-choice dish that cannot be made gets dish cap **0**, otherwise none (decision B). Option caps are unchanged and keep "only N left" per size.

The merchant app computes none of this; it reads `/api/inventory/ceilings` and `/api/inventory/dish-availability`, so there's no app mirror.

## Proof (after approval)

- **Property tests** (`tests/unit/inventory-per-choice-auto86.property.test.ts`, `propertyParameters()`): on random dishes, groups, shelves and policies, auto-86 off ⇔ dish cap 0 ⇔ `findCartStockShortfalls` refuses quantity 1 for every on-sale choice; a hidden dish's blame list is never empty; re-enable ⇔ not refused.
- **Before vs after:** for random dishes with a base recipe, the new `decideAuto86` / `dishCeilings` / blame / blockers equal a frozen copy of today's code.
- Example tests in the existing suites (one size out, all out, back in stock, size without a recipe, size switched off, two groups, snoozed).
- `blast-radius` on `auto-86-service` (extra reads per sale); `benchmark-checklist` timing of `reconcileAuto86` on uncle-drei's real graph.
- **Shadow:** re-run this backtest with the real new `decideAuto86` in place of the inline rule, and expect the same 5 Xin Chao drinks and nothing else.
- `verify-webnegosyo` on sample-demo: a per-size dish drained to 0 shows the menu card sold out, every size sold out, checkout refuses, the dish hides after a stock change, and the register tile and ModifierSheet agree.

## Proof: results (2026-12-17)

- **Unit + property:** 19 examples (`inventory-per-choice-auto86.test.ts`), +6 service and +5 ceilings cases, 4 properties at `FC_NUM_RUNS=5000` (agreement with `findCartStockShortfalls`; equal to a frozen copy of the old `decideAuto86` for every dish that is not per-choice and for any dish without option JSON; base-recipe dish caps unchanged). Four deliberate mutations of `choice-producible.ts` were each caught. Inventory/checkout/storefront/cart/POS suites: 417 suites, 4911 tests green.
- **Shadow (live, read-only; every write intercepted in-process):** the real `reconcileWholeMenu` old (7e93fe20) and new, side by side on the 6 stores. The only difference anywhere: xin-chao **+Avocado Coffee, Brown Coffee, Coconut Coffee, Dirty Matcha, Salted Milo**. Both versions also want Americano Coffee and Passion Fruit Juice off (the §4 gap); cafeteria's Cafe Latte re-enable is in both. Nothing else changes.
- **Cost (benchmark-checklist):** +2 SELECTs per reconcile (recipes by dish, the per-choice dishes' option JSON), each indexed (`idx_recipes_menu_item`, `menu_items_pkey`). Measured from a laptop over the WAN, so round trips dominate: whole menu old 0.56–1.9 s (1 run) vs new 1.1–2.2 s (3 runs); one sale's reconcile old 0.33–0.79 s (1 run) vs new 0.86–1.5 s (3 runs). The delta is the two extra sequential round trips, which are a few ms each from Vercel next to the database. Not measured from production: **inconclusive** for production latency.
- **verify-webnegosyo on sample-demo** (`.claude/skills/verify-webnegosyo/drive/per-size-auto86.spec.ts`, throwaway dish shaped like Xin Chao's: required Size group, recipes on the sizes only, stock moved through `POST /api/inventory/movement` as the demo admin): shelf 3 → both sizes open; shelf 1 → Large chip disabled, Regular open, dish still on sale with no dish cap (decision B), the Large already in the cart refused at checkout ("…(Large) is sold out", 0 order rows); shelf 0 → auto-86 hid it (`auto_disabled_at` set), menu card gone, ceilings dish cap 0, `dish-availability` answers `needs_confirmation` naming QA Size Syrup and does not switch it on; receive 5 → back on sale. Everything created was deleted; the subscription hold restored. The merchant app's own screens were not driven (it reads these two endpoints, which were): **inconclusive** for the app UI.

## Decisions for the owner

- **A.** Sizes switched off by hand don't count as sellable: 22 oz switched off plus 16 oz out means the dish is hidden. *(recommended)*
- **B.** The dish cap is only 0 when every size is out, else none *(recommended)*. "Best size's count" makes the register warn falsely, because the app adds all lines of a dish against one cap.
- **C.** Xin Chao: the new rule will hide all 5 drinks at their next milk count or delivery, because `block` reads never-counted Brewed Coffee as 0. Checkout already refuses them. Ship as is (recommended; it matches what checkout does), or tell Xin Chao first to count or receive Brewed Coffee, Coconut milk, Salt Cream and Premium Matcha (or mark them inactive).
- **D.** No whole-menu re-judge on deploy (that would write to live menus). The gap in §4 stays a separate follow-up.

## Re-running the evidence

```bash
PER_CHOICE_BACKTEST=1 LIVE_ENV_FILE=/path/to/.env.local BACKTEST_OUT=/tmp/backtest.json BACKTEST_CEILINGS_OUT=/tmp/ceilings.json \
  npx jest tests/live/per-choice-auto86-backtest-live.test.ts
```

It is read-only (every call is a SELECT, service role). The limits: recipes, option switches and `is_active` are today's, because no history is kept; and the shelf is the store-wide roll-up auto-86 reads.
