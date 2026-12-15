import { defineConfig, devices } from '@playwright/test'

/**
 * Screen recordings of finished work, for the owner to watch before a change
 * ships. Separate from playwright.config.ts (local E2E) so neither picks up the
 * other's files.
 *
 * Runs only against whitelabel-staging with fake seed data: the spec refuses
 * any other Supabase project. In CI this is .github/workflows/recordings.yml;
 * locally, point the three Supabase variables at staging and run
 * `npx playwright test -c playwright.recordings.config.ts`.
 */
export default defineConfig({
  testDir: './e2e/recordings',
  testMatch: '**/*.recording.ts',
  outputDir: './test-results/recordings',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    video: { mode: 'on', size: { width: 1280, height: 800 } },
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    // Slow enough for a person to follow what happens on screen.
    launchOptions: { slowMo: 250 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: 'npm run start',
    url: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 180_000,
  },
})
