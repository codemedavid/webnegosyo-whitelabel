import { join } from 'path'

import { defineConfig } from '@playwright/test'
import { config as loadEnv } from 'dotenv'

/**
 * The QA-store passes (skill: .claude/skills/qa-full-pass). Run against YOUR disposable store
 * (`npm run qa:store -- create`), on a dev server at :3100:
 *
 *   EVIDENCE=test-results/verify/<run> npx playwright test -c playwright.qa-store.config.ts scenarios
 *   EVIDENCE=test-results/verify/<run> npx playwright test -c playwright.qa-store.config.ts sweep
 *
 * Knobs: QA_STORE=<slug> (default: newest manifest), QA_ROLES=owner,cashier,kitchen,branch,manager,
 * QA_ONLY=reports,menu (path substrings), QA_CLICKS=0 (pages only), QA_PROJECTS via --project.
 * Serial on purpose: one browser, one store, so DB load stays low and evidence stays readable.
 */
loadEnv({ path: '.env.local' })

const PORT = process.env.QA_PORT ?? '3100'
const EVIDENCE = process.env.EVIDENCE ?? join('test-results', 'verify', `qa-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`)
process.env.EVIDENCE = EVIDENCE

export default defineConfig({
  testDir: './tests/e2e/qa-store',
  testMatch: '**/*.spec.ts',
  outputDir: join(EVIDENCE, 'pw-qa-store'),
  fullyParallel: false,
  workers: 1,
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  globalTeardown: './tests/e2e/qa-store/report.ts',
  reporter: [['list'], ['json', { outputFile: join(EVIDENCE, 'qa', 'playwright-report.json') }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    navigationTimeout: 180_000,
    actionTimeout: 30_000,
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  projects: [
    { name: 'phone', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
  ],
  metadata: { port: PORT },
})
