/**
 * Menu management shows what each dish earns (2026-11-26): "₱X profit · Y%" under the price, from
 * the dish's inventory recipe (else its typed cost), smallest size. Checked against the database's
 * OWN recipe costing (`inventory_recipe_cost`, the SQL twin of costing.ts the order cost snapshot
 * uses), plus the app's route `GET /api/menu/dish-profits` as the owner and with no session.
 * Read-only: nothing on sample-demo is written except the subscription hold (lifted, restored).
 * Run it ALONE by path (`drive/menu-profit.spec`): a bare `menu-profit` filter also matches a
 * worktree named whitelabel-menu-profit and runs every spec (2026-11-26).
 */
import { expect, test } from '@playwright/test'

import { adminSessionCookies } from '../../../../tests/e2e/admin-session'
import { ADMIN_EMAIL, liftHold, note, report, restoreHold, saveJson, serviceDb, settle, shot, SLUG, TENANT_ID, watch } from './lib'

test.describe.configure({ mode: 'serial' })
test.beforeAll(async () => {
  console.log(await liftHold())
})
test.afterAll(async () => {
  console.log(await restoreHold())
})

interface Expected {
  id: string
  name: string
  price: number
  cost: number
  profit: number
  percent: number
  /** A required choice group with more than one option. */
  hasSizes: boolean
}

interface Group {
  min_select?: number
  selection_mode?: string
  options?: Array<{ price_modifier?: number }>
}

/** Dishes with a base recipe, costed by the database itself. */
async function expectedFromDatabase(): Promise<Expected[]> {
  const db = serviceDb()
  const { data: recipes } = await db
    .from('recipes')
    .select('id, menu_item_id')
    .eq('tenant_id', TENANT_ID)
    .eq('target_type', 'menu_item')
  const out: Expected[] = []
  for (const recipe of recipes ?? []) {
    const { data: cost } = await db.rpc('inventory_recipe_cost', { p_tenant_id: TENANT_ID, p_recipe_id: recipe.id })
    const { data: dish } = await db
      .from('menu_items')
      .select('id, name, price, discounted_price, modifier_groups, variation_types')
      .eq('id', recipe.menu_item_id)
      .single()
    if (!dish || !(Number(cost) > 0)) continue
    // Unified groups win; else the grouped variation types (is_required = must pick one).
    const unified = (dish.modifier_groups ?? []) as Group[]
    const groups: Group[] = unified.length > 0
      ? unified
      : ((dish.variation_types ?? []) as Array<{ is_required?: boolean; options?: Group['options'] }>).map((t) => ({
          min_select: t.is_required ? 1 : 0,
          options: t.options,
        }))
    const required = groups.filter((g) => g.selection_mode !== 'quantity' && (g.min_select ?? 0) >= 1)
    const cheapest = required.reduce((sum, g) => sum + Math.min(...(g.options ?? []).map((o) => Number(o.price_modifier) || 0)), 0)
    const hasSizes = required.some((g) => (g.options ?? []).length > 1)
    const sale = dish.discounted_price === null ? NaN : Number(dish.discounted_price)
    const price = (Number.isFinite(sale) && sale < Number(dish.price) ? sale : Number(dish.price)) + cheapest
    const profit = Math.round((price - Number(cost)) * 100) / 100
    out.push({ id: dish.id, name: dish.name, price, cost: Number(cost), profit, percent: Math.round((profit / price) * 100), hasSizes })
  }
  return out
}

const peso = (n: number) => {
  const abs = Math.round(Math.abs(n) * 100) / 100
  const digits = Number.isInteger(abs) ? 0 : 2
  return `${n < 0 ? '-' : ''}₱${abs.toLocaleString('en-PH', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

test('menu list: profit under the price = database recipe cost', async ({ page, context }, info) => {
  await context.addCookies(await adminSessionCookies(ADMIN_EMAIL, `${SLUG}.localhost`))
  const seen = watch(page)
  const expected = await expectedFromDatabase()
  saveJson(`${info.project.name}-menu-profit-expected.json`, expected)
  expect(expected.length).toBeGreaterThan(0)

  const res = await page.goto('/admin/menu', { waitUntil: 'domcontentloaded' })
  expect(res?.url() ?? '').not.toMatch(/subscription|login/)
  await expect(page.getByTitle(/^Sells for/).first()).toBeVisible({ timeout: 120_000 })
  await settle(page, 1500)

  for (const dish of expected) {
    const row = page.locator('li').filter({ has: page.getByText(dish.name, { exact: true }) }).first()
    await row.scrollIntoViewIfNeeded()
    const line = row.getByTitle(/^Sells for/)
    // "from" = the dish has a required choice (sizes): its smallest version is shown.
    await expect(line).toHaveText(`${dish.hasSizes ? 'from ' : ''}${peso(dish.profit)} profit · ${dish.percent}%`)
    note(info, 'verdict', `${dish.name}: shows ${await line.innerText()} = db ₱${dish.price} − ₱${dish.cost}`)
  }
  const lines = await page.getByTitle(/^Sells for/).count()
  note(info, 'db-read', `${lines} profit lines on screen, ${expected.length} dishes costed by the database`)
  await shot(page, info, 'menu-profit-list', true)
  const first = page.locator('li').filter({ has: page.getByText(expected[0].name, { exact: true }) }).first()
  await first.scrollIntoViewIfNeeded()
  await shot(page, info, 'menu-profit-row')
  await report(page, info, seen, 'menu-profit')
  saveJson(`${info.project.name}-menu-profit-browser-problems.json`, [...new Set(seen.problems)])
})

test('route: owner gets the same figures; no session gets 401', async ({ page, context, request }, info) => {
  const anonymous = await request.get(`/api/menu/dish-profits?tenantId=${TENANT_ID}`)
  note(info, 'verdict', `no session → ${anonymous.status()}`)
  expect(anonymous.status()).toBe(401)

  await context.addCookies(await adminSessionCookies(ADMIN_EMAIL, `${SLUG}.localhost`))
  await page.goto('/admin/menu', { waitUntil: 'domcontentloaded' })
  const body = await page.evaluate(async (tenantId) => {
    const r = await fetch(`/api/menu/dish-profits?tenantId=${tenantId}`)
    return { status: r.status, json: await r.json() }
  }, TENANT_ID)
  saveJson(`${info.project.name}-dish-profits-route.json`, body)
  expect(body.status).toBe(200)
  for (const dish of await expectedFromDatabase()) {
    const got = body.json.data.profits[dish.id]
    expect(got).toBeTruthy()
    expect(got.profit).toBeCloseTo(dish.profit, 2)
    note(info, 'verdict', `route ${dish.name}: profit ${got.profit} = db ${dish.profit}`)
  }

  const otherStore = await page.evaluate(async () => {
    const r = await fetch('/api/menu/dish-profits?tenantId=00000000-0000-4000-8000-000000000001')
    return r.status
  })
  note(info, 'verdict', `owner asking for another store → ${otherStore}`)
  expect([403, 404]).toContain(otherStore)
})
