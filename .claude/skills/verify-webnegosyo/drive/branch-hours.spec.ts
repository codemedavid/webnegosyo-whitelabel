/**
 * Per-branch opening hours on sample-demo (plan docs/plans/2026-11-27-branch-operating-hours.md).
 *
 * Needs a TEMPORARY setup the caller applies and restores (never left on): multi-branch on,
 * "close outside hours" on, the store closed every day, branch Lucena on its own open week,
 * and branch "QA Branch Hours Test" on "Same as store hours". Desktop project only.
 */
import { expect, test } from '@playwright/test'

import { adminSessionCookies } from '../../../../tests/e2e/admin-session'

import { chooseCashAndSubmit, fillDineIn, note, qaOrderIds, replayAction, report, saveJson, serviceDb, settle, shot, TENANT_ID, watch, ADMIN_EMAIL, SLUG, liftHold, restoreHold } from './lib'

const OPEN_BRANCH = 'Smart Menu Lucena'
const SAME_AS_STORE_BRANCH = 'QA Branch Hours Test'

test.describe.configure({ mode: 'serial' })

async function pickBranch(page: import('@playwright/test').Page, name: string) {
  await page.getByRole('button', { name: new RegExp(name) }).first().click()
  await settle(page, 3000)
}

test('branch hours: picker labels, closed branch refused, open branch takes the order', async ({ page }, info) => {
  const seen = watch(page)

  // The menu must stay orderable: the store is closed but one branch is open.
  await page.goto('/menu', { waitUntil: 'domcontentloaded' })
  await settle(page, 4000)
  await shot(page, info, 'bh1-menu')
  await expect(page.getByText(/Ordering is currently closed/i)).toHaveCount(0)
  await page.getByRole('button', { name: 'Add QA Fries' }).click()
  await page.getByRole('button', { name: 'Add To Cart', exact: true }).last().click()
  await page.waitForTimeout(1500)
  await page.goto('/cart', { waitUntil: 'domcontentloaded' })
  await settle(page, 3000)
  await shot(page, info, 'bh1-cart')
  await page.getByRole('button', { name: 'Proceed to Checkout' }).click()
  await page.waitForURL('**/checkout', { timeout: 120_000 })
  await settle(page, 6000)

  // Branch question at checkout (timing "after").
  await expect(page.getByText('Select Your Outlet')).toBeVisible({ timeout: 60_000 })
  await shot(page, info, 'bh2-picker')
  const pickerText = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  note(info, 'picker-text', pickerText.slice(0, 600))
  const sameCard = page.getByRole('button', { name: new RegExp(SAME_AS_STORE_BRANCH) }).first()
  const openCard = page.getByRole('button', { name: new RegExp(OPEN_BRANCH) }).first()
  await expect(sameCard).toHaveAttribute('aria-label', /Closed/)
  await expect(openCard).toHaveAttribute('aria-label', /Open/)
  note(info, 'picker-cards', `${await sameCard.getAttribute('aria-label')} | ${await openCard.getAttribute('aria-label')}`)

  // Closed branch: banner + no order row.
  await pickBranch(page, SAME_AS_STORE_BRANCH)
  await expect(page.getByText(/Ordering is currently closed/i).first()).toBeVisible({ timeout: 30_000 })
  await fillDineIn(page, `QA-SEED branch-hours closed ${info.project.name}`, false)
  await shot(page, info, 'bh3-closed-branch', true)
  const before = new Set(await qaOrderIds())
  await chooseCashAndSubmit(page).catch(() => undefined)
  await page.waitForTimeout(5000)
  await shot(page, info, 'bh4-closed-branch-after-submit', true)
  const afterClosed = (await qaOrderIds()).filter((id) => !before.has(id))
  note(info, 'closed-branch-new-rows', String(afterClosed.length))
  expect(afterClosed, 'no order row for the closed branch').toHaveLength(0)

  // The payment sheet opens first; the closed check runs on its final submit. Close it.
  const goBack = page.getByRole('button', { name: 'Go back' })
  if (await goBack.isVisible().catch(() => false)) await goBack.click()
  await page.waitForTimeout(1000)

  // Switch to the open branch: no banner, the order goes through.
  await page.getByRole('button', { name: 'Change' }).first().click()
  await settle(page, 2000)
  await pickBranch(page, OPEN_BRANCH)
  await expect(page.getByText(/Ordering is currently closed/i)).toHaveCount(0)
  await fillDineIn(page, `QA-SEED branch-hours open ${info.project.name}`, false)
  await shot(page, info, 'bh5-open-branch', true)
  const replies: Array<{ status: number; text: string }> = []
  page.on('response', async (r) => {
    if (r.request().method() !== 'POST' || !(r.request().postData() ?? '').includes('QA-SEED branch-hours open')) return
    replies.push({ status: r.status(), text: (await r.text().catch(() => '')).slice(0, 3000) })
  })
  // Payment method is still picked from the first attempt.
  await page.getByRole('button', { name: /^Proceed to Payment/ }).click()
  await page.waitForTimeout(3000)
  await page.getByRole('button', { name: /^(Complete Order|Order Now|Place order|Confirm order|Submit order)/i }).last().click()
  await page.waitForURL(/\/order\/[0-9a-f-]{36}/, { timeout: 120_000 }).catch(() => undefined)
  const created = (await qaOrderIds()).filter((id) => !before.has(id))
  saveJson('branch-hours-open-replies.json', replies)
  expect(created, 'exactly one new order for the open branch').toHaveLength(1)
  const { data: row } = await serviceDb().from('orders').select('id, outlet_id, customer_name, status').eq('id', created[0]).eq('tenant_id', TENANT_ID).single()
  note(info, 'open-branch-order', JSON.stringify(row))
  await shot(page, info, 'bh6-after-order')

  // Server: the same createOrderAction call, pointed at the closed branch, is refused.
  const capture = seen.actions.find((a) => Array.isArray(a.args) && a.args[0] === TENANT_ID && a.args.length >= 18)
  expect(capture, 'createOrderAction captured').toBeTruthy()
  const { data: qaBranch } = await serviceDb().from('outlets').select('id').eq('tenant_id', TENANT_ID).eq('slug', 'qa-branch-hours-test').single()
  const args = [...(capture!.args as unknown[])]
  expect(args[14], 'outletId sits at position 15').toBe(row?.outlet_id)
  args[14] = qaBranch!.id
  args[2] = { ...(args[2] as Record<string, unknown>), name: `QA-SEED branch-hours forged ${info.project.name}` }
  const beforeForged = new Set(await qaOrderIds())
  const reply = await replayAction(page, capture!, args)
  saveJson('branch-hours-forged-reply.json', { status: reply.status, text: reply.text.slice(0, 2000) })
  note(info, 'forged-closed-branch-reply', reply.text.slice(0, 400))
  expect(reply.text).toMatch(/Ordering is currently closed/i)
  const forgedRows = (await qaOrderIds()).filter((id) => !beforeForged.has(id))
  expect(forgedRows, 'no row from the forged closed-branch call').toHaveLength(0)

  await report(page, info, seen, 'branch-hours')
})

