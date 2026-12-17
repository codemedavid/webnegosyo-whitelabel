/**
 * "What happens if…" — scenario pass on a QA store.
 *
 * Each scenario does something a real diner or merchant does, THROUGH THE UI,
 * then reads every place that number shows up and answers two questions:
 *
 *   1. Did each surface move the way the business rule says? (expected deltas)
 *   2. Do the surfaces still agree with each other? (coherence: Reports screen
 *      = Dashboard = the report SQL as the owner; Branch A + Branch B = store;
 *      the Branch B account sees exactly Branch B; stock moved by the recipe.)
 *
 * The answers land in <evidence>/qa/scenarios.jsonl and the HTML report
 * (report.ts) as a before → after table per scenario with screenshots, i.e.
 * "this is what analytics will look like if this happens".
 *
 * Serial and stateful: scenarios build on each other (S2 pays S1's order).
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'

import { serviceClient } from '../../../scripts/qa-store/lib'

import { manifest, note, pesoAfter, record, settle, shot, signIn, watch } from './qa'
import { peso, readTruth, type Truth } from './truth'

// In order, one worker, but a failed scenario doesn't skip the rest (each one still reports).
test.describe.configure({ mode: 'default' })

const RUN = Date.now().toString(36).slice(-4)
const db = serviceClient()

// ── Staying signed in, and knowing when the server (not the app) is the problem ──

const loginOf = new WeakMap<Page, 'owner' | 'branch'>()

/** Open an admin page; if the session was dropped (login screen), sign in again once. */
async function staffGoto(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'domcontentloaded' })
  if (/\/login(\?|$)/.test(new URL(page.url()).pathname)) {
    const key = loginOf.get(page)
    if (!key) throw new Error(`${path} sent us to the login screen`)
    await signIn(page.context(), key)
    await page.goto(path, { waitUntil: 'domcontentloaded' })
  }
}

