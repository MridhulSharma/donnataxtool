/**
 * B-06: assisted mode against the actual runtime with the offline model transport (see playwright.runtime.config.ts).
 * The three synthetic FY2027 demo parcels, the runtime's own parcel and fiscal-year confirmations, the verified
 * dossier, accessibility, and clearing a session the runtime is still holding open.
 *
 * Not covered here: withheld claims. The demo runtime withholds nothing, so that path is covered by the mock suite
 * (the rejection scenario) and unit tests.
 */
import { expect, test, type Page } from '@playwright/test'
import { axeViolations, collectErrors, grantConsent, openAssist, status } from '../support'

interface Capture { requests: { type: string; message?: unknown }[]; events: { type: string; sequence: number; sessionId: string; investigationId: string; claims?: unknown[] }[]; statuses: number[] }

/** Pass every /api/agent exchange through unchanged, recording what was sent and the events that came back. */
async function capture(page: Page): Promise<Capture> {
  const c: Capture = { requests: [], events: [], statuses: [] }
  await page.route('**/api/agent', async (route) => {
    c.requests.push(JSON.parse(route.request().postData() ?? '{}'))
    const response = await route.fetch()
    const body = await response.body()
    c.statuses.push(response.status())
    if ((response.headers()['content-type'] ?? '').includes('ndjson')) {
      for (const line of body.toString('utf8').split('\n')) if (line.trim()) c.events.push(JSON.parse(line))
    }
    await route.fulfill({ response, body })
  })
  return c
}

async function begin(page: Page, parcelId: string) {
  await openAssist(page)
  await grantConsent(page)
  await page.getByLabel('Parcel ID').fill(parcelId)
  await page.getByLabel('Fiscal year on your tax bill').selectOption('2027')
  await page.getByRole('button', { name: 'Start the check' }).click()
  await expect(page.getByRole('heading', { name: 'Donna needs an answer from you' })).toBeFocused()
}

for (const [label, parcelId] of [
  ['above-range', '9900010101'],
  ['within-range', '9900010102'],
  ['insufficient-sales', '9900020101'],
] as const) {
  test(`${label} (${parcelId}): confirmations, a verified dossier, and WCAG 2.1 AA`, async ({ page }) => {
    const errors = collectErrors(page)
    const c = await capture(page)
    await begin(page, parcelId)
    // The runtime asks to confirm the parcel, then the fiscal year.
    await page.getByRole('button', { name: 'Yes', exact: true }).click()
    await expect.poll(() => c.requests.length).toBe(2)
    const question = page.getByRole('region', { name: 'Donna needs an answer from you' })
    await question.getByRole('combobox').selectOption('2027')
    await question.getByRole('button', { name: 'Send answer' }).click()
    await expect(status(page)).toHaveText(/^Finished: \d+ statements checked and confirmed\. They are shown under What Donna found\.$/)

    expect(c.requests.map((r) => r.type)).toEqual(['start-investigation', 'answer-clarification', 'answer-clarification'])
    expect(c.requests.every((r) => r.message == null)).toBe(true) // B-05: no free text is ever sent
    expect(c.events.filter((e) => e.type === 'clarification-required')).toHaveLength(2)
    expect(c.events.map((e) => e.sequence)).toEqual(c.events.map((_, i) => i))
    expect(new Set(c.events.map((e) => `${e.sessionId}/${e.investigationId}`)).size).toBe(1)
    const published = c.events.at(-1)!
    expect(published.type).toBe('verified-result')
    // Exactly the statements the runtime published, and nothing else.
    const found = page.getByRole('region', { name: 'What Donna found' })
    await expect(found.getByRole('list', { name: 'Checked statements' }).getByRole('listitem')).toHaveCount(published.claims!.length)
    expect(await axeViolations(page)).toEqual([])
    expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: sessionStorage.length }))).toEqual({ local: [], session: 0 })
    expect(errors).toEqual([])
  })
}

test('clearing while a question waits cancels the investigation on the runtime and forgets everything', async ({ page }) => {
  const c = await capture(page)
  await begin(page, '9900010101')
  await page.getByRole('button', { name: 'Clear this session' }).click()
  await expect.poll(() => c.requests.map((r) => r.type)).toEqual(['start-investigation', 'cancel-investigation'])
  await expect.poll(() => c.statuses).toEqual([200, 204])
  await expect(page.getByRole('heading', { name: 'Before anything is sent' })).toBeVisible()
  await expect(page.getByLabel('Parcel ID')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'What Donna found' })).toHaveCount(0)
  expect(await page.evaluate(() => ({ local: Object.keys(localStorage), session: sessionStorage.length }))).toEqual({ local: [], session: 0 })
})
