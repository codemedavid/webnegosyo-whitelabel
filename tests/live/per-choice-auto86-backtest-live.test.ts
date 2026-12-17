/** @jest-environment node */
/**
 * LIVE, READ-ONLY backtest of auto-86 for dishes stocked through their
 * REQUIRED choices (Size 16 oz / 22 oz each carrying a recipe).
 *
 * For every store with such a dish it replays the stock ledger
 * (`stock_movements`, every row, oldest first) into the store-wide shelf
 * auto-86 judges, and at each movement asks the checkout's own arithmetic
 * (`resolveProducibleUnits`, base + one choice) whether each choice can make
 * one serving. Then it applies the PROPOSED rule — a dish cannot be made only
 * when no on-sale choice of a stocked required group can — and compares that
 * with what actually sold (`order_items`) and with what the next physical
 * count found (`stocktake` deltas), the two witnesses outside this code.
 *
 * Nothing is written: every call is a SELECT.
 *
 * Opt-in:
 *   PER_CHOICE_BACKTEST=1 LIVE_ENV_FILE=/path/.env.local BACKTEST_OUT=/tmp/out.json \
 *     npx jest tests/live/per-choice-auto86-backtest-live.test.ts
 *
 * Known limits, reported with the result: recipes, option on/off switches and
 * `is_active` are TODAY's (no history is kept); the shelf is the store-wide
 * roll-up auto-86 reads, not a branch's.
 */
import fs from 'fs'
import path from 'path'

const isLive = process.env.PER_CHOICE_BACKTEST === '1'

if (isLive) {
  const envFile = process.env.LIVE_ENV_FILE ?? path.join(process.cwd(), '.env.local')
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match) process.env[match[1]] = match[2].replace(/^"|"$/g, '')
  }
}

const liveDescribe = isLive ? describe : describe.skip
const PAGE_SIZE = 1000
const IN_CHUNK = 150
const WINDOW_DAYS = Number(process.env.BACKTEST_DAYS ?? 30)
const DEFAULT_STORES = [
  'xin-chao',
  'uncle-drei-s-teasnacks-cafe-tanza-cavite',
  'keto-lifestyle-cafes',
  'cafeteria',
  'lolys-cafe',
  'yonykub',
]
const COUNT_REASONS = new Set(['receive', 'stocktake', 'transfer_in'])
const DEAD_ORDER = new Set(['cancelled', 'canceled', 'rejected', 'void', 'voided'])

type Admin = ReturnType<typeof import('@/lib/supabase/admin').createAdminClient>
type Row = Record<string, unknown>

async function readPaged<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1)
    if (error) throw error
    const page = (data ?? []) as T[]
    rows.push(...page)
    if (page.length < PAGE_SIZE) return rows
  }
}

async function readTenant<T>(admin: Admin, table: string, columns: string, tenantId: string): Promise<T[]> {
  return readPaged<T>((from, to) =>
    admin.from(table as never).select(columns).eq('tenant_id', tenantId).order('id').range(from, to))
}

async function readIn<T>(
  admin: Admin, table: string, columns: string, column: string, values: readonly string[],
  narrow: (query: any) => any = (query) => query, // eslint-disable-line @typescript-eslint/no-explicit-any
  orderBy = 'id',
): Promise<T[]> {
  const rows: T[] = []
  const unique = [...new Set(values)]
  for (let index = 0; index < unique.length; index += IN_CHUNK) {
    const slice = unique.slice(index, index + IN_CHUNK)
    rows.push(...await readPaged<T>((from, to) =>
      narrow(admin.from(table as never).select(columns).in(column, slice)).order(orderBy).range(from, to)))
  }
  return rows
}

interface Interval { start: string; end: string | null; blockers: string[] }

