/**
 * Build and destroy a QA store. Every step uses the SAME writer production
 * uses where one exists (store + owner = onboarding's provisioning, menu = the
 * menu importer, payments = the payment-methods service, look = the launch
 * branding, units = the inventory service, offers = Boost autopilot, stamp
 * card = the onboarding starter card, customers = the customer backfill,
 * stock = checkout's claimed depletion, stamps = the loyalty lifecycle). The
 * rest is plain service-role rows in the shapes those screens write.
 *
 * Side effects on real people are impossible by construction: no push tokens,
 * no Messenger page, no SMS device, fake +63 900 phones, sms_consent false.
 */
import { seedDefaultUnits } from '@/lib/inventory/units-service'
import { importParsedMenu } from '@/lib/menu-import/import-parsed-menu'
import { createPaymentMethod } from '@/lib/payment-methods-service'
import { createTenantSupabase, isSlugTaken } from '@/lib/tenants-service'
import { createTenantOwnerWithClient } from '@/lib/tenant-owner-provisioning'
import { saveBrandingWithClient } from '@/lib/branding-write'
import { buildLaunchBranding } from '@/lib/onboarding/store-type'
import { buildOperatingHours } from '@/lib/onboarding/plan'

import {
  BRANCH_B_PRICE,
  FEATURED,
  INGREDIENTS,
  MANUALLY_SOLD_OUT,
  MENU,
  RECIPES,
  STAFF,
  VOUCHERS,
  buildHistory,
  orderTotal,
  type HistoryOrder,
} from './data'
import {
  QA_NAME_PREFIX,
  assertQaStore,
  assertRows,
  must,
  qaEmail,
  qid,
  readQaTenant,
  storeUrl,
  newPassword,
  type AdminClient,
  type QaAccount,
  type QaManifest,
} from './lib'

const LUCENA = { lat: 13.9373, lng: 121.617 }
const MINUTE_MS = 60_000

export interface CreateOptions {
  slug: string
  who: string
  /** Reuse these passwords (reset keeps the logins you already wrote down). */
  passwords?: Partial<Record<QaAccount['key'], string>>
  now?: Date
}

function step(title: string) {
  console.log(`\n${title}`)
}

// ── Store + owner ───────────────────────────────────────────────────────────

async function createStore(db: AdminClient, slug: string, name: string): Promise<string> {
  if (await isSlugTaken(slug, undefined, { client: db })) throw new Error(`slug ${slug} is taken`)
  const tenant = await createTenantSupabase(
    { name, slug, primary_color: '#c2410c', secondary_color: '#c2410c', logo_url: '', order_backend: 'platform' } as Parameters<typeof createTenantSupabase>[0],
    { client: db },
  )
  console.log(`  ✓ tenant ${tenant.id} (${slug})`)
  return tenant.id
}

async function storeSettings(db: AdminClient, tenantId: string, name: string) {
  const branding = buildLaunchBranding({ storeType: 'restaurant', storeName: name, brandColor: '#c2410c', hasItemPhotos: false })
  // Cache invalidation needs a Next request; a brand-new store has nothing cached, so its complaint is muted.
  const realError = console.error
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].startsWith('[refreshBrandingCaches]')) return
    realError(...args)
  }
  const saved = await saveBrandingWithClient(db, tenantId, branding).finally(() => {
    console.error = realError
  })
  if (!saved.success) throw new Error(`branding: ${saved.error}`)
  console.log('  ✓ launch branding (restaurant look)')

  const update = {
    order_backend: 'platform',
    is_prelaunch: false,
    timezone: 'Asia/Manila',
    // Open every day, long hours, not enforced: a test can run at any time.
    operating_hours: buildOperatingHours({ open: '06:00', close: '23:30', closedDays: [], stopOrdersWhenClosed: false } as never),
    enforce_operating_hours: false,
    restaurant_address: 'Quezon Ave, Lucena City, Quezon',
    restaurant_latitude: LUCENA.lat,
    restaurant_longitude: LUCENA.lng,
    multi_branch_enabled: true,
    outlet_selection_timing: 'after',
    inventory_enabled: true,
    auto_86_enabled: true,
    low_stock_alerts_enabled: true,
    menu_engineering_enabled: true,
    bundles_enabled: true,
    checkout_upsell_enabled: true,
    customer_hub_enabled: true,
    enable_order_management: true,
    app_enabled: true,
    lalamove_enabled: false,
    distance_delivery_enabled: false,
    email_notifications_enabled: false,
  }
  assertRows('tenant settings', must('tenants update', await db.from('tenants').update(update as never).eq('id', tenantId).select('id')), 1)

  const paidThrough = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  must(
    'tenant_subscriptions',
    await db
      .from('tenant_subscriptions')
      .upsert({ tenant_id: tenantId, status: 'active', paid_through: paidThrough, monthly_price_php: 0, notes: 'QA store (scripts/qa-store)' } as never)
      .select('tenant_id'),
  )
  console.log(`  ✓ subscription active, paid through ${paidThrough}`)
}