/** A hung dev server makes every step time out; say THAT instead of blaming the app. */
async function assertServerAnswers() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 90_000)
  try {
    const response = await fetch(`${manifest.baseUrl}/menu`, { signal: controller.signal })
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`)
  } catch (error) {
    throw new Error(`ENVIRONMENT: the dev server at ${manifest.baseUrl} is not answering (${error instanceof Error ? error.message : error}). Restart it (launch.sh) — this run is INCONCLUSIVE, not an app failure.`)
  } finally {
    clearTimeout(timer)
  }
}

// ── Reading the screens ─────────────────────────────────────────────────────

interface Screens {
  reportsNet: number | null
  reportsDiscounts: number | null
  dashboardSales: number | null
  dashboardOrders: number | null
  /** The "N placed today · ₱X" line above the tiles. */
  bannerOrders: number | null
  bannerAmount: number | null
  branchReportsNet: number | null
}

async function textOf(page: Page): Promise<string> {
  return page.locator('main').innerText({ timeout: 20_000 }).catch(() => page.locator('body').innerText())
}

/** Numbers as the owner (and the Branch B lead) SEE them, today. */
async function readScreens(owner: Page, branch: Page, label: string): Promise<Screens> {
  await staffGoto(owner, '/admin/reports?period=today')
  await settle(owner, 3000)
  const reports = await textOf(owner)
  await shot(owner, `scenario-${label}-reports`, true)
  await staffGoto(owner, '/admin?range=today')
  await settle(owner, 3000)
  const dashboard = await textOf(owner)
  await shot(owner, `scenario-${label}-dashboard`, true)
  await staffGoto(branch, '/admin/reports?period=today')
  await settle(branch, 3000)
  const branchReports = await textOf(branch)
  await shot(branch, `scenario-${label}-branch-b-reports`, true)
  // Tiles read "Sales\n₱709" / "Orders\n2"; the sidebar's "Sales" link has no amount after it.
  const salesTile = /\bSales\s*\n+\s*₱\s?([\d,]+(?:\.\d{1,2})?)/.exec(dashboard)
  const ordersTile = /\bOrders\s*\n+\s*([\d,]+)\s*\n/.exec(dashboard)
  const banner = /(\d+) placed today\s*·\s*₱\s?([\d,]+(?:\.\d{1,2})?)/.exec(dashboard)
  const num = (text?: string) => (text === undefined ? null : Number(text.replace(/,/g, '')))
  return {
    reportsNet: pesoAfter(reports, /Net sales/i),
    reportsDiscounts: pesoAfter(reports, /Discounts?/i, 60),
    dashboardSales: num(salesTile?.[1]),
    dashboardOrders: num(ordersTile?.[1]),
    bannerOrders: num(banner?.[1]),
    bannerAmount: num(banner?.[2]),
    branchReportsNet: pesoAfter(branchReports, /Net sales/i),
  }
}

// ── The diner ───────────────────────────────────────────────────────────────

interface Line {
  dish: string
  quantity?: number
  /** Option buttons to tap in the dish sheet (e.g. "12 oz"). */
  options?: string[]
}

interface DinerOrder {
  lines: Line[]
  branch: 'Main Branch' | 'Branch B'
  type: 'Dine In' | 'Pick Up'
  guest: string
  phone?: string
  voucher?: string
}

async function addDish(page: Page, line: Line) {
  await page.getByRole('button', { name: `Add ${line.dish}`, exact: true }).first().click()
  const addToCart = page.getByRole('button', { name: 'Add To Cart' })
  await addToCart.waitFor({ timeout: 60_000 })
  for (const option of line.options ?? []) await page.getByRole('button', { name: new RegExp(`^${option}`) }).first().click()
  for (let i = 1; i < (line.quantity ?? 1); i += 1) await page.getByRole('button', { name: 'Increase quantity', exact: true }).last().click()
  await addToCart.click()
  await page.waitForTimeout(1500)
  const back = page.getByRole('button', { name: 'Go back' })
  if (await back.isVisible().catch(() => false)) await back.click().catch(() => {})
  await page.waitForTimeout(600)
}

/** Menu → dishes → cart → checkout → branch → order type → details → voucher → Cash → Complete. */
async function placeOrder(diner: Page, order: DinerOrder, label: string): Promise<{ id: string; total: number; problems: string[] }> {
  const seen = watch(diner)
  await diner.goto('/menu', { waitUntil: 'domcontentloaded' })
  await settle(diner, 2500)
  for (const line of order.lines) await addDish(diner, line)
  await diner.goto('/cart', { waitUntil: 'domcontentloaded' })
  await settle(diner, 2000)
  await shot(diner, `scenario-${label}-cart`, true)
  await diner.getByRole('button', { name: /Proceed to Checkout/i }).click()
  await diner.waitForURL('**/checkout', { timeout: 120_000 })
  await settle(diner, 3000)
  const branchButton = diner.getByRole('button', { name: new RegExp(`^${order.branch}`) })
  if (await branchButton.isVisible().catch(() => false)) {
    await branchButton.click()
    await settle(diner, 3000)
  } else if (!(await diner.getByText(order.branch).first().isVisible().catch(() => false))) {
    await diner.getByRole('button', { name: 'Change' }).click()
    await diner.getByRole('button', { name: new RegExp(`^${order.branch}`) }).click()
    await settle(diner, 3000)
  }
  await diner.getByRole('button', { name: order.type, exact: true }).click()
  await diner.getByPlaceholder('Enter your name').fill(order.guest)
  if (order.type === 'Dine In') await diner.getByPlaceholder('Enter table number').fill('T3')
  if (order.phone) await diner.getByPlaceholder('Enter your phone number').fill(order.phone.replace('+63', '0'))
  if (order.voucher) {
    const code = diner.locator('#voucher-code-input')
    if (!(await code.isVisible().catch(() => false))) await diner.getByText('Have a voucher?').click()
    await code.fill(order.voucher)
    await diner.getByRole('button', { name: 'Apply', exact: true }).click()
    await diner.waitForTimeout(3000)
  }
  const cash = diner.getByText('Cash', { exact: true }).first()
  if (await cash.isVisible().catch(() => false)) await cash.click()
  await shot(diner, `scenario-${label}-checkout`, true)
  const checkoutText = await diner.locator('body').innerText()
  const total = pesoAfter(checkoutText, /\bTotal\b/, 40) ?? 0
  await diner.getByRole('button', { name: /^(Complete Order|Proceed to Payment|Place order)/i }).last().click()
  await diner.waitForTimeout(4000)
  const confirm = diner.getByRole('button', { name: /^(Complete Order|Place order|Confirm order)/i }).last()
  if (await confirm.isVisible().catch(() => false) && diner.url().includes('/checkout')) await confirm.click().catch(() => {})
  await diner.waitForURL(/\/order\//, { timeout: 120_000 }).catch(() => {})
  await settle(diner, 3000)
  await shot(diner, `scenario-${label}-after-order`, true)

  // The order the diner just placed, found by its unique guest name.
  let id = ''
  for (let attempt = 0; attempt < 20 && !id; attempt += 1) {
    const { data } = await db.from('orders').select('id').eq('tenant_id', manifest.tenantId).eq('customer_name', order.guest).order('created_at', { ascending: false }).limit(1)
    id = (data?.[0]?.id as string | undefined) ?? ''
    if (!id) await diner.waitForTimeout(1000)
  }
  return { id, total, problems: seen.problems }
}

// ── The merchant ────────────────────────────────────────────────────────────

async function openOrder(owner: Page, guest: string) {
  await staffGoto(owner, '/admin/orders')
  await settle(owner, 3000)
  await owner.getByText(guest).first().click()
  await owner.getByRole('combobox', { name: 'Order status' }).waitFor({ timeout: 60_000 })
}

async function chooseInSelect(owner: Page, selectName: string, option: RegExp) {
  await owner.getByRole('combobox', { name: selectName }).click()
  await owner.getByRole('option', { name: option }).click()
  await owner.waitForTimeout(2500)
}

// ── Deltas, expectations, coherence ─────────────────────────────────────────

interface Check {
  surface: string
  measure: string
  before: string
  after: string
  expected: string
  pass: boolean
  /** Not a failure: something an owner would read as "these don't match". */
  note?: boolean
}

const money = (cents: number) => peso(cents)

function delta(label: string, surface: string, before: number, after: number, expectedChange: number, format: (n: number) => string = String): Check {
  const change = after - before
  return { surface, measure: label, before: format(before), after: format(after), expected: `${expectedChange >= 0 ? '+' : ''}${format(expectedChange)}`, pass: change === expectedChange }
}

/**
 * Coherence, two kinds:
 *  - each screen = ITS OWN definition computed from the rows (a mismatch = a bug, fails)
 *  - the same day read on different screens with different definitions (a `note`: never
 *    fails the run, but the report lists it, because to the owner it LOOKS disconnected)
 */
function coherence(truth: Truth, screens: Screens): Check[] {
  const checks: Check[] = []
  const net = truth.today.netCents
  const shownCents = (value: number | null) => (value === null ? null : Math.round(value * 100))
  const agree = (surface: string, shown: number | null, expectedCents: number, why: string): Check => ({
    surface,
    measure: why,
    before: '',
    after: shown === null ? 'not found on screen' : money(shownCents(shown)!),
    expected: money(expectedCents),
    pass: shown !== null && shownCents(shown) === expectedCents,
  })
  const count = (surface: string, shown: number | null, expected: number, why: string): Check => ({
    surface, measure: why, before: '', after: shown === null ? 'not found on screen' : String(shown), expected: String(expected), pass: shown === expected,
  })
  checks.push(agree('Reports (owner)', screens.reportsNet, net, 'Net sales today = report SQL as owner'))
  checks.push(agree('Reports (Branch B lead)', screens.branchReportsNet, truth.todayByBranch.b.netCents, 'Branch B lead sees exactly Branch B'))
  const sum = truth.todayByBranch.a.netCents + truth.todayByBranch.b.netCents
  checks.push({ surface: 'Report SQL', measure: 'Main + Branch B = whole store', before: '', after: money(sum), expected: money(net), pass: sum === net })
  const branchView = 'error' in truth.branchAccountToday ? null : truth.branchAccountToday.netCents
  checks.push({ surface: 'Report SQL (Branch B login)', measure: 'branch login = owner filtered to Branch B', before: '', after: branchView === null ? 'refused' : money(branchView), expected: money(truth.todayByBranch.b.netCents), pass: branchView === truth.todayByBranch.b.netCents })
  checks.push(agree('Dashboard tiles', screens.dashboardSales, truth.dashboard.completedCents, '"Sales" = completed sales only (handed over / paid at counter)'))
  checks.push(count('Dashboard tiles', screens.dashboardOrders, truth.dashboard.completedOrders, '"Orders" = completed orders only'))
  checks.push(count('Dashboard banner', screens.bannerOrders, truth.dashboard.liveOrders, '"N placed today" = every order not cancelled'))
  checks.push(agree('Dashboard banner', screens.bannerAmount, truth.dashboard.liveCents, '"placed today · ₱X" = their totals incl. delivery fees'))

  // Same day, three "sales" numbers: say so whenever they differ.
  const today = [
    `Reports Net sales ${money(net)}`,
    `Dashboard Sales ${money(truth.dashboard.completedCents)}`,
    `banner ${money(truth.dashboard.liveCents)}`,
  ]
  const distinct = new Set([net, truth.dashboard.completedCents, truth.dashboard.liveCents]).size
  if (distinct > 1) checks.push({ surface: 'Owner sees', measure: `${distinct} different "today" sales figures`, before: '', after: today.join(' · '), expected: 'one number, or labels that explain the gap', pass: true, note: true })
  return checks
}

interface Snapshot {
  truth: Truth
  screens: Screens
}

let ownerContext: BrowserContext
let branchContext: BrowserContext
let owner: Page
let branchPage: Page

async function snapshot(label: string): Promise<Snapshot> {
  const truth = await readTruth(manifest)
  const screens = await readScreens(owner, branchPage, label)
  return { truth, screens }
}

/** Poll until the database shows the effect (reports land ~2 s after a write). */
async function waitForTruth(predicate: (truth: Truth) => boolean, timeoutMs = 30_000): Promise<Truth> {
  const deadline = Date.now() + timeoutMs
  let truth = await readTruth(manifest)
  while (!predicate(truth) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    truth = await readTruth(manifest)
  }
  return truth
}

function finish(info: Parameters<Parameters<typeof test>[2]>[1], id: string, title: string, story: string, checks: Check[], extra: Record<string, unknown> = {}) {
  record('scenarios.jsonl', { id, title, story, checks, ...extra })
  const failed = checks.filter((check) => !check.pass)
  for (const check of failed) note(info, 'scenario-mismatch', `${id} ${check.surface}: ${check.measure} — got ${check.after}, expected ${check.expected}`)
  for (const check of checks.filter((entry) => entry.note)) note(info, 'looks-disconnected', `${id} ${check.surface}: ${check.measure} — ${check.after}`)
  console.log(`\n${id} ${title}\n${checks.map((check) => `  ${check.note ? '!' : check.pass ? '✓' : '✗'} ${check.surface.padEnd(28)} ${check.measure.padEnd(52)} ${check.before} → ${check.after} (expected ${check.expected})`).join('\n')}`)
  expect.soft(failed.map((check) => `${check.surface}: ${check.measure} (${check.after} ≠ ${check.expected})`)).toEqual([])
}

async function phoneDiner(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: manifest.baseUrl, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  return { context, page: await context.newPage() }
}

test.beforeAll(async ({ browser }, info) => {
  // Runs once: the diner is a phone context and the merchant a desktop one, inside each test.
  test.skip(info.project.name !== 'desktop', 'scenarios run in the desktop project only')
  ownerContext = await browser.newContext({ baseURL: manifest.baseUrl, viewport: { width: 1280, height: 800 } })
  await signIn(ownerContext, 'owner')
  owner = await ownerContext.newPage()
  loginOf.set(owner, 'owner')
  branchContext = await browser.newContext({ baseURL: manifest.baseUrl, viewport: { width: 1280, height: 800 } })
  await signIn(branchContext, 'branch')
  branchPage = await branchContext.newPage()
  loginOf.set(branchPage, 'branch')
})

test.beforeEach(async () => {
  await assertServerAnswers()
})

test.afterAll(async () => {
  await ownerContext?.close()
  await branchContext?.close()
})

const S1_GUEST = `QA Diner ${RUN} One`
const S3_GUEST = `QA Diner ${RUN} Voucher`

test('S0 baseline: every surface agrees before anything happens', async ({}, info) => {
  const now = await snapshot('s0')
  finish(info, 'S0', 'Baseline', 'Nothing done yet: the seeded 14 days of orders should read the same on every screen.', coherence(now.truth, now.screens), { truth: now.truth, screens: now.screens })
})

test('S1 a new guest orders online (dine-in, cash, not paid yet)', async ({ browser }, info) => {
  const before = await snapshot('s1-before')
  const { context, page } = await phoneDiner(browser)
  const placed = await placeOrder(page, { lines: [{ dish: 'Pork Sisig' }, { dish: 'Calamansi Juice' }], branch: 'Main Branch', type: 'Dine In', guest: S1_GUEST, phone: '+639000000901' }, 's1')
  await context.close()
  expect(placed.id, 'the order reached the database').toBeTruthy()
  const totalCents = Math.round(placed.total * 100)
  await waitForTruth((truth) => truth.today.orders === before.truth.today.orders + 1)
  const after = await snapshot('s1-after')
  const b = before.truth
  const a = after.truth
  finish(
    info,
    'S1',
    'A new guest orders online (dine-in, cash, not paid yet)',
    `Pork Sisig + Calamansi Juice at Main Branch, ₱${placed.total}. Expect: one more order, net sales up by the total, all of it UNPAID (nothing collected), the recipe's sisig and rice leave the Main shelf, one more customer.`,
    [
      delta('orders today', 'Report SQL', b.today.orders, a.today.orders, 1),
      delta('net sales today', 'Report SQL', b.today.netCents, a.today.netCents, totalCents, money),
      delta('unpaid today', 'Report SQL', b.today.unpaidCents, a.today.unpaidCents, totalCents, money),
      delta('collected today', 'Report SQL', b.today.collectedCents, a.today.collectedCents, 0, money),
      delta('Main Branch net', 'Report SQL', b.todayByBranch.a.netCents, a.todayByBranch.a.netCents, totalCents, money),
      delta('Branch B net', 'Report SQL', b.todayByBranch.b.netCents, a.todayByBranch.b.netCents, 0, money),
      delta('Sisig mix @ Main (g)', 'Stock', b.stock['Sisig mix'].a, a.stock['Sisig mix'].a, -150),
      delta('Rice @ Main (g)', 'Stock', b.stock.Rice.a, a.stock.Rice.a, -200),
      delta('customers', 'Customers', b.customers, a.customers, 1),
      { surface: 'Checkout', measure: 'no browser errors while ordering', before: '', after: placed.problems.length ? placed.problems.slice(0, 3).join(' | ') : 'none', expected: 'none', pass: placed.problems.length === 0 },
      ...coherence(a, after.screens),
    ],
    { orderId: placed.id, before: before.screens, after: after.screens },
  )
})

