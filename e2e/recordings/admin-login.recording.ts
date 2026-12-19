/**
 * Recordings of the admin login changes (PR 178), on whitelabel-staging with
 * the fake stores and accounts from scripts/seed/admin-login-qa.ts.
 *
 * Needs, in the environment (never in a file):
 *   NEXT_PUBLIC_SUPABASE_URL      staging only; anything else is refused
 *   QA_LOGIN_PASSWORD             the password the seed gave every QA account
 *
 * Each test is one video. Not covered: the desktop POS branch fix, because the
 * desktop reads orders from the live order service, which has no staging copy.
 */
import { expect, test, type Page } from '@playwright/test'

import { seedTargetProblem } from '../../scripts/seed/admin-login-qa'
import { SEED_ACCOUNTS, SEED_STORES } from '../../tests/seeders/admin-login'

const cafe = SEED_STORES.cafe.slug
const bistro = SEED_STORES.bistro.slug
const owner = SEED_ACCOUNTS.cafeOwner.email
const password = process.env.QA_LOGIN_PASSWORD ?? ''

test.beforeAll(() => {
  const problem = seedTargetProblem(process.env.NEXT_PUBLIC_SUPABASE_URL)
  if (problem) throw new Error(problem)
  if (password.length < 8) throw new Error('QA_LOGIN_PASSWORD is not set')
})

/** A short stop so the viewer can read the screen. */
const linger = (page: Page, ms = 2000) => page.waitForTimeout(ms)

async function signIn(page: Page, slug: string, email: string, pass: string) {
  await page.goto(`/${slug}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(pass)
  await page.getByRole('button', { name: 'Sign In' }).click()
}

test('1. Branded login page for each store', async ({ page }) => {
  await page.goto(`/${cafe}/login`)
  await expect(page.getByRole('heading', { name: `Sign in to ${SEED_STORES.cafe.name}` })).toBeVisible()
  // Forgot password is held back from this release (branch feat/admin-forgot-password).
  await expect(page.getByRole('link', { name: /forgot password/i })).toHaveCount(0)
  await linger(page, 3000)
  await page.goto(`/${bistro}/login`)
  await expect(page.getByRole('heading', { name: `Sign in to ${SEED_STORES.bistro.name}` })).toBeVisible()
  await linger(page, 3000)
})

test('2. Another store\'s account sees why it was refused', async ({ page }) => {
  await signIn(page, cafe, owner, password)
  await page.waitForURL(new RegExp(`/${cafe}/admin`))
  await linger(page)
  // Signed in to QA Login Cafe, try to open QA Login Bistro's admin.
  await page.goto(`/${bistro}/admin`)
  await page.waitForURL(new RegExp(`/${bistro}/login`))
  await expect(page.getByText("can't open this store")).toBeVisible()
  await linger(page, 4000)
  // And the cafe's own login page now goes straight to its admin.
  await page.goto(`/${cafe}/login`)
  await page.waitForURL(new RegExp(`/${cafe}/admin`))
  await linger(page)
})