async function createLogin(db: AdminClient, email: string, password: string): Promise<string> {
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw new Error(`auth user ${email}: ${error?.message ?? 'no user'}`)
  return data.user.id
}

async function createAccounts(db: AdminClient, slug: string, tenantId: string, outlets: { a: string; b: string }, passwords: CreateOptions['passwords'] = {}): Promise<QaAccount[]> {
  const accounts: QaAccount[] = []
  const ownerEmail = qaEmail('owner', slug)
  const ownerPassword = passwords.owner ?? newPassword()
  const owner = await createTenantOwnerWithClient(db, { tenantId, email: ownerEmail, password: ownerPassword, displayName: 'QA Owner' })
  accounts.push({ key: 'owner', label: 'QA Owner', email: ownerEmail, password: ownerPassword, userId: owner.userId, permissions: null, outletId: null, proves: 'the owner: every screen, every setting' })
  console.log(`  ✓ owner ${ownerEmail}`)

  for (const spec of STAFF) {
    const email = qaEmail(spec.key, slug)
    const password = passwords[spec.key] ?? newPassword()
    const userId = await createLogin(db, email, password)
    const outletId = spec.branch ? outlets[spec.branch] : null
    // Same row shape manage-staff's createStaff writes.
    const { error } = await db.from('app_users').insert({
      user_id: userId,
      tenant_id: tenantId,
      role: 'admin',
      is_owner: false,
      outlet_id: outletId,
      permissions: spec.permissions,
      display_name: spec.label,
      email,
    } as never)
    if (error) {
      await db.auth.admin.deleteUser(userId)
      throw new Error(`app_users ${email}: ${error.message}`)
    }
    accounts.push({ key: spec.key, label: spec.label, email, password, userId, permissions: spec.permissions, outletId, proves: spec.proves })
    console.log(`  ✓ ${spec.key} ${email}`)
  }
  return accounts
}

// ── Branches, order types, payments, tables ─────────────────────────────────

async function createOutlets(db: AdminClient, slug: string, tenantId: string) {
  const a = qid(slug, 'outlet:a')
  const b = qid(slug, 'outlet:b')
  const base = { tenant_id: tenantId, timezone: 'Asia/Manila', supports_pickup: true, supports_delivery: true, supports_dine_in: true, is_active: true, delivery_radius_km: 8 }
  const rows = [
    { ...base, id: a, name: 'Main Branch', slug: 'main', address: 'Quezon Ave, Lucena City', latitude: LUCENA.lat, longitude: LUCENA.lng, sort_order: 0, phone: '+639000000001' },
    { ...base, id: b, name: 'Branch B', slug: 'branch-b', address: 'Merchan St, Lucena City', latitude: LUCENA.lat + 0.01, longitude: LUCENA.lng + 0.008, sort_order: 1, phone: '+639000000002' },
  ]
  assertRows('outlets', must('outlets', await db.from('outlets').insert(rows as never).select('id')), 2)
  return { a, b }
}