test('S2 the owner confirms it and marks it paid (web admin)', async ({}, info) => {
  const before = await snapshot('s2-before')
  await openOrder(owner, S1_GUEST)
  await chooseInSelect(owner, 'Order status', /Confirmed/i)
  await chooseInSelect(owner, 'Payment status', /^Paid/i)
  await shot(owner, 'scenario-s2-order-panel', true)
  const { data: order } = await db.from('orders').select('id, total, status, payment_status').eq('tenant_id', manifest.tenantId).eq('customer_name', S1_GUEST).single()
  const totalCents = Math.round(Number(order?.total ?? 0) * 100)
  await waitForTruth((truth) => truth.today.collectedCents !== before.truth.today.collectedCents, 15_000)
  const after = await snapshot('s2-after')
  const b = before.truth
  const a = after.truth
  finish(
    info,
    'S2',
    'The owner confirms the order and marks it paid',
    'Same order, now Confirmed + Paid in the order panel. Expect: net sales unchanged (it was already a sale), the money moves from Unpaid to Collected.',
    [
      { surface: 'Database', measure: 'order row status / payment', before: '', after: `${order?.status} / ${order?.payment_status}`, expected: 'confirmed / paid', pass: order?.status === 'confirmed' && order?.payment_status === 'paid' },
      delta('net sales today', 'Report SQL', b.today.netCents, a.today.netCents, 0, money),
      delta('collected today', 'Report SQL', b.today.collectedCents, a.today.collectedCents, totalCents, money),
      delta('unpaid today', 'Report SQL', b.today.unpaidCents, a.today.unpaidCents, -totalCents, money),
      ...coherence(a, after.screens),
    ],
  )
})

