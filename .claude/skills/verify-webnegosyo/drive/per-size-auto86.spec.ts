/**
 * Per-size auto-86 (docs/plans/2026-12-17-per-choice-auto-86.md) on sample-demo.
 *
 * A throwaway dish shaped like Xin Chao's drinks: one REQUIRED "Size" group (pick 1), no dish
 * recipe, the ingredients only on the sizes (Regular = 1 syrup, Large = 2). Stock moves through
 * the merchant app's own route (`POST /api/inventory/movement`, Bearer = the demo admin), so the
 * real `processStockLevelChanges` → `reconcileAuto86` runs in the dev server under test.
 *
 *   receive 3  → on sale, both sizes open
 *   waste 2    → shelf 1: Large sold out, Regular open, dish STILL on sale (decision B), the
 *                Large already in the cart is refused at checkout (no order row)
 *   waste 1    → shelf 0: auto-86 hides the dish; register ceilings say 0; switching it back
 *                on asks for confirmation and names the ingredient
 *   receive 5  → auto-86 puts it back
 *
 * Everything it creates (dish, recipes, ingredient, ledger, shelf, the one "out" alert and its
 * notification) is deleted in afterAll. Draining to 0 raises ONE out-of-stock alert: one push
 * to the demo owner's phone.
 *
 *   EVIDENCE=… npx playwright test -c .claude/skills/verify-webnegosyo/playwright.verify.config.ts \
 *     --output "$EVIDENCE/pw-per-size" --project=desktop per-size-auto86
 */
import { createClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'

import { IDS, qaId, QA_TAG } from '../../../../scripts/seed/sample-demo-qa-lib'
import { ADMIN_EMAIL, chooseCashAndSubmit, fillDineIn, liftHold, note, PORT, restoreHold, saveJson, serviceDb, settle, shot, TENANT_ID, watch } from './lib'

const DISH = qaId('per-size-auto86:dish')
const SYRUP = qaId('per-size-auto86:ingredient')
const RECIPE_REGULAR = qaId('per-size-auto86:recipe:regular')
const RECIPE_LARGE = qaId('per-size-auto86:recipe:large')
const NAME = 'QA Per-Size Shake'
const GUEST = 'QA-SEED PerSize'
const ORIGIN = `http://sample-demo.localhost:${PORT}`

test.describe.configure({ mode: 'serial' })

let token = ''
let outletId = ''
let pc = ''

async function accessToken(): Promise<string> {
  const admin = serviceDb()
  const { data: link, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email: ADMIN_EMAIL })
  if (error || !link.properties?.hashed_token) throw new Error(`generateLink: ${error?.message}`)
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } })
  const { data, error: otpError } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token })
  if (otpError || !data.session) throw new Error(`verifyOtp: ${otpError?.message}`)
  return data.session.access_token
}

async function move(reason: 'receive' | 'waste', quantity: number) {
  const res = await fetch(`${ORIGIN}/api/inventory/movement`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ tenantId: TENANT_ID, inventory_item_id: SYRUP, reason, quantity, unit_id: pc, outletId, note: `[${QA_TAG}] per-size auto-86 walk` }),
  })
  const body = await res.json().catch(() => null)
  expect(res.status, JSON.stringify(body)).toBe(200)
  return body
}

async function state(label: string) {
  const db = serviceDb()
  const { data: dish } = await db.from('menu_items').select('is_available, auto_disabled_at, auto_86_snoozed_until').eq('id', DISH).single()
  const { data: item } = await db.from('inventory_items').select('current_qty').eq('id', SYRUP).single()
  const { data: shelf } = await db.from('inventory_stock').select('outlet_id, current_qty').eq('inventory_item_id', SYRUP)
  const ceilings = await fetch(`${ORIGIN}/api/inventory/ceilings?tenantId=${TENANT_ID}&outletId=${outletId}`, {
    headers: { authorization: `Bearer ${token}` },
  }).then((r) => r.json())
  const row = {
    label,
    dish,
    storeQty: (item as { current_qty: number }).current_qty,
    shelf,
    dishCeiling: ceilings?.ceilings?.[DISH] ?? null,
    optionCeilings: ceilings?.optionCeilings?.[DISH] ?? null,
  }
  saveJson(`per-size-${label}`, { ...row, ceilingsRaw: ceilings })
  return row as typeof row & { dish: { is_available: boolean; auto_disabled_at: string | null } }
}

async function openDish(page: Page) {
  await page.goto(`/menu/item/${DISH}`, { waitUntil: 'domcontentloaded' })
  await settle(page, 5000)
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 120_000 })
}

const size = (page: Page, name: 'Regular' | 'Large') => page.getByRole('button', { name: new RegExp(`^${name}`) }).first()