async function enableOrderTypes(db: AdminClient, tenantId: string): Promise<Record<string, string>> {
  const rows = must('order_types read', await db.from('order_types').select('id, type').eq('tenant_id', tenantId)) as { id: string; type: string }[]
  const byType: Record<string, string> = {}
  for (const row of rows) byType[row.type] = row.id
  for (const type of ['dine_in', 'pickup', 'delivery']) {
    if (!byType[type]) throw new Error(`no ${type} order type was created for the store`)
  }
  must('order_types enable', await db.from('order_types').update({ is_enabled: true }).eq('tenant_id', tenantId).in('type', ['dine_in', 'pickup', 'delivery']).select('id'))
  const others = Object.keys(byType).filter((type) => !['dine_in', 'pickup', 'delivery'].includes(type))
  if (others.length) must('order_types disable', await db.from('order_types').update({ is_enabled: false }).eq('tenant_id', tenantId).in('type', others).select('id'))
  console.log(`  ✓ order types on: dine_in, pickup, delivery${others.length ? ` (off: ${others.join(', ')})` : ''}`)
  return byType
}

async function createPayments(db: AdminClient, tenantId: string, orderTypes: Record<string, string>): Promise<Record<string, string>> {
  const ctx = { client: db }
  // Linked to every order type, as an owner does in Payment methods. (Onboarding passes [] here,
  // which leaves checkout saying "No payment methods yet" — found by this seeder 2026-11-24.)
  const on = ['dine_in', 'pickup', 'delivery'].map((type) => orderTypes[type])
  await createPaymentMethod(tenantId, 'Cash', 'Pay at the counter or to the rider.', undefined, true, on, false, true, ctx)
  await createPaymentMethod(tenantId, 'GCash', 'GCash 0900 000 0000 · QA Store (test number)', undefined, true, on, false, false, ctx)
  const rows = must('payment_methods read', await db.from('payment_methods').select('id, name').eq('tenant_id', tenantId)) as { id: string; name: string }[]
  const byName = Object.fromEntries(rows.map((row) => [row.name.toLowerCase(), row.id]))
  if (!byName.cash || !byName.gcash) throw new Error('payment methods were not created')
  console.log('  ✓ payments: Cash, GCash')
  return byName
}

async function createTables(db: AdminClient, slug: string, tenantId: string, outlets: { a: string; b: string }) {
  const rows = (['a', 'b'] as const).flatMap((branch) =>
    Array.from({ length: 6 }, (_, i) => ({
      id: qid(slug, `table:${branch}:${i + 1}`),
      tenant_id: tenantId,
      outlet_id: outlets[branch],
      label: `T${i + 1}`,
      seats: i < 4 ? 4 : 6,
      shape: i < 4 ? 'square' : 'rect',
      sort_order: i,
      is_active: true,
    })),
  )
  assertRows('dining_tables', must('dining_tables', await db.from('dining_tables').insert(rows as never).select('id')), rows.length)
}

// ── Menu ────────────────────────────────────────────────────────────────────

async function createMenu(db: AdminClient, tenantId: string, outlets: { a: string; b: string }) {
  const result = await importParsedMenu(db, tenantId, MENU)
  if (result.itemsFailed > 0 || result.itemsCreated !== MENU.items.length) {
    throw new Error(`menu import: ${result.itemsCreated}/${MENU.items.length} items (${result.errors.join('; ')})`)
  }
  console.log(`  ✓ menu imported: ${result.itemsCreated} dishes in ${result.categoriesCreated} categories`)
  const items = Object.fromEntries(
    (must('menu_items read', await db.from('menu_items').select('id, name').eq('tenant_id', tenantId)) as { id: string; name: string }[]).map((row) => [row.name, row.id]),
  )
  const categories = Object.fromEntries(
    (must('categories read', await db.from('categories').select('id, name').eq('tenant_id', tenantId)) as { id: string; name: string }[]).map((row) => [row.name, row.id]),
  )
  assertRows('featured dishes', must('featured', await db.from('menu_items').update({ is_featured: true } as never).in('id', FEATURED.map((dish) => items[dish])).select('id')), FEATURED.length)
  assertRows(`"${MANUALLY_SOLD_OUT}" sold out`, must('sold out', await db.from('menu_items').update({ is_available: false } as never).eq('id', items[MANUALLY_SOLD_OUT]).select('id')), 1)
  const override = { id: qid(tenantId, 'outlet-price:b'), tenant_id: tenantId, outlet_id: outlets.b, menu_item_id: items[BRANCH_B_PRICE.dish], is_listed: true, is_available: true, price: BRANCH_B_PRICE.price }
  assertRows(`Branch B price ${BRANCH_B_PRICE.dish} ₱${BRANCH_B_PRICE.price}`, must('outlet_menu_items', await db.from('outlet_menu_items').insert(override as never).select('id')), 1)
  return { items, categories }
}