test('S3 a guest uses the 10% voucher', async ({ browser }, info) => {
  const before = await snapshot('s3-before')
  const { context, page } = await phoneDiner(browser)
  const placed = await placeOrder(page, { lines: [{ dish: 'Mango Shake', quantity: 2 }], branch: 'Main Branch', type: 'Pick Up', guest: S3_GUEST, phone: '+639000000902', voucher: 'QA10OFF' }, 's3')
  await context.close()
  expect(placed.id).toBeTruthy()
  await waitForTruth((truth) => truth.today.orders === before.truth.today.orders + 1)
  const after = await snapshot('s3-after')
  const b = before.truth
  const a = after.truth
  const { data: order } = await db.from('orders').select('total, discount_total').eq('id', placed.id).single()
  finish(
    info,
    'S3',
    'A guest uses voucher QA10OFF (10% off, max ₱100)',
    'Mango Shake ×2 = ₱220, 10% off = ₱22. Expect: the order total is ₱198, Discounts up ₱22, net sales up ₱198 (net is AFTER discounts).',
    [
      { surface: 'Database', measure: 'order total / discount', before: '', after: `₱${order?.total} / ₱${order?.discount_total}`, expected: '₱198 / ₱22', pass: Number(order?.total) === 198 && Number(order?.discount_total) === 22 },
      { surface: 'Checkout', measure: 'total the diner saw', before: '', after: `₱${placed.total}`, expected: '₱198', pass: placed.total === 198 },
      delta('discounts today', 'Report SQL', b.today.discountCents, a.today.discountCents, 2200, money),
      delta('net sales today', 'Report SQL', b.today.netCents, a.today.netCents, 19800, money),
      ...coherence(a, after.screens),
    ],
    { orderId: placed.id },
  )
})

