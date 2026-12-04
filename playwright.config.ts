/**
 * C-07 browser regression tests (Playwright), adapted from Level's e2e suite to Donna.
 *
 * Starts two servers: Mridhul's synthetic agent mock (scripts/dev-agent-mock.mjs, 127.0.0.1:5174, fixture data only)
 * and the Vite dev server (127.0.0.1:5173), which proxies /api to the mock. Each test picks a mock scenario by adding
 * `?scenario=` to the page's own /api/agent requests (see e2e/support.ts). No live backend, no keys.
 *
 *   npx playwright test                      # bundled Chromium (run `npx playwright install chromium` once)
 *   PW_CHANNEL=chrome npx playwright test    # an installed Google Chrome instead
 */
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  testIgnore: ['runtime/**'], // the actual-runtime smoke has its own config: playwright.runtime.config.ts
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-results.json' }]],
  use: {
    baseURL: 'http://127.0.0.1:5173/donnataxtool/',
    headless: true,
    trace: 'retain-on-failure',
    // The panels float on an endless CSS animation, so an element is never "stable" for a click. The app turns the
    // animation off under prefers-reduced-motion, so the suite runs that way; nothing else depends on motion.
    reducedMotion: 'reduce',
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
    launchOptions: process.env.PW_NO_SANDBOX ? { args: ['--no-sandbox'] } : {},
  },
  webServer: [
    { command: 'npm run dev:agent', port: 5174, reuseExistingServer: true, timeout: 30_000 },
    { command: 'npm run dev', url: 'http://127.0.0.1:5173/donnataxtool/', reuseExistingServer: true, timeout: 60_000 },
  ],
})