// ── Inventory ───────────────────────────────────────────────────────────────

async function createInventory(db: AdminClient, slug: string, tenantId: string, items: Record<string, string>, outlets: { a: string; b: string }, ownerId: string) {
  const units = await seedDefaultUnits(tenantId, { client: db })
  const unitId = (abbreviation: string) => {
    const unit = units.find((row) => row.abbreviation === abbreviation)
    if (!unit) throw new Error(`unit ${abbreviation} missing`)
    return unit.id
  }
  console.log(`  ✓ ${units.length} default units`)

  const ingredients: Record<string, string> = {}
  const rows = INGREDIENTS.map((spec) => {
    const id = qid(slug, `ingredient:${spec.key}`)
    ingredients[spec.name] = id
    return { id, tenant_id: tenantId, name: spec.name, sku: `QA-${spec.key.toUpperCase()}`, stock_unit_id: unitId(spec.unit), unit_cost: spec.unitCost, is_prep: false, reorder_level: spec.reorderLevel, is_active: true }
  })
  assertRows('inventory_items', must('inventory_items', await db.from('inventory_items').insert(rows as never).select('id')), rows.length)

  const recipeRows: Record<string, unknown>[] = []
  const componentRows: Record<string, unknown>[] = []
  for (const [dish, parts] of Object.entries(RECIPES)) {
    const recipeId = qid(slug, `recipe:${dish}`)
    recipeRows.push({ id: recipeId, tenant_id: tenantId, target_type: 'menu_item', menu_item_id: items[dish] })
    Object.entries(parts).forEach(([key, quantity], index) => {
      const spec = INGREDIENTS.find((entry) => entry.key === key)!
      componentRows.push({ id: qid(slug, `component:${dish}:${key}`), tenant_id: tenantId, recipe_id: recipeId, inventory_item_id: qid(slug, `ingredient:${key}`), quantity, unit_id: unitId(spec.unit), sort_order: index })
    })
  }
  assertRows('recipes', must('recipes', await db.from('recipes').insert(recipeRows as never).select('id')), recipeRows.length)
  assertRows('recipe_components', must('recipe_components', await db.from('recipe_components').insert(componentRows as never).select('id')), componentRows.length)

  // Opening stock: one receive per branch shelf, through the ledger (service role).
  const movements = INGREDIENTS.flatMap((spec) =>
    (['a', 'b'] as const)
      .filter((branch) => spec.stock[branch] > 0)
      .map((branch) => ({
        id: qid(slug, `receive:${spec.key}:${branch}`),
        tenant_id: tenantId,
        inventory_item_id: qid(slug, `ingredient:${spec.key}`),
        outlet_id: outlets[branch],
        reason: 'receive',
        quantity_delta: spec.stock[branch],
        entered_quantity: spec.stock[branch],
        entered_unit_id: unitId(spec.unit),
        unit_cost: spec.unitCost,
        note: 'QA store opening stock',
        created_by: ownerId,
        created_at: new Date(Date.now() - 15 * 86_400_000).toISOString(),
      })),
  )
  assertRows('stock_movements (opening receive)', must('stock_movements', await db.from('stock_movements').insert(movements as never).select('id')), movements.length)
  return ingredients
}

// ── Vouchers ────────────────────────────────────────────────────────────────

async function createVouchers(db: AdminClient, slug: string, tenantId: string, items: Record<string, string>) {
  const vouchers: Record<string, string> = {}
  const rows = VOUCHERS.map((spec) => {
    const id = qid(slug, `voucher:${spec.key}`)
    vouchers[spec.code] = id
    return {
      id,
      tenant_id: tenantId,
      code: spec.code,
      name: spec.name,
      description: 'QA store voucher',
      discount_type: spec.discountType,
      discount_value: spec.value,
      max_discount_amount: spec.maxDiscount,
      min_order_amount: spec.minOrder,
      scope: spec.targetDish ? 'products' : 'universal',
      is_stackable: false,
      is_active: true,
      channels: ['checkout', 'pos', 'admin'],
      max_discounted_units: spec.unitLimit,
    }
  })
  assertRows('vouchers', must('vouchers', await db.from('vouchers').insert(rows as never).select('id')), rows.length)
  const targets = VOUCHERS.filter((spec) => spec.targetDish).map((spec) => ({ id: qid(slug, `voucher-target:${spec.key}`), voucher_id: vouchers[spec.code], target_type: 'menu_item', target_id: items[spec.targetDish!] }))
  assertRows('voucher_targets', must('voucher_targets', await db.from('voucher_targets').insert(targets as never).select('id')), targets.length)
  return vouchers
}

