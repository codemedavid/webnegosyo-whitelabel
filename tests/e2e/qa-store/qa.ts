/**
 * Shared pieces of the QA-store Playwright passes (sweep + scenarios).
 * The store comes from the newest manifest on this machine, or QA_STORE=<slug>.
 */
import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'

import type { BrowserContext, Page, TestInfo } from '@playwright/test'

import { adminSessionCookies } from '../admin-session'
import { currentManifest, type QaManifest } from '../../../scripts/qa-store/lib'

export const manifest: QaManifest = currentManifest()
export const PORT = process.env.QA_PORT ?? '3100'
export const EVIDENCE = process.env.EVIDENCE ?? join(process.cwd(), 'test-results', 'verify', `qa-${Date.now()}`)
export const QA_DIR = join(EVIDENCE, 'qa')
export const SHOTS = join(QA_DIR, 'shots')
mkdirSync(SHOTS, { recursive: true })

export type AccountKey = QaManifest['accounts'][number]['key']

export function account(key: AccountKey) {
  const found = manifest.accounts.find((entry) => entry.key === key)
  if (!found) throw new Error(`QA store has no ${key} account`)
  return found
}

const cookieCache = new Map<string, Awaited<ReturnType<typeof adminSessionCookies>>>()

/** Sign the browser context in as one of the store's accounts (real @supabase/ssr cookies). */
export async function signIn(context: BrowserContext, key: AccountKey): Promise<void> {
  if (!cookieCache.has(key)) cookieCache.set(key, await adminSessionCookies(account(key).email, `${manifest.slug}.localhost`))
  await context.addCookies(cookieCache.get(key)!)
}

// ── Watching a page ─────────────────────────────────────────────────────────

const NOISE = [/Download the React DevTools/, /\[Fast Refresh\]/, /\[HMR\]/, /favicon/, /webpack-hmr/, /sentry/i, /posthog/i, /facebook\.(com|net)/, /Tanstack/i, /mapkit|apple-mapkit|api\.mapbox/i, /unsafe-eval/, /_next\/static\/.*\.map/]
const keep = (text: string) => !NOISE.some((pattern) => pattern.test(text))

export interface Watch {
  problems: string[]
  mark: () => number
  since: (index: number) => string[]
}

/** Console errors, uncaught errors, failed requests and ≥500 responses (≥400 for our own API). */
export function watch(page: Page): Watch {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && keep(message.text())) problems.push(`console: ${message.text().slice(0, 300)}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message.slice(0, 300)}`))
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? ''
    if (keep(request.url()) && !/ERR_ABORTED|NS_BINDING_ABORTED/.test(failure)) problems.push(`requestfailed: ${request.method()} ${request.url().slice(0, 160)} ${failure}`)
  })
  page.on('response', (response) => {
    const url = response.url()
    if (!keep(url)) return
    const isOwnApi = url.includes('/api/')
    if (response.status() >= 500 || (isOwnApi && response.status() >= 400 && response.status() !== 401)) {
      problems.push(`http ${response.status()}: ${response.request().method()} ${url.slice(0, 160)}`)
    }
  })
  return { problems, mark: () => problems.length, since: (index) => problems.slice(index) }
}

// ── Evidence ────────────────────────────────────────────────────────────────

export function record(file: string, row: Record<string, unknown>) {
  appendFileSync(join(QA_DIR, file), `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`)
}

export function slugify(text: string): string {
  return text.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 80) || 'home'
}

export async function shot(page: Page, name: string, fullPage = false): Promise<string> {
  const file = join(SHOTS, `${slugify(name)}.png`)
  await page.screenshot({ path: file, fullPage, timeout: 30_000 }).catch(() => {})
  return file
}

/** Wait for the page to finish its first data loads (bounded: dev servers under load are slow). */
export async function settle(page: Page, extraMs = 1200) {
  await page.waitForLoadState('domcontentloaded').catch(() => {})
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
  await page.waitForTimeout(extraMs)
}

/** Text that means the screen broke (error boundary, Next error overlay, 404). */
export const BROKEN_TEXT = /Something went wrong|Application error|Unhandled Runtime Error|This page could not be found|Internal Server Error|Server Error/i

export async function brokenReason(page: Page): Promise<string | null> {
  const text = await page.locator('body').innerText({ timeout: 10_000 }).catch(() => '')
  const match = BROKEN_TEXT.exec(text)
  if (match) return `screen shows "${match[0]}"`
  if (text.trim().length < 20) return 'screen is blank'
  return null
}

export async function overflowPx(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0)
}

export function note(info: TestInfo, type: string, description: string) {
  info.annotations.push({ type, description })
  record('findings.jsonl', { project: info.project.name, test: info.title, type, description })
}

/** All ₱ amounts in a text, in order. */
export function pesoAmounts(text: string): number[] {
  return [...text.matchAll(/₱\s?([\d,]+(?:\.\d{1,2})?)/g)].map((match) => Number(match[1].replace(/,/g, '')))
}

/** The first ₱ amount within `window` characters after a label. */
export function pesoAfter(text: string, label: RegExp, window = 120): number | null {
  const match = label.exec(text)
  if (!match) return null
  const amounts = pesoAmounts(text.slice(match.index, match.index + match[0].length + window))
  return amounts.length ? amounts[0] : null
}