async function cleanup() {
  const db = serviceDb()
  const { data: alerts } = await db.from('stock_alerts').select('id').eq('tenant_id', TENANT_ID).eq('inventory_item_id', SYRUP)
  const alertIds = (alerts ?? []).map((a) => a.id as string)
  if (alertIds.length) await db.from('merchant_notifications').delete().eq('tenant_id', TENANT_ID).in('stock_alert_id', alertIds)
  await db.from('stock_alerts').delete().eq('tenant_id', TENANT_ID).eq('inventory_item_id', SYRUP)
  await db.from('recipe_components').delete().eq('tenant_id', TENANT_ID).in('recipe_id', [RECIPE_REGULAR, RECIPE_LARGE])
  await db.from('recipes').delete().eq('tenant_id', TENANT_ID).in('id', [RECIPE_REGULAR, RECIPE_LARGE])
  await db.from('menu_items').delete().eq('tenant_id', TENANT_ID).eq('id', DISH)
  await db.from('stock_movements').delete().eq('tenant_id', TENANT_ID).eq('inventory_item_id', SYRUP)
  await db.from('inventory_stock').delete().eq('tenant_id', TENANT_ID).eq('inventory_item_id', SYRUP)
  await db.from('inventory_items').delete().eq('tenant_id', TENANT_ID).eq('id', SYRUP)
  const { data: left } = await db.from('menu_items').select('id').eq('id', DISH)
  const { data: leftItem } = await db.from('inventory_items').select('id').eq('id', SYRUP)
  console.log(`per-size cleanup: ${alertIds.length} alert(s); dish left=${left?.length ?? 0}, ingredient left=${leftItem?.length ?? 0}`)
}

test.beforeAll(async () => {
  // The dish switch is an admin change: a store on hold refuses it (SubscriptionPausedError).
  console.log(await liftHold())
  const db = serviceDb()
  await cleanup()
  const { data: unit } = await db.from('inventory_units').select('id').eq('tenant_id', TENANT_ID).eq('abbreviation', 'pc').single()
  pc = (unit as { id: string }).id
  const { data: outlet } = await db.from('outlets').select('id').eq('tenant_id', TENANT_ID).eq('is_active', true).single()
  outletId = (outlet as { id: string }).id
  token = await accessToken()

  const ins = async (table: string, rows: object[]) => {
    const { data, error } = await db.from(table).insert(rows).select('id')
    if (error || data?.length !== rows.length) throw new Error(`${table}: ${error?.message ?? `${data?.length} rows`}`)
  }
  await ins('inventory_items', [{ id: SYRUP, tenant_id: TENANT_ID, name: 'QA Size Syrup', sku: 'QA-SYRUP', category: QA_TAG, stock_unit_id: pc, unit_cost: 5, is_prep: false, reorder_level: 0, is_active: true }])
  await ins('menu_items', [{
    id: DISH, tenant_id: TENANT_ID, category_id: IDS.category, name: NAME, description: `[${QA_TAG}] per-size auto-86 walk`,
    price: 120, order: 9, image_url: '', is_featured: false, is_available: true, variations: [], variation_types: [], addons: [],
    modifier_groups: [{
      id: 'qa-ps-size', name: 'Size', min_select: 1, max_select: 1, display_order: 0,
      options: [
        { id: 'qa-ps-regular', name: 'Regular', price_modifier: 0, is_default: true, display_order: 0 },
        { id: 'qa-ps-large', name: 'Large', price_modifier: 30, is_default: false, display_order: 1 },
      ],
    }],
  }])
  await ins('recipes', [
    { id: RECIPE_REGULAR, tenant_id: TENANT_ID, target_type: 'modifier_option', menu_item_id: DISH, modifier_option_id: 'qa-ps-regular', notes: QA_TAG },
    { id: RECIPE_LARGE, tenant_id: TENANT_ID, target_type: 'modifier_option', menu_item_id: DISH, modifier_option_id: 'qa-ps-large', notes: QA_TAG },
  ])
  await ins('recipe_components', [
    { tenant_id: TENANT_ID, recipe_id: RECIPE_REGULAR, inventory_item_id: SYRUP, quantity: 1, unit_id: pc, sort_order: 0 },
    { tenant_id: TENANT_ID, recipe_id: RECIPE_LARGE, inventory_item_id: SYRUP, quantity: 2, unit_id: pc, sort_order: 0 },
  ])
})

test.afterAll(async () => {
  if (process.env.PER_SIZE_KEEP !== '1') await cleanup()
  console.log(await restoreHold())
})