// ── Boost + loyalty ─────────────────────────────────────────────────────────

async function createOffers(db: AdminClient, slug: string, tenantId: string, items: Record<string, string>, categories: Record<string, string>) {
  const { applyLaunchBoost } = await import('@/lib/onboarding/boost-autopilot')
  const boost = await applyLaunchBoost({ client: db }, tenantId, { bestSellerIds: FEATURED.map((dish) => items[dish]) })
  if (boost.failed.length) throw new Error(`boost: ${boost.failed[0].reason}`)
  console.log(`  ✓ Boost autopilot: ${boost.applied.length} live (${boost.applied.map((offer) => offer.kind).join(', ') || 'none'}), ${boost.awaitingApproval.length} combo(s) waiting for the owner`)

  // One live combo on the menu (autopilot only FILES combos for approval).
  const bundleId = qid(slug, 'bundle:inasal-meal')
  must(
    'bundles',
    await db
      .from('bundles')
      .insert({ id: bundleId, tenant_id: tenantId, name: 'Inasal Meal Deal', description: 'Chicken Inasal + a drink', pricing_type: 'fixed', fixed_price: 229, is_active: true, show_on_menu: true, show_as_upsell: true, display_order: 0 } as never)
      .select('id'),
  )
  const slots = [
    { id: qid(slug, 'bundle-slot:main'), bundle_id: bundleId, name: 'Main', category_id: categories['Rice Meals'], pick_count: 1, sort_order: 0, included_item_ids: [items['Chicken Inasal']] },
    { id: qid(slug, 'bundle-slot:drink'), bundle_id: bundleId, name: 'Drink', category_id: categories.Drinks, pick_count: 1, sort_order: 1, included_item_ids: [items['Calamansi Juice'], items['Bottled Water'], items['Iced Coffee']] },
  ]
  assertRows('combo "Inasal Meal Deal" ₱229 (2 slots)', must('bundle_slots', await db.from('bundle_slots').insert(slots as never).select('id')), 2)

  // One item-page upgrade (autopilot only adds one when the menu has "Large"/"Meal" twins).
  const upgrade = {
    id: qid(slug, 'upgrade:silog-tapa'),
    tenant_id: tenantId,
    source_item_id: items['Bangus Silog'],
    target_item_id: items['Beef Tapa'],
    pair_type: 'upgrade',
    display_order: 0,
    is_active: true,
    upgrade_header: 'Make it Beef Tapa?',
    is_auto_generated: false,
  }
  assertRows('upgrade Bangus Silog → Beef Tapa', must('upsell_pairs', await db.from('upsell_pairs').insert(upgrade as never).select('id')), 1)
  return bundleId
}

async function createLoyalty(db: AdminClient, tenantId: string, name: string, items: Record<string, string>): Promise<string | null> {
  const { launchStarterLoyalty } = await import('@/lib/onboarding/launch-loyalty')
  const { switchLoyaltyLive } = await import('@/lib/loyalty/go-live-write')
  const result = await launchStarterLoyalty(db, tenantId, { storeName: name, bestSellerIds: FEATURED.map((dish) => items[dish]), typicalOrder: 250 })
  if (result.status !== 'created') {
    console.log(`  ! stamp card skipped: ${result.reason}`)
    return null
  }
  await switchLoyaltyLive(db, tenantId)
  console.log(`  ✓ stamp card live: ${result.threshold} orders → ${result.rewardLabel} (min ₱${result.minSpend})`)
  return result.programId
}

// ── History ─────────────────────────────────────────────────────────────────