test('S4 the voucher order is cancelled', async ({}, info) => {
  const before = await snapshot('s4-before')
  await openOrder(owner, S3_GUEST)
  await chooseInSelect(owner, 'Order status', /Cancelled/i)
  const dialog = owner.getByRole('alertdialog')
  await dialog.getByRole('textbox').fill('QA scenario: guest left').catch(() => {})
  await dialog.getByRole('button', { name: 'Cancel order' }).click()
  await owner.waitForTimeout(3000)
  await shot(owner, 'scenario-s4-cancelled', true)
  await waitForTruth((truth) => truth.today.voidOrders === before.truth.today.voidOrders + 1)
  const after = await snapshot('s4-after')
  const b = before.truth
  const a = after.truth
  finish(
    info,
    'S4',
    'The voucher order is cancelled',
    'Cancel the ₱198 voucher order. Expect: one order fewer, net sales down ₱198, its ₱22 discount leaves the discounts, it shows as one void.',
    [
      delta('orders today', 'Report SQL', b.today.orders, a.today.orders, -1),
      delta('net sales today', 'Report SQL', b.today.netCents, a.today.netCents, -19800, money),
      delta('discounts today', 'Report SQL', b.today.discountCents, a.today.discountCents, -2200, money),
      delta('voided orders today', 'Report SQL', b.today.voidOrders, a.today.voidOrders, 1),
      ...coherence(a, after.screens),
    ],
  )
})