test('per-size dish: sold out by size, hidden at zero, back after a delivery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one walk, from the desktop project')
  const seen = watch(page)

  // 1. Stocked: on sale, both sizes open.
  await move('receive', 3)
  const s1 = await state('1-stocked')
  note(info, 'db', JSON.stringify(s1))
  expect(s1.storeQty).toBe(3)
  expect(s1.dish.is_available).toBe(true)
  expect(s1.dishCeiling).toBeNull()
  await openDish(page)
  await expect(size(page, 'Regular')).toBeEnabled()
  await expect(size(page, 'Large')).toBeEnabled()
  await size(page, 'Large').click()
  await shot(page, info, 'ps1-stocked-both-sizes', true)
  await page.getByRole('button', { name: 'Add To Cart' }).click()
  await page.waitForTimeout(2000)

  // 2. Shelf 1: Large can't be made, Regular can. The dish stays on sale.
  await move('waste', 2)
  const s2 = await state('2-large-out')
  note(info, 'db', JSON.stringify(s2))
  expect(s2.storeQty).toBe(1)
  expect(s2.dish.is_available, 'one size out must not hide the dish').toBe(true)
  expect(s2.dish.auto_disabled_at).toBeNull()
  expect(s2.dishCeiling, 'dish cap stays absent while a size is left').toBeNull()
  await openDish(page)
  await expect(size(page, 'Large')).toBeDisabled({ timeout: 60_000 })
  await expect(size(page, 'Regular')).toBeEnabled()
  await shot(page, info, 'ps2-large-sold-out', true)

  // The Large already in the cart is refused at checkout.
  await page.goto('/cart', { waitUntil: 'domcontentloaded' })
  await settle(page, 3000)
  await shot(page, info, 'ps3-cart-with-large', true)
  const proceed = page.getByRole('button', { name: 'Proceed to Checkout' })
  if (await proceed.isEnabled().catch(() => false)) {
    await proceed.click()
    await page.waitForURL('**/checkout', { timeout: 120_000 })
    await settle(page, 6000)
    await fillDineIn(page, GUEST, false)
    await chooseCashAndSubmit(page)
    await page.waitForTimeout(5000)
  }
  await shot(page, info, 'ps4-checkout-refused', true)
  const { data: orders } = await serviceDb().from('orders').select('id').eq('tenant_id', TENANT_ID).eq('customer_name', GUEST)
  note(info, 'db', `orders named ${GUEST}: ${orders?.length ?? 0}`)
  expect(orders ?? [], 'a Large the shelf cannot make must not become an order').toEqual([])

  // 3. Shelf 0: every size out → auto-86 hides the dish.
  await move('waste', 1)
  const s3 = await state('3-all-out')
  note(info, 'db', JSON.stringify(s3))
  expect(s3.storeQty).toBe(0)
  expect(s3.dish.is_available, 'every size out must hide the dish').toBe(false)
  expect(s3.dish.auto_disabled_at).not.toBeNull()
  expect(s3.dishCeiling).toBe(0)
  await page.goto('/menu', { waitUntil: 'domcontentloaded' })
  await settle(page, 5000)
  await expect(page.getByText(NAME)).toHaveCount(0, { timeout: 60_000 })
  await shot(page, info, 'ps5-menu-hidden', true)

  // The register's "switch it back on" asks first and names the ingredient.
  const confirm = await fetch(`${ORIGIN}/api/inventory/dish-availability`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ tenantId: TENANT_ID, menuItemId: DISH, isAvailable: true }),
  }).then(async (r) => ({ status: r.status, body: await r.json() }))
  saveJson('per-size-dish-availability', confirm)
  note(info, 'api', JSON.stringify(confirm))
  expect(confirm.body.status).toBe('needs_confirmation')
  expect(JSON.stringify(confirm.body.blockers)).toContain('QA Size Syrup')
  const { data: still } = await serviceDb().from('menu_items').select('is_available').eq('id', DISH).single()
  expect((still as { is_available: boolean }).is_available, 'needs_confirmation must not switch it on').toBe(false)

  // 4. A delivery: auto-86 puts it back.
  await move('receive', 5)
  const s4 = await state('4-delivered')
  note(info, 'db', JSON.stringify(s4))
  expect(s4.storeQty).toBe(5)
  expect(s4.dish.is_available).toBe(true)
  expect(s4.dish.auto_disabled_at).toBeNull()
  expect(s4.dishCeiling).toBeNull()
  await page.goto('/menu', { waitUntil: 'domcontentloaded' })
  await settle(page, 5000)
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 60_000 })
  await shot(page, info, 'ps6-menu-back', true)
  await openDish(page)
  await expect(size(page, 'Large')).toBeEnabled({ timeout: 60_000 })
  await shot(page, info, 'ps7-both-sizes-back', true)

  saveJson('per-size-browser', { problems: seen.problems, policy: seen.policy.length })
})