interface HistoryContext {
  slug: string
  tenantId: string
  outlets: { a: string; b: string }
  orderTypes: Record<string, string>
  payments: Record<string, string>
  items: Record<string, string>
  ownerId: string
}

const ORDER_TYPE_NAME: Record<string, string> = { dine_in: 'Dine In', pickup: 'Pick Up', delivery: 'Delivery' }

function orderRow(ctx: HistoryContext, order: HistoryOrder) {
  const total = orderTotal(order)
  const guestName = order.guest?.name ?? 'Walk-in'
  return {
    id: qid(ctx.slug, `order:${order.n}`),
    tenant_id: ctx.tenantId,
    outlet_id: ctx.outlets[order.branch],
    customer_name: order.guest?.name ?? null,
    customer_contact: order.guest?.phone ?? null,
    total,
    status: order.status,
    created_at: order.createdAt,
    updated_at: new Date(new Date(order.createdAt).getTime() + 25 * MINUTE_MS).toISOString(),
    order_type_id: ctx.orderTypes[order.type],
    order_type: ORDER_TYPE_NAME[order.type],
    delivery_fee: order.deliveryFee,
    payment_method_id: ctx.payments[order.payment],
    payment_method_name: order.payment === 'cash' ? 'Cash' : 'GCash',
    payment_status: order.paid ? 'paid' : 'pending',
    amount_paid: order.paid ? total : 0,
    source: order.source,
    item_count: order.lines.reduce((sum, line) => sum + line.quantity, 0),
    cancel_reason: order.cancelReason,
    customer_data: {
      customer_name: guestName,
      ...(order.guest ? { customer_phone: order.guest.phone } : {}),
      ...(order.tableLabel ? { table_number: order.tableLabel } : {}),
      ...(order.type === 'delivery' ? { delivery_address: 'Gomez St, Lucena City', delivery_lat: '13.94', delivery_lng: '121.62', delivery_pin_confirmed: 'true', delivery_landmark: 'Across the bakery' } : {}),
      sms_consent: false,
      qa_store: true,
    },
  }
}

async function createHistory(db: AdminClient, ctx: HistoryContext, now: Date): Promise<string[]> {
  const history = buildHistory(ctx.slug, now)
  const orders = history.map((order) => orderRow(ctx, order))
  // In chunks: the daily-number trigger and store activity run per row.
  for (let i = 0; i < orders.length; i += 25) {
    const chunk = orders.slice(i, i + 25)
    assertRows(`orders ${i + 1}–${i + chunk.length}`, must('orders', await db.from('orders').insert(chunk as never).select('id')), chunk.length)
  }
  const lines = history.flatMap((order) =>
    order.lines.map((line, index) => ({
      id: qid(ctx.slug, `order-item:${order.n}:${index}`),
      order_id: qid(ctx.slug, `order:${order.n}`),
      menu_item_id: ctx.items[line.dish],
      menu_item_name: line.dish,
      variation: line.variation,
      addons: line.addons,
      quantity: line.quantity,
      price: line.unitPrice,
      subtotal: line.unitPrice * line.quantity,
      discount_amount: 0,
      category_name: line.category,
    })),
  )
  assertRows('order_items', must('order_items', await db.from('order_items').insert(lines as never).select('id')), lines.length)

  const charges = history
    .filter((order) => order.paid)
    .map((order) => ({
      id: qid(ctx.slug, `payment:${order.n}`),
      tenant_id: ctx.tenantId,
      order_id: qid(ctx.slug, `order:${order.n}`),
      kind: 'charge',
      amount: orderTotal(order),
      payment_method_id: ctx.payments[order.payment],
      payment_method_name: order.payment === 'cash' ? 'Cash' : 'GCash',
      outlet_id: ctx.outlets[order.branch],
      recorded_by: ctx.ownerId,
      created_at: new Date(new Date(order.createdAt).getTime() + 20 * MINUTE_MS).toISOString(),
    }))
  assertRows('order_payments (charges)', must('order_payments', await db.from('order_payments').insert(charges as never).select('id')), charges.length)

  // Stock: the SAME claimed depletion checkout runs, per order, on its branch shelf.
  const { applyOrderStockBestEffort } = await import('@/lib/inventory/order-stock-service')
  const { buildDepletionItemsFromOrderRows } = await import('@/lib/inventory/customer-order-items')
  let deducted = 0
  for (const order of history.filter((entry) => entry.status !== 'cancelled')) {
    const rows = order.lines.map((line) => ({ menu_item_id: ctx.items[line.dish], quantity: line.quantity }))
    const outcome = await applyOrderStockBestEffort(ctx.tenantId, qid(ctx.slug, `order:${order.n}`), buildDepletionItemsFromOrderRows(rows), 'sale', 0, ctx.outlets[order.branch], { context: { source: 'system' } })
    if (outcome === 'failed') throw new Error(`stock deduction failed for order #${order.n}`)
    deducted += 1
  }
  console.log(`  ✓ stock spent for ${deducted} orders (checkout's own depletion)`)

  // Customers: the same backfill the platform runs over order history.
  const { createSupabaseCustomerStore } = await import('@/lib/customers-service')
  const { backfillCustomers } = await import('@/lib/customers-backfill')
  const report = await backfillCustomers(
    createSupabaseCustomerStore(db as never),
    ctx.tenantId,
    orders.map((row) => ({ id: row.id, name: row.customer_name, contact: row.customer_contact, customerData: row.customer_data, customerId: null, status: row.status })),
    { execute: true },
  )
  console.log(`  ✓ customers: ${report.customersTouched} guests from ${report.identifiable} orders (${report.skipped} walk-ins)`)
  return orders.map((row) => row.id)
}

