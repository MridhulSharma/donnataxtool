/**
 * C-07 test support: choosing a mock scenario, filling the intake form, accessibility checks, and collecting page
 * errors. The mock is scripts/dev-agent-mock.mjs; its scenarios are listed in docs/AGENT_UI_DESIGN.md §6.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

export type Scenario =
  | 'above-range'
  | 'tool-failure'
  | 'clarification'
  | 'not-found'
  | 'insufficient-sales'
  | 'unresolved-year'
  | 'rejection'
  | 'malformed'
  | 'version-mismatch'
  | 'sequence-gap'
  | 'oversized'
  | 'hang'
  | 'server-error'

/** Route every /api/agent request of this page to the given mock scenario. Returns the request bodies sent. */
export async function useScenario(page: Page, scenario: Scenario): Promise<unknown[]> {
  const sent: unknown[] = []
  await page.route('**/api/agent**', async (route) => {
    const body = route.request().postData()
    if (body) sent.push(JSON.parse(body) as unknown)
    const url = new URL(route.request().url())
    url.searchParams.set('scenario', scenario)
    await route.continue({ url: url.toString() })
  })
  return sent
}

/** Every uncaught page error and console error, to assert there are none. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    // A resource the network refuses (an external font or record source in a sandbox) is the environment, not the app.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text())
  })
  return errors
}

export async function openAssist(page: Page): Promise<void> {
  await page.goto('#/assist')
  await expect(page.getByRole('heading', { level: 1, name: 'Assisted mode' })).toBeVisible()
}

/** Explicitly grant this page's in-memory consent; navigation alone never grants it. */
export async function grantConsent(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'I agree: send my details for this check' }).click()
  await expect(page.getByRole('heading', { name: 'Start a check', exact: true })).toBeVisible()
}

/** Grant consent, fill a synthetic parcel and FY2026, and start this page's first check. */
export async function startCheck(page: Page, parcelId = '2209990000', year = '2026'): Promise<void> {
  await grantConsent(page)
  await page.getByLabel('Parcel ID').fill(parcelId)
  await page.getByLabel('Fiscal year on your tax bill').selectOption(year)
  await page.getByRole('button', { name: 'Start the check' }).click()
}

export const status = (page: Page) => page.getByTestId('assist-status')

/** WCAG 2.1 A and AA, as in Level's suite. Returns the violations (expected empty). */
export async function axeViolations(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
  return result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')) }))
}