test('branch hours: admin branch form saves its own week, then back to "Same as store"', async ({ page, context }, info) => {
  console.log(await liftHold())
  try {
    await context.addCookies(await adminSessionCookies(ADMIN_EMAIL, `${SLUG}.localhost`))
    const { data: qaBranch } = await serviceDb().from('outlets').select('id').eq('tenant_id', TENANT_ID).eq('slug', 'qa-branch-hours-test').single()
    await page.goto(`/admin/outlets/${qaBranch!.id}`, { waitUntil: 'domcontentloaded' })
    await settle(page, 5000)
    await page.getByRole('tab', { name: /settings/i }).click()
    await settle(page, 1500)
    const toggle = page.getByRole('switch', { name: /different hours for this branch/i })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    // Prefilled from the store's week (every day closed in this setup).
    const mondayOpen = page.getByRole('switch', { name: 'Branch Monday open' })
    await expect(mondayOpen).toHaveAttribute('aria-checked', 'false')
    await mondayOpen.click()
    const mondayClose = page.getByLabel('Branch Monday closing time')
    await expect(mondayClose).toHaveValue('17:00')
    await mondayClose.fill('22:30')
    await shot(page, info, 'bh7-admin-own-hours', true)
    await page.getByRole('button', { name: 'Save branch' }).click()
    await page.waitForTimeout(4000)
    const { data: saved } = await serviceDb().from('outlets').select('operating_hours').eq('id', qaBranch!.id).single()
    saveJson('branch-hours-admin-saved.json', saved)
    note(info, 'admin-saved-hours', JSON.stringify(saved?.operating_hours?.['1']))
    expect(saved?.operating_hours?.['1']).toEqual({ closed: false, open: '09:00', close: '22:30' })
    expect(saved?.operating_hours?.['2']).toEqual({ closed: true, open: '09:00', close: '17:00' })

    // Back to "Same as store hours" → NULL.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await settle(page, 5000)
    await page.getByRole('tab', { name: /settings/i }).click()
    await settle(page, 1500)
    await expect(page.getByRole('switch', { name: /different hours for this branch/i })).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('switch', { name: /different hours for this branch/i }).click()
    await page.getByRole('button', { name: 'Save branch' }).click()
    await page.waitForTimeout(4000)
    const { data: cleared } = await serviceDb().from('outlets').select('operating_hours').eq('id', qaBranch!.id).single()
    note(info, 'admin-cleared-hours', JSON.stringify(cleared))
    expect(cleared?.operating_hours).toBeNull()
    await shot(page, info, 'bh8-admin-same-as-store')
  } finally {
    console.log(await restoreHold())
  }
})
