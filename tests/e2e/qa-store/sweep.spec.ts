/**
 * Screen sweep: every page of the app (generated from src/app/[tenant]), as
 * every role, on phone and desktop — then, for the owner and the guest, every
 * safe button on it.
 *
 * Per page:   loads · not the error boundary / 404 / blank · no console or page
 *             errors · no 5xx · no sideways scroll on phone · the role got what
 *             the permission registry says (page, or "denied" redirect)
 * Per button: click from a settled page → no crash, no new errors, no broken
 *             screen; a click that changes nothing visible is listed (warning).
 *
 * Knobs: QA_ROLES (default owner,cashier,kitchen,branch), QA_ONLY=reports,menu
 * (path substrings), QA_CLICKS=0, QA_MAX_CLICKS (per page, default 25).
 */
import { expect, test, type Page } from '@playwright/test'

import { buildRouteInventory, expectedAccess, listTenantPages, type RouteEntry } from './routes'
import { brokenReason, manifest, note, overflowPx, record, settle, shot, signIn, watch, type AccountKey } from './qa'

const ROLES = (process.env.QA_ROLES ?? 'owner,cashier,kitchen,branch').split(',').map((role) => role.trim()).filter(Boolean) as AccountKey[]
const ONLY = (process.env.QA_ONLY ?? '').split(',').map((part) => part.trim()).filter(Boolean)
const CLICKS = process.env.QA_CLICKS !== '0'
const MAX_CLICKS = Number(process.env.QA_MAX_CLICKS ?? 25)

const inventory = buildRouteInventory(listTenantPages(), manifest).filter((entry) => !ONLY.length || ONLY.some((part) => (entry.path ?? entry.pattern).includes(part)))

/** Never clicked by the sweep (listed in the report as skipped, never silent). */
const UNSAFE = /sign ?out|log ?out|delete|remove|archive|revoke|deactivate|disconnect|reset|clear all|erase|wipe|cancel order|refund|void|end (the )?program|unpublish|turn off|send( |$)|text (them|all)|blast|sms|messenger|whatsapp|pay now|subscribe|upgrade|renew|print|download|export|share|copy link|open in|directions|call |facebook|instagram|tiktok|google|apple|connect|log in with|delete account|transfer ownership|close day|close shift|end shift/i

interface ClickResult {
  label: string
  outcome: 'ok' | 'no-visible-change' | 'navigated' | 'error' | 'skipped'
  detail?: string
}

/** Tag clickable things in the main area, in DOM order; return their labels. */
async function tagClickables(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('main') ?? document.body
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('button, a[href], [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="checkbox"], summary, input[type="checkbox"]'))
    const labels: string[] = []
    let index = 0
    for (const node of nodes) {
      const rect = node.getBoundingClientRect()
      const style = window.getComputedStyle(node)
      if (rect.width < 4 || rect.height < 4 || style.visibility === 'hidden' || style.display === 'none' || (node as HTMLButtonElement).disabled) continue
      if (node.closest('[data-nextjs-toast], nextjs-portal, [aria-label*="devtools" i]')) continue
      const label = (node.getAttribute('aria-label') || node.innerText || node.getAttribute('title') || node.getAttribute('href') || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 60)
      node.setAttribute('data-qa-click', String(index))
      const href = node.getAttribute('href')
      labels.push(`${label}${href ? ` → ${href}` : ''}`)
      index += 1
    }
    return labels
  })
}

async function pageSignature(page: Page): Promise<string> {
  return page.evaluate(() => {
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-state="open"]').length
    const text = document.body.innerText
    const pressed = Array.from(document.querySelectorAll('[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"], [aria-expanded="true"], [data-state="active"], [data-state="checked"]')).length
    return `${location.pathname}${location.search}|${dialogs}|${pressed}|${text.length}|${text.slice(0, 200)}`
  })
}

function isExternal(label: string): boolean {
  const href = label.split(' → ')[1]
  if (!href) return false
  return /^(https?:)?\/\//.test(href) ? !href.includes(`${manifest.slug}.localhost`) : /^(tel|mailto|sms|geo|intent):/.test(href)
}