liveDescribe('per-choice auto-86 backtest (live platform DB, read-only)', () => {
  test('replays each store\'s ledger under the proposed rule', async () => {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { normalizeModifierGroups } = await import('@/lib/modifier-groups')
    const { dishRecipeCoverage, stockedChoiceIdsByDish } = await import('@/lib/inventory/recipe-coverage')
    const { resolveProducibleUnits } = await import('@/lib/inventory/producible')
    const { toJudgedShelf, judgesUncounted } = await import('@/lib/inventory/judged-shelf')
    type Recipe = import('@/types/database').Recipe
    type RecipeComponent = import('@/types/database').RecipeComponent
    type MenuItem = import('@/types/database').MenuItem
    type InventoryUnit = import('@/lib/inventory/unit-conversion').InventoryUnit

    const admin = createAdminClient()
    const stores = (process.env.BACKTEST_STORES ?? DEFAULT_STORES.join(',')).split(',')
    const now = new Date()
    const windowStart = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString()
    const report: Row[] = []

    for (const slug of stores) {
      const { data: tenant, error } = await admin
        .from('tenants').select('id, slug, pos_stock_policy, inventory_enabled').eq('slug', slug).maybeSingle()
      if (error) throw error
      if (!tenant) { report.push({ slug, missing: true }); continue }
      const tenantId = tenant.id as string
      const judgeUncounted = judgesUncounted(tenant.pos_stock_policy)

      const [menuItems, recipes, components, ingredients, units] = await Promise.all([
        readTenant<MenuItem>(admin, 'menu_items', 'id, name, is_available, auto_disabled_at, auto_86_snoozed_until, modifier_groups, variation_types, variations, addons', tenantId),
        readTenant<Recipe>(admin, 'recipes', 'id, target_type, menu_item_id, variation_option_id, addon_id, modifier_option_id', tenantId),
        readTenant<RecipeComponent>(admin, 'recipe_components', 'id, recipe_id, inventory_item_id, quantity, unit_id', tenantId),
        readTenant<Row>(admin, 'inventory_items', 'id, name, stock_unit_id, current_qty, is_active, counted_at', tenantId),
        readTenant<InventoryUnit>(admin, 'inventory_units', 'id, name, abbreviation, dimension, to_base_factor', tenantId),
      ])
      const unitsById = new Map(units.map((unit) => [unit.id, unit]))
      const ingredientById = new Map(ingredients.map((row) => [row.id as string, row]))
      const recipeIdsWithLines = new Set(components.map((component) => component.recipe_id))
      const stockedChoices = stockedChoiceIdsByDish(recipes, recipeIdsWithLines)
      const baseWithLines = new Set(recipes
        .filter((recipe) => recipe.target_type === 'menu_item' && recipe.menu_item_id && recipeIdsWithLines.has(recipe.id))
        .map((recipe) => recipe.menu_item_id as string))

      interface Choice { id: string; name: string; stocked: boolean; onSale: boolean; simple: boolean; linked: boolean }
      interface Dish { id: string; name: string; kind: 'choice-only' | 'base+choice'; groups: Array<{ name: string; choices: Choice[] }>; ingredientIds: Set<string>; isAvailable: boolean; autoHidden: boolean }
      const dishes: Dish[] = []
      for (const item of menuItems) {
        const stocked = stockedChoices.get(item.id) ?? new Set<string>()
        if (dishRecipeCoverage(item, stocked).withRecipe.length === 0) continue
        const groups = normalizeModifierGroups(item)
          .filter((group) => group.min_select > 0 && group.options.some((option) => stocked.has(option.id)))
          .map((group) => ({
            name: group.name,
            choices: group.options.map((option) => ({
              id: option.id,
              name: option.name,
              stocked: stocked.has(option.id),
              onSale: option.is_available !== false,
              simple: option.stock_mode === 'simple',
              linked: Boolean(option.menu_item_id),
            })),
          }))
        const choiceIds = new Set(groups.flatMap((group) => group.choices.map((choice) => choice.id)))
        const recipeIds = new Set(recipes
          .filter((recipe) => recipe.menu_item_id === item.id &&
            (recipe.target_type === 'menu_item' || choiceIds.has(recipe.modifier_option_id ?? recipe.addon_id ?? recipe.variation_option_id ?? '')))
          .map((recipe) => recipe.id))
        dishes.push({
          id: item.id,
          name: item.name,
          kind: baseWithLines.has(item.id) ? 'base+choice' : 'choice-only',
          groups,
          ingredientIds: new Set(components.filter((component) => recipeIds.has(component.recipe_id)).map((component) => component.inventory_item_id)),
          isAvailable: item.is_available,
          autoHidden: Boolean(item.auto_disabled_at),
        })
      }
      if (dishes.length === 0) { report.push({ slug, dishes: 0 }); continue }

      const ingredientIds = [...new Set(dishes.flatMap((dish) => [...dish.ingredientIds]))]
      const movements = await readIn<Row>(admin, 'stock_movements',
        'id, inventory_item_id, reason, quantity_delta, balance_after, outlet_id, order_id, created_at',
        'inventory_item_id', ingredientIds, (query) => query.eq('tenant_id', tenantId), 'created_at')
      movements.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))

      // Replay: store-wide balance = running sum of every delta (branch rows roll up).
      const balance = new Map<string, number>()
      const countedFrom = new Map<string, string>()
      const shelfAt = (counted: (id: string) => boolean) => toJudgedShelf(
        ingredientIds.flatMap((id) => {
          const row = ingredientById.get(id)
          if (!row) return []
          return [{
            id,
            stock_unit_id: row.stock_unit_id as string,
            current_qty: balance.get(id) ?? 0,
            is_active: row.is_active as boolean,
            counted_at: counted(id) ? 'counted' : null,
          }]
        }),
        unitsById,
        { judgeUncounted },
      )

      /** Per dish: which choices are out, and whether the proposed rule hides the dish. */
      const judge = (dish: Dish, shelf: ReturnType<typeof shelfAt>) => {
        const baseUnits = resolveProducibleUnits({ menuItemId: dish.id }, recipes, components, shelf, units)
        const outChoices: string[] = []
        let canBeMade = true
        for (const group of dish.groups) {
          let groupMakeable = false
          let judgedAny = false
          for (const choice of group.choices) {
            if (!choice.onSale) continue
            judgedAny = true
            if (!choice.stocked || choice.simple || choice.linked) { groupMakeable = true; continue }
            const made = resolveProducibleUnits(
              { menuItemId: dish.id, optionIds: [choice.id], addonIds: [choice.id], modifierOptionIds: [choice.id] },
              recipes, components, shelf, units,
            )
            if (made === 0) outChoices.push(choice.name)
            else groupMakeable = true
          }
          if (judgedAny && !groupMakeable) canBeMade = false
        }
        return { baseUnits, outChoices, canBeMade }
      }
      const blockersOf = (dish: Dish, shelf: ReturnType<typeof shelfAt>) => {
        const onShelf = new Map(shelf.map((item) => [item.id, item]))
        return [...dish.ingredientIds].flatMap((id) => {
          const item = onShelf.get(id)
          if (!item || !item.is_active) return []
          const alone = [item]
          const short = dish.groups.some((group) => group.choices.some((choice) => choice.stocked &&
            resolveProducibleUnits({ menuItemId: dish.id, optionIds: [choice.id], addonIds: [choice.id], modifierOptionIds: [choice.id] }, recipes, components, alone, units) === 0))
          return short ? [`${String(ingredientById.get(id)?.name)} (${Math.round(item.current_qty * 100) / 100} ${item.stockUnit.abbreviation})`] : []
        })
      }

      const hidden = new Map<string, Interval[]>()
      const deadOnMenu = new Map<string, Interval[]>()
      const state = new Map<string, { hide: boolean; dead: boolean }>()
      const evaluate = (at: string, only?: string) => {
        const shelf = shelfAt((id) => (countedFrom.get(id) ?? '￿') <= at)
        for (const dish of dishes) {
          if (only && !dish.ingredientIds.has(only)) continue
          const verdict = judge(dish, shelf)
          // choice-only: today never hidden, proposed hides when !canBeMade.
          // base+choice: today follows the base alone; "dead" = base says on sale, no configuration can be made.
          const hide = dish.kind === 'choice-only' && !verdict.canBeMade
          const dead = dish.kind === 'base+choice' && verdict.baseUnits !== 0 && !verdict.canBeMade
          const before = state.get(dish.id) ?? { hide: false, dead: false }
          for (const [flag, was, list] of [[hide, before.hide, hidden], [dead, before.dead, deadOnMenu]] as const) {
            const intervals = list.get(dish.id) ?? []
            if (flag && !was) intervals.push({ start: at, end: null, blockers: blockersOf(dish, shelf) })
            if (!flag && was && intervals.length > 0) intervals[intervals.length - 1].end = at
            list.set(dish.id, intervals)
          }
          state.set(dish.id, { hide, dead })
        }
      }

      // Auto-86 runs once per write (a sale, a count, a delivery), after all of
      // its rows. Rows a few seconds apart are one write, so they are applied
      // together and judged once: a count of forty shelves is not forty verdicts.
      let started = false
      const BATCH_MS = Number(process.env.BACKTEST_BATCH_MS ?? 5_000)
      for (let index = 0; index < movements.length;) {
        const batchStart = Date.parse(String(movements[index].created_at))
        let end = index
        while (end < movements.length && Date.parse(String(movements[end].created_at)) - batchStart <= BATCH_MS) end += 1
        const batch = movements.slice(index, end)
        const at = String(batch[batch.length - 1].created_at)
        if (!started && at >= windowStart) { evaluate(windowStart); started = true }
        for (const movement of batch) {
          const id = movement.inventory_item_id as string
          balance.set(id, (balance.get(id) ?? 0) + Number(movement.quantity_delta))
          if (COUNT_REASONS.has(String(movement.reason)) && !countedFrom.has(id)) countedFrom.set(id, at)
        }
        if (started) evaluate(at)
        index = end
      }
      if (!started) evaluate(windowStart)

      // Book vs table: the replayed balance should end where inventory_items stands.
      const replayDrift = ingredientIds.flatMap((id) => {
        const row = ingredientById.get(id)
        const book = Number(row?.current_qty ?? 0)
        const replay = balance.get(id) ?? 0
        return Math.abs(book - replay) > 1e-3 ? [{ ingredient: row?.name, table: book, replay: Math.round(replay * 1e4) / 1e4 }] : []
      })

      // Witness 1: what sold while the proposed rule would have hidden the dish.
      const orders = await readPaged<Row>((from, to) => admin.from('orders')
        .select('id, created_at, status').eq('tenant_id', tenantId).gte('created_at', windowStart).order('id').range(from, to))
      const liveOrders = new Map(orders.filter((order) => !DEAD_ORDER.has(String(order.status))).map((order) => [order.id as string, String(order.created_at)]))
      const lines = await readIn<Row>(admin, 'order_items', 'id, order_id, menu_item_id, quantity, variation_selections',
        'order_id', [...liveOrders.keys()], (query) => query.in('menu_item_id', dishes.map((dish) => dish.id)))

      // Witness 2: the next physical count of a blocking ingredient after a hide.
      const stocktakes = movements.filter((movement) => movement.reason === 'stocktake')

      const inside = (intervals: Interval[], at: string) => intervals.find((interval) => interval.start <= at && (interval.end === null || at < interval.end))
      const dishReports = dishes.map((dish) => {
        const sold = lines.filter((line) => line.menu_item_id === dish.id)
        const picks = (line: Row) => ((line.variation_selections ?? []) as Array<{ optionName?: string }>).map((pick) => pick.optionName).filter(Boolean).join(', ')
        const describe = (list: Map<string, Interval[]>) => {
          const intervals = list.get(dish.id) ?? []
          const inWindow = intervals.filter((interval) => (interval.end ?? now.toISOString()) >= windowStart)
          const soldDuring = sold.flatMap((line) => {
            const at = liveOrders.get(line.order_id as string) as string
            const interval = inside(inWindow, at)
            return interval ? [{ at, quantity: line.quantity, picked: picks(line), hiddenSince: interval.start }] : []
          })
          const hours = inWindow.reduce((sum, interval) => sum + (Date.parse(interval.end ?? now.toISOString()) - Date.parse(interval.start < windowStart ? windowStart : interval.start)) / 3_600_000, 0)
          const nextCounts = inWindow.slice(0, 10).map((interval) => {
            const later = stocktakes.filter((count) => String(count.created_at) > interval.start && dish.ingredientIds.has(count.inventory_item_id as string))
            const first = later[0]
            return first ? { hiddenSince: interval.start, countedAt: first.created_at, ingredient: ingredientById.get(first.inventory_item_id as string)?.name, delta: Number(first.quantity_delta) } : { hiddenSince: interval.start, countedAt: null }
          })
          const perDay = new Map<string, number>()
          for (const interval of inWindow) perDay.set(interval.start.slice(0, 10), (perDay.get(interval.start.slice(0, 10)) ?? 0) + 1)
          return {
            intervals: inWindow.length,
            hours: Math.round(hours * 10) / 10,
            maxHidesInOneDay: Math.max(0, ...perDay.values()),
            firstBlockers: inWindow[0]?.blockers ?? [],
            soldWhileHidden: soldDuring.reduce((sum, line) => sum + Number(line.quantity), 0),
            soldWhileHiddenSample: soldDuring.slice(0, 8),
            nextCounts,
            openNow: inWindow.some((interval) => interval.end === null),
          }
        }
        const today = judge(dish, shelfAt((id) => Boolean(ingredientById.get(id)?.counted_at)))
        return {
          dish: dish.name,
          kind: dish.kind,
          isAvailableNow: dish.isAvailable,
          autoHiddenNow: dish.autoHidden,
          groups: dish.groups.map((group) => `${group.name}: ${group.choices.map((choice) => `${choice.name}${choice.stocked ? '' : ' (no recipe)'}${choice.onSale ? '' : ' [off]'}`).join(' / ')}`),
          soldInWindow: sold.reduce((sum, line) => sum + Number(line.quantity), 0),
          todayShadow: {
            wouldHide: dish.kind === 'choice-only' && !today.canBeMade,
            deadOnMenu: dish.kind === 'base+choice' && today.baseUnits !== 0 && !today.canBeMade,
            outChoices: today.outChoices,
            blockers: blockersOf(dish, shelfAt((id) => Boolean(ingredientById.get(id)?.counted_at))),
          },
          proposedHide: dish.kind === 'choice-only' ? describe(hidden) : undefined,
          todayDeadOnMenu: dish.kind === 'base+choice' ? describe(deadOnMenu) : undefined,
        }
      })

      report.push({
        slug,
        policy: tenant.pos_stock_policy,
        judgeUncounted,
        window: { from: windowStart, to: now.toISOString() },
        movementsReplayed: movements.length,
        ordersInWindow: orders.length,
        replayDrift,
        dishes: dishReports,
      })
    }

    const out = process.env.BACKTEST_OUT
    if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
    expect(report.length).toBe(stores.length)
  }, 600_000)

  test('the storefront/checkout ceilings already say for Xin Chao (real getMenuStockAvailability)', async () => {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { getMenuStockAvailability } = await import('@/lib/inventory/menu-ceilings')
    const admin = createAdminClient()
    const slug = process.env.BACKTEST_CEILINGS_STORE ?? 'xin-chao'
    const { data: tenant } = await admin.from('tenants').select('id').eq('slug', slug).single()
    const tenantId = (tenant as { id: string }).id
    const { data: outlets } = await admin.from('outlets').select('id, name').eq('tenant_id', tenantId)
    const { data: items } = await admin.from('menu_items').select('id, name, modifier_groups, is_available').eq('tenant_id', tenantId)
    const names = new Map(((items ?? []) as Array<{ id: string; name: string; modifier_groups: Array<{ options: Array<{ id: string; name: string }> }> | null }>)
      .flatMap((item) => [[item.id, item.name] as const, ...(item.modifier_groups ?? []).flatMap((group) => group.options.map((option) => [option.id, `${item.name} · ${option.name}`] as const))]))
    const result: Record<string, unknown> = {}
    for (const outlet of [{ id: null, name: 'store-wide' }, ...((outlets ?? []) as Array<{ id: string; name: string }>)]) {
      const { dishes, options } = await getMenuStockAvailability(tenantId, outlet.id)
      result[outlet.name] = {
        dishCeilings: Object.fromEntries([...dishes].map(([id, units]) => [names.get(id) ?? id, units])),
        optionCeilings: Object.fromEntries([...options].flatMap(([, byOption]) => [...byOption].map(([id, units]) => [names.get(id) ?? id, units]))),
      }
    }
    const out = process.env.BACKTEST_CEILINGS_OUT
    if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2))
    expect(Object.keys(result).length).toBeGreaterThan(0)
  }, 120_000)

  test('shadow: the real reconcileWholeMenu / reconcileAuto86 with every write intercepted', async () => {
    const { createAdminClient } = await import('@/lib/supabase/admin')
    const { reconcileAuto86, reconcileWholeMenu } = await import('@/lib/inventory/auto-86-service')
    // The pre-change service, when a copy is on disk (BACKTEST_OLD_SERVICE=path of
    // `git show 7e93fe20:src/lib/inventory/auto-86-service.ts` with its auto-86 import
    // pointed at a copy of the old auto-86.ts): run side by side for an exact diff.
    const oldService = process.env.BACKTEST_OLD_SERVICE
      ? await import(process.env.BACKTEST_OLD_SERVICE) as typeof import('@/lib/inventory/auto-86-service')
      : null
    const { judgesUncounted } = await import('@/lib/inventory/judged-shelf')
    const admin = createAdminClient()

    /**
     * Reads pass through to the live database; a write never leaves this
     * process. `update(...)…select('id')` answers with the ids it was aimed
     * at, so the service reports what it WOULD have changed.
     */
    function shadow() {
      const writes: Array<{ table: string; patch: unknown; ids: string[] }> = []
      let reads = 0
      const client = {
        from(table: string) {
          const real = admin.from(table as never) as unknown as Record<string, unknown>
          const refuse = () => { throw new Error(`shadow: refused a write to ${table}`) }
          return new Proxy(real, {
            get(target, prop) {
              if (prop === 'insert' || prop === 'upsert' || prop === 'delete') return refuse
              if (prop === 'update') {
                return (patch: unknown) => {
                  const call = { table, patch, ids: [] as string[] }
                  const builder = {
                    eq: () => builder,
                    not: () => builder,
                    in: (column: string, values: string[]) => { if (column === 'id') call.ids = values; return builder },
                    select: async () => { writes.push(call); return { data: call.ids.map((id) => ({ id })), error: null } },
                  }
                  return builder
                }
              }
              if (prop === 'select') reads += 1
              const value = target[prop as string]
              return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
            },
          })
        },
      }
      return { client, writes, reads: () => reads }
    }

    const stores = (process.env.BACKTEST_STORES ?? DEFAULT_STORES.join(',')).split(',')
    const result: Row[] = []
    for (const slug of stores) {
      const { data: tenant } = await admin.from('tenants').select('id, pos_stock_policy').eq('slug', slug).maybeSingle()
      if (!tenant) continue
      const options = { judgeUncounted: judgesUncounted(tenant.pos_stock_policy) }
      const { data: names } = await admin.from('menu_items').select('id, name').eq('tenant_id', tenant.id)
      const nameOf = new Map(((names ?? []) as Array<{ id: string; name: string }>).map((row) => [row.id, row.name]))

      const timings: number[] = []
      let last: Awaited<ReturnType<typeof reconcileWholeMenu>> | null = null
      let reads = 0
      for (let run = 0; run < 3; run += 1) {
        const probe = shadow()
        const started = performance.now()
        last = await reconcileWholeMenu(probe.client, tenant.id, new Date(), options)
        timings.push(Math.round(performance.now() - started))
        reads = probe.reads()
      }

      // One ordinary sale's worth of ingredients: the size recipes of the first per-choice dish, if any.
      const { data: sizeRecipes } = await admin.from('recipes').select('id').eq('tenant_id', tenant.id).eq('target_type', 'modifier_option').limit(2)
      const { data: sizeLines } = await admin.from('recipe_components').select('inventory_item_id')
        .in('recipe_id', ((sizeRecipes ?? []) as Array<{ id: string }>).map((row) => row.id))
      const saleIngredients = [...new Set(((sizeLines ?? []) as Array<{ inventory_item_id: string }>).map((row) => row.inventory_item_id))]
      const saleTimings: number[] = []
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now()
        await reconcileAuto86(shadow().client, tenant.id, saleIngredients, new Date(), options)
        saleTimings.push(Math.round(performance.now() - started))
      }

      let before: Row | undefined
      if (oldService) {
        const probe = shadow()
        const started = performance.now()
        const previous = await oldService.reconcileWholeMenu(probe.client, tenant.id, new Date(), options)
        const wholeMs = Math.round(performance.now() - started)
        const saleStarted = performance.now()
        await oldService.reconcileAuto86(shadow().client, tenant.id, saleIngredients, new Date(), options)
        before = {
          wouldDisable: previous.disabled.map((id) => nameOf.get(id) ?? id),
          wouldReEnable: previous.reEnabled.map((id) => nameOf.get(id) ?? id),
          wholeMenuMs: wholeMs,
          wholeMenuSelects: probe.reads(),
          oneSaleMs: Math.round(performance.now() - saleStarted),
        }
      }

      result.push({
        slug,
        ...(before ? { before } : {}),
        wouldDisable: (last?.disabled ?? []).map((id) => nameOf.get(id) ?? id),
        wouldReEnable: (last?.reEnabled ?? []).map((id) => nameOf.get(id) ?? id),
        wholeMenuMs: timings,
        wholeMenuSelects: reads,
        oneSaleIngredients: saleIngredients.length,
        oneSaleMs: saleTimings,
      })
    }
    const out = process.env.BACKTEST_SHADOW_OUT
    if (out) fs.writeFileSync(out, JSON.stringify(result, null, 2))
    expect(result.length).toBeGreaterThan(0)
  }, 600_000)
})