test('S5 an order at Branch B (branch price, branch shelf, branch login)', async ({ browser }, info) => {
  const before = await snapshot('s5-before')
  const { context, page } = await phoneDiner(browser)
  const placed = await placeOrder(page, { lines: [{ dish: 'Iced Coffee', options: ['12 oz'] }], branch: 'Branch B', type: 'Pick Up', guest: `QA Diner ${RUN} Branch B`, phone: '+639000000903' }, 's5')
  await context.close()
  expect(placed.id).toBeTruthy()
  await waitForTruth((truth) => truth.today.orders === before.truth.today.orders + 1)
  const after = await snapshot('s5-after')
  const b = before.truth
  const a = after.truth
  finish(
    info,
    'S5',
    'An order at Branch B',
    'Iced Coffee 12 oz at Branch B, where it costs ₱130 (₱120 at Main). Expect: Branch B net up ₱130, Main unchanged, the Branch B login sees it, 18 g of coffee leaves the Branch B shelf only.',
    [
      { surface: 'Checkout', measure: 'Branch B price', before: '', after: `₱${placed.total}`, expected: '₱130', pass: placed.total === 130 },
      delta('Branch B net', 'Report SQL', b.todayByBranch.b.netCents, a.todayByBranch.b.netCents, 13000, money),
      delta('Main Branch net', 'Report SQL', b.todayByBranch.a.netCents, a.todayByBranch.a.netCents, 0, money),
      delta('Coffee beans @ Branch B (g)', 'Stock', b.stock['Coffee beans'].b, a.stock['Coffee beans'].b, -18),
      delta('Coffee beans @ Main (g)', 'Stock', b.stock['Coffee beans'].a, a.stock['Coffee beans'].a, 0),
      ...coherence(a, after.screens),
    ],
    { orderId: placed.id },
  )
})