async function clickPass(page: Page, path: string, label: string): Promise<ClickResult[]> {
  const results: ClickResult[] = []
  const done = new Set<string>()
  const seen = watch(page)
  for (let round = 0; round < MAX_CLICKS; round += 1) {
    const labels = await tagClickables(page)
    const next = labels.findIndex((text, index) => !done.has(`${text}#${labels.slice(0, index).filter((other) => other === text).length}`))
    if (next === -1) break
    const text = labels[next]
    const key = `${text}#${labels.slice(0, next).filter((other) => other === text).length}`
    done.add(key)
    if (UNSAFE.test(text) || isExternal(text)) {
      results.push({ label: text, outcome: 'skipped', detail: isExternal(text) ? 'external link' : 'could change data or reach a person' })
      continue
    }
    const before = await pageSignature(page)
    const mark = seen.mark()
    const target = page.locator(`[data-qa-click="${next}"]`)
    const clicked = await target.click({ timeout: 8_000, trial: false }).then(() => true, (error: Error) => error.message.split('\n')[0])
    if (clicked !== true) {
      results.push({ label: text, outcome: 'error', detail: `could not click: ${clicked}` })
      continue
    }
    await page.waitForTimeout(1200)
    await page.waitForLoadState('domcontentloaded').catch(() => {})
    const broken = await brokenReason(page)
    const problems = seen.since(mark)
    const after = await pageSignature(page).catch(() => 'gone')
    const moved = !page.url().includes(path.split('?')[0])
    if (broken || problems.length) results.push({ label: text, outcome: 'error', detail: broken ?? problems.slice(0, 2).join(' | ') })
    else if (moved) results.push({ label: text, outcome: 'navigated', detail: new URL(page.url()).pathname })
    else results.push({ label: text, outcome: after === before ? 'no-visible-change' : 'ok' })
    if (broken || problems.length) await shot(page, `click-${label}-${results.length}-error`)

    // Back to a clean page for the next button.
    if (moved || broken) {
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      await settle(page, 1500)
    } else {
      await page.keyboard.press('Escape').catch(() => {})
      await page.waitForTimeout(300)
      if ((await pageSignature(page).catch(() => '')) !== before && after !== before) {
        await page.goto(path, { waitUntil: 'domcontentloaded' })
        await settle(page, 1500)
      }
    }
  }
  return results
}

function classify(finalUrl: string, path: string, entry: RouteEntry): string {
  const url = new URL(finalUrl)
  if (url.searchParams.get('denied')) return `denied:${url.searchParams.get('denied')}`
  if (/\/login$/.test(url.pathname)) return 'login'
  if (/\/subscription$/.test(url.pathname) && !path.startsWith('/subscription')) return 'subscription-hold'
  const wanted = path.split('?')[0]
  if (url.pathname === wanted || url.pathname.endsWith(wanted)) return 'ok'
  if (entry.redirectsTo?.test(url.pathname)) return 'ok'
  return `redirected:${url.pathname}`
}

const visitors: Array<{ role: AccountKey | 'guest'; entries: RouteEntry[] }> = [
  { role: 'guest', entries: inventory.filter((entry) => entry.surface === 'storefront') },
  ...ROLES.map((role) => ({ role, entries: inventory.filter((entry) => entry.surface === 'admin') })),
]

for (const { role, entries } of visitors) {
  test.describe(`${role}`, () => {
    test.use({ baseURL: manifest.baseUrl })
    test.beforeEach(async ({ context }) => {
      if (role !== 'guest') await signIn(context, role)
    })

    for (const entry of entries) {
      const title = `${role} ${entry.path ?? entry.pattern}`
      if (!entry.path) {
        test(title, async ({}, info) => {
          record('pages.jsonl', { role, project: info.project.name, path: entry.pattern, outcome: 'skipped', detail: entry.skip })
          test.skip(true, entry.skip)
        })
        continue
      }
      const path = entry.path
      test(title, async ({ page }, info) => {
        // Branch + staff checks only on desktop: the phone pass is for layout, done by owner + guest.
        if (info.project.name === 'phone' && role !== 'owner' && role !== 'guest') test.skip(true, 'role checks run on desktop')
        const account = role === 'guest' ? null : manifest.accounts.find((entry) => entry.key === role)!
        const expected = account ? expectedAccess(path, entry.surface, { key: role, permissions: account.permissions, outletId: account.outletId, isOwner: role === 'owner' }) : { kind: 'ok' as const }
        const seen = watch(page)
        const started = Date.now()
        const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
        await settle(page)
        const outcome = classify(page.url(), path, entry)
        const broken = outcome === 'ok' ? await brokenReason(page) : null
        const overflow = info.project.name === 'phone' && outcome === 'ok' ? await overflowPx(page) : 0
        const file = await shot(page, `${info.project.name}-${role}-${path}`, true)

        const problems: string[] = []
        if (response && response.status() >= 500) problems.push(`HTTP ${response.status()}`)
        if (broken) problems.push(broken)
        problems.push(...seen.problems)
        const wanted = expected.kind === 'ok' ? 'ok' : `denied:${expected.reason}`
        const accessOk = outcome === wanted || (expected.kind === 'denied' && outcome.startsWith('denied'))
        if (!accessOk) problems.push(`access: got ${outcome}, expected ${wanted}`)
        if (overflow > 1) problems.push(`phone: page is ${overflow}px wider than the screen`)

        let clicks: ClickResult[] = []
        if (CLICKS && outcome === 'ok' && !broken && (role === 'owner' || role === 'guest')) {
          clicks = await clickPass(page, path, `${info.project.name}-${role}-${path}`)
        }
        const clickErrors = clicks.filter((click) => click.outcome === 'error')
        record('pages.jsonl', {
          role,
          project: info.project.name,
          path,
          pattern: entry.pattern,
          outcome,
          expected: wanted,
          ms: Date.now() - started,
          problems,
          shot: file,
          clicks,
        })
        for (const problem of problems) note(info, 'page-problem', `${path}: ${problem}`)
        for (const click of clickErrors) note(info, 'click-problem', `${path} → "${click.label}": ${click.detail}`)
        expect.soft(problems, `${title}`).toEqual([])
        expect.soft(clickErrors.map((click) => `${click.label}: ${click.detail}`), `${title} clicks`).toEqual([])
      })
    }
  })
}