async function earnStamps(db: AdminClient, ctx: HistoryContext, orderIds: string[]) {
  const { runLoyaltyForOrder } = await import('@/lib/loyalty/lifecycle')
  let earned = 0
  for (const id of orderIds) {
    const result = await runLoyaltyForOrder(db as never, { tenantId: ctx.tenantId, backend: 'platform_supabase', externalOrderId: id })
    if (result) earned += 1
  }
  const { data } = await db.from('loyalty_balances').select('customer_key, balance').eq('tenant_id', ctx.tenantId)
  console.log(`  ✓ loyalty lifecycle ran on ${orderIds.length} orders (${earned} answered); ${data?.length ?? 0} member balance(s)`)
}

// ── Create / destroy ────────────────────────────────────────────────────────

export async function createQaStore(db: AdminClient, options: CreateOptions): Promise<QaManifest> {
  const { slug, who } = options
  const now = options.now ?? new Date()
  const name = `${QA_NAME_PREFIX}${who.charAt(0).toUpperCase()}${who.slice(1)}'s Kitchen`
  if (!slug.startsWith('qa-')) throw new Error(`Refusing: ${slug} is not a qa- slug`)

  step(`Store ${name} (${slug})`)
  const tenantId = await createStore(db, slug, name)
  let accounts: QaAccount[] = []
  try {
    await storeSettings(db, tenantId, name)
    step('Branches, order types, payments, tables')
    const outlets = await createOutlets(db, slug, tenantId)
    const orderTypes = await enableOrderTypes(db, tenantId)
    const payments = await createPayments(db, tenantId, orderTypes)
    await createTables(db, slug, tenantId, outlets)
    step('Logins')
    accounts = await createAccounts(db, slug, tenantId, outlets, options.passwords)
    const ownerId = accounts[0].userId
    step('Menu')
    const { items, categories } = await createMenu(db, tenantId, outlets)
    step('Inventory')
    const ingredients = await createInventory(db, slug, tenantId, items, outlets, ownerId)
    step('Vouchers')
    const vouchers = await createVouchers(db, slug, tenantId, items)
    step('Boost Sales')
    const bundleId = await createOffers(db, slug, tenantId, items, categories)
    step('Loyalty')
    const loyaltyProgramId = await createLoyalty(db, tenantId, name, items)
    step('14 days of orders')
    const ctx = { slug, tenantId, outlets, orderTypes, payments, items, ownerId }
    const historyOrderIds = await createHistory(db, ctx, now)
    await earnStamps(db, ctx, historyOrderIds)

    return {
      version: 1,
      slug,
      tenantId,
      name,
      who,
      createdAt: now.toISOString(),
      baseUrl: storeUrl(slug),
      accounts,
      outlets,
      orderTypes,
      paymentMethods: payments,
      categories,
      items,
      vouchers,
      ingredients,
      bundleId,
      loyaltyProgramId,
      historyOrderIds,
    }
  } catch (error) {
    console.error(`\nBuild failed, removing the half-built store: ${error instanceof Error ? error.message : error}`)
    await destroyQaStore(db, slug).catch((cleanupError) => console.error(`cleanup also failed: ${cleanupError instanceof Error ? cleanupError.message : cleanupError}`))
    throw error
  }
}