test('S6 the last Leche Flan sells (auto 86)', async ({ browser }, info) => {
  const before = await readTruth(manifest)
  const { context, page } = await phoneDiner(browser)
  const placed = await placeOrder(page, { lines: [{ dish: 'Leche Flan', quantity: before.stock['Leche flan (tub)'].a || 3 }], branch: 'Main Branch', type: 'Pick Up', guest: `QA Diner ${RUN} Flan`, phone: '+639000000904' }, 's6')
  expect(placed.id).toBeTruthy()
  const after = await waitForTruth((truth) => truth.stock['Leche flan (tub)'].a === 0, 30_000)
  await page.goto('/menu', { waitUntil: 'domcontentloaded' })
  await settle(page, 3000)
  await shot(page, 'scenario-s6-menu-after-sellout', true)
  const menuText = await page.locator('body').innerText()
  const stillOrderable = await page.getByRole('button', { name: 'Add Leche Flan', exact: true }).isEnabled().catch(() => false)
  await context.close()
  finish(
    info,
    'S6',
    'The last Leche Flan sells',
    'Only 3 tubs at Main. Selling all of them should empty the shelf and take the dish off sale (auto 86) so the next diner cannot order it.',
    [
      delta('Leche flan @ Main (pc)', 'Stock', before.stock['Leche flan (tub)'].a, after.stock['Leche flan (tub)'].a, -before.stock['Leche flan (tub)'].a),
      { surface: 'Database', measure: 'Leche Flan is_available', before: String(before.availability['Leche Flan']), after: String(after.availability['Leche Flan']), expected: 'false', pass: after.availability['Leche Flan'] === false },
      { surface: 'Storefront', measure: 'Leche Flan can no longer be added', before: '', after: stillOrderable ? 'still orderable' : /sold out|unavailable/i.test(menuText) ? 'shown sold out' : 'gone from menu', expected: 'not orderable', pass: !stillOrderable },
    ],
    { orderId: placed.id },
  )
})

test('S7 a regular orders and gets a stamp', async ({ browser }, info) => {
  const regularPhone = '+639000000101'
  const before = await readTruth(manifest)
  const { data: balanceBefore } = await db.from('loyalty_balances').select('balance').eq('tenant_id', manifest.tenantId).eq('customer_key', `phone:${regularPhone}`).maybeSingle()
  const guest = `QA Diner ${RUN} Regular`
  const { context, page } = await phoneDiner(browser)
  const placed = await placeOrder(page, { lines: [{ dish: 'Pork Sisig' }], branch: 'Main Branch', type: 'Dine In', guest, phone: regularPhone }, 's7')
  await context.close()
  expect(placed.id).toBeTruthy()
  await openOrder(owner, guest)
  await chooseInSelect(owner, 'Order status', /Delivered|Completed|Served/i)
  await chooseInSelect(owner, 'Payment status', /^Paid/i)
  let balanceAfter = balanceBefore
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const { data } = await db.from('loyalty_balances').select('balance').eq('tenant_id', manifest.tenantId).eq('customer_key', `phone:${regularPhone}`).maybeSingle()
    balanceAfter = data
    if (Number(data?.balance ?? 0) > Number(balanceBefore?.balance ?? 0)) break
    await owner.waitForTimeout(2000)
  }
  const after = await readTruth(manifest)
  finish(
    info,
    'S7',
    'A regular orders and gets a stamp',
    'Juan (a seeded regular) orders Pork Sisig (₱199, above the ₱120 minimum); the owner marks it delivered and paid. Expect: Juan has one more stamp, no new customer is created (same phone).',
    [
      delta("Juan's stamps", 'Loyalty', Number(balanceBefore?.balance ?? 0), Number(balanceAfter?.balance ?? 0), 1),
      delta('customers', 'Customers', before.customers, after.customers, 0),
    ],
    { orderId: placed.id },
  )
})
