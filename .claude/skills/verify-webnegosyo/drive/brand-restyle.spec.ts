/**
 * Branding Studio "Restyle from my logo" on sample-demo: the tap fills the Studio DRAFT from the
 * store's real logo (sharp + the vision model), the preview changes, and nothing is written to the
 * store until Publish (this spec never publishes; it discards).
 */
import { expect, test } from '@playwright/test'

import { adminSessionCookies } from '../../../../tests/e2e/admin-session'
import { ADMIN_EMAIL, liftHold, note, restoreHold, saveJson, serviceDb, settle, shot, SLUG, TENANT_ID, watch } from './lib'

const BRAND_COLUMNS = 'primary_color, button_primary_color, background_color, cards_color, font_pair, checkout_template, tracking_style, updated_at'

test.describe.configure({ mode: 'serial' })
test.beforeAll(async () => { console.log(await liftHold()) })
test.afterAll(async () => { console.log(await restoreHold()) })
test.beforeEach(async ({ context }) => {
  await context.addCookies(await adminSessionCookies(ADMIN_EMAIL, `${SLUG}.localhost`))
})

test('restyle from my logo fills the draft only', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Studio is a desktop editor')
  const seen = watch(page)
  const before = await serviceDb().from('tenants').select(BRAND_COLUMNS).eq('id', TENANT_ID).single()
  saveJson('restyle-tenant-before.json', before.data)

  await page.goto('/admin/branding', { waitUntil: 'domcontentloaded' })
  await page.getByText('Global Brand', { exact: true }).click({ timeout: 240_000 })
  const restyle = page.getByRole('button', { name: 'Restyle my store' })
  await expect(restyle).toBeVisible({ timeout: 240_000 })
  await settle(page, 4000)
  await shot(page, info, 'restyle-1-before')

  await restyle.click()
  await expect(page.getByText('Your logo’s look is in the preview')).toBeVisible({ timeout: 90_000 })
  await settle(page, 5000)
  await shot(page, info, 'restyle-2-after')
  const changes = await page.getByRole('button', { name: /\d+ changes?/ }).first().innerText().catch(() => '')
  note(info, 'restyle-changes', changes)
  expect(changes).toMatch(/\d+ change/)
  // The restyled draft must not leave anything hard to read (Global Brand's checker).
  await expect(page.getByText(/things? (is|are) hard to read/)).toHaveCount(0)

  const after = await serviceDb().from('tenants').select(BRAND_COLUMNS).eq('id', TENANT_ID).single()
  saveJson('restyle-tenant-after.json', after.data)
  // Not published: the store row is byte-for-byte what it was.
  expect(after.data).toEqual(before.data)

  await page.getByRole('button', { name: /\d+ changes?/ }).first().click()
  await page.getByRole('button', { name: 'Discard all changes' }).click()
  await settle(page, 2000)
  await shot(page, info, 'restyle-3-discarded')
  saveJson('restyle-browser.json', seen)
})