/** Tables that do NOT cascade from tenants (checked 2026-11-24): cleared first, by tenant. */
const NON_CASCADING = ['loyalty_pos_quotes', 'loyalty_pos_settlements', 'loyalty_pos_projection_jobs', 'platform_device_tokens', 'university_lesson_progress', 'store_onboardings', 'checkout_leads'] as const

/** Tables a destroy must leave empty for the store (spot check after the cascade). */
export const DESTROY_CHECK_TABLES = ['orders', 'menu_items', 'categories', 'outlets', 'order_types', 'payment_methods', 'vouchers', 'inventory_items', 'stock_movements', 'customers', 'loyalty_programs', 'loyalty_balances', 'bundles', 'upsell_pairs', 'order_payments', 'dining_tables', 'app_users'] as const

export async function destroyQaStore(db: AdminClient, slug: string, knownUserIds: readonly string[] = []): Promise<void> {
  const { tenant } = await readQaTenant(db, slug)
  const users = tenant ? (must('app_users', await db.from('app_users').select('user_id, email').eq('tenant_id', tenant.id)) as { user_id: string; email: string | null }[]) : []
  if (tenant) {
    // A half-built store may have no owner yet; then only the name + slug tests apply.
    if (users.length) await assertQaStore(db, slug)
    else if (!tenant.slug.startsWith('qa-') || !tenant.name.startsWith(QA_NAME_PREFIX)) throw new Error(`Refusing "${slug}": not a QA store`)

    // Store first, logins after: deleting a login first makes Postgres null out
    // created_by on immutable rows (loyalty_program_versions refuses that), so
    // the cascade from the store has to remove those rows before the user goes.
    for (const table of NON_CASCADING) {
      const { error } = await db.from(table as never).delete().eq('tenant_id', tenant.id)
      if (error && !/does not exist|schema cache/i.test(error.message)) throw new Error(`${table} delete: ${error.message}`)
    }
    const { error: usersError } = await db.from('app_users').delete().eq('tenant_id', tenant.id)
    if (usersError) throw new Error(`app_users delete: ${usersError.message}`)
    const { error } = await db.from('tenants').delete().eq('id', tenant.id).eq('slug', slug)
    if (error) throw new Error(`tenants delete: ${error.message}`)

    const leftovers: string[] = []
    for (const table of DESTROY_CHECK_TABLES) {
      const { count, error: countError } = await db.from(table as never).select('*', { count: 'exact', head: true }).eq('tenant_id', tenant.id)
      if (countError) leftovers.push(`${table}: ${countError.message}`)
      else if (count) leftovers.push(`${table}: ${count}`)
    }
    if (leftovers.length) throw new Error(`destroy left rows behind: ${leftovers.join(', ')}`)
  } else {
    console.log(`  · ${slug}: store already gone`)
  }

  // Logins: the store's, plus any the manifest knows (a failed earlier destroy can leave one behind).
  const ids = new Set([...users.map((user) => user.user_id), ...knownUserIds])
  let removed = 0
  for (const id of ids) {
    const { data } = await db.auth.admin.getUserById(id)
    if (!data?.user) continue
    // Never delete a login that is not one of this store's test logins.
    if (!data.user.email?.endsWith(`+${slug}@webnegosyo.test`)) throw new Error(`Refusing to delete login ${data.user.email}: not a ${slug} test login`)
    const { error } = await db.auth.admin.deleteUser(id)
    if (error) throw new Error(`auth delete ${data.user.email}: ${error.message}`)
    removed += 1
  }
  console.log(`  ✓ ${slug} destroyed (${removed} logins removed, 0 rows left in ${DESTROY_CHECK_TABLES.length} checked tables)`)
}
