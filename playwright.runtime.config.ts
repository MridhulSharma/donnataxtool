/**
 * B-06 browser smoke against the ACTUAL agent runtime, not the mock.
 *
 * Starts `npm run dev:agent:demo` (server/main.ts: the real registry, investigation handler, deterministic verifier
 * and publication coordinator, with the OFFLINE model transport: no network, no key, no paid call) on 127.0.0.1:5174,
 * and the Vite dev server, which proxies /api to it. This is not a live-provider run.
 *
 * A separate config because Playwright starts web servers per config, not per project. It never reuses a running
 * server, so a mock already listening on 5174 cannot stand in for the runtime: the run fails instead. Stop any other
 * dev server on 5173/5174 first.
 *
 *   npm run test:e2e:runtime
 */
import { defineConfig } from '@playwright/test'
import base from './playwright.config'

export default defineConfig({
  ...base,
  testDir: './e2e/runtime',
  testIgnore: [],
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-runtime-results.json' }]],
  webServer: [
    { command: 'npm run dev:agent:demo', port: 5174, reuseExistingServer: false, timeout: 60_000 },
    { command: 'npm run dev', url: 'http://127.0.0.1:5173/donnataxtool/', reuseExistingServer: false, timeout: 60_000 },
  ],
})
