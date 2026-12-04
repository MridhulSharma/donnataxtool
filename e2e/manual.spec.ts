/**
 * C-07: the step-by-step (manual) tool, adapted from Level's e2e suite: keyboard path, search, calendar export,
 * privacy, data-loading failure, malformed records, responsive layout and accessibility.
 *
 * Hermetic: the city's live search (data.boston.gov) is stubbed per test, and the clock is pinned, so the deadline
 * countdown and the calendar dates do not depend on the day the suite runs.
 */
import { expect, test, type Page } from '@playwright/test'
import { axeViolations, collectErrors } from './support'

const TODAY = new Date('2026-12-04T15:00:00Z') // 10:00 in Boston; next filing deadline Monday, February 1, 2027
const CKAN = 'https://data.boston.gov/**'

async function ckanDown(page: Page) {
  await page.route(CKAN, (r) => r.fulfill({ status: 503, body: 'Unavailable' }))
}

async function openTool(page: Page) {
  await page.clock.setFixedTime(TODAY)
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1, name: 'Is your home over-assessed?' })).toBeVisible()
}

const findRegion = (page: Page) => page.getByRole('region', { name: 'Find your property' })
const searchStatus = (page: Page) => findRegion(page).getByRole('status')

async function readDownload(page: Page, click: () => Promise<void>) {
  const pending = page.waitForEvent('download')
  await click()
  const download = await pending
  const chunks: Buffer[] = []
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer)
  return { name: download.suggestedFilename(), text: Buffer.concat(chunks).toString('utf8') }
}

test.describe('keyboard path', () => {
  test('the skip link keeps you on the tool and the next Tab lands in the content', async ({ page }) => {
    await ckanDown(page)
    await openTool(page)
    const skip = page.getByRole('link', { name: 'Skip to content' })
    await skip.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'Is your home over-assessed?' })).toBeVisible()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
  })

  test('search by keyboard: type, choose a result with Enter, and focus moves to the record', async ({ page }) => {
    await ckanDown(page) // local records only: results come from the bundled data
    const errors = collectErrors(page)
    await openTool(page)
    const box = page.getByRole('searchbox', { name: 'Street address' })
    await box.focus()
    await page.keyboard.type('P')
    await expect(searchStatus(page)).toContainText('at least two characters')
    await page.keyboard.type('ratt')
    await expect(searchStatus(page)).toContainText(/\d+ records? found/)
    const first = findRegion(page).getByRole('button', { name: /Pratt St/ }).first()
    await first.focus()
    await page.keyboard.press('Enter')
    const record = page.locator('#assessment')
    await expect(record).toBeFocused()
    await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText('Pratt St')
    expect(errors).toEqual([])
  })

  test('a search with no match says so', async ({ page }) => {
    await ckanDown(page)
    await openTool(page)
    await page.getByRole('searchbox', { name: 'Street address' }).fill('zzqqxx no such street')
    await expect(searchStatus(page)).toContainText('No matching records found', { timeout: 30_000 })
  })
})

test.describe('calendar export', () => {
  test('before filing: the filing deadline only, on the Boston due date', async ({ page }) => {
    await ckanDown(page)
    await openTool(page)
    const deadline = page.getByRole('region', { name: 'Your filing deadline' })
    await expect(deadline).toContainText('Monday, February 1, 2027')
    await expect(deadline.getByRole('status').first()).toContainText('about 59 days left')
    const { name, text } = await readDownload(page, () =>
      page.getByRole('button', { name: 'Add to calendar (.ics)' }).click(),
    )
    expect(name).toBe('abatement-deadlines-2027.ics')
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/)
    expect(text).toMatch(/END:VCALENDAR\r\n?$/)
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(text).toContain('DTSTART;VALUE=DATE:20270201')
    await expect(deadline).toContainText('Add the later dates once you have filed')
  })

  test('after filing: three dates, counted from the day filed', async ({ page }) => {
    await ckanDown(page)
    await openTool(page)
    await page.getByLabel('The date you filed').fill('2027-01-20')
    const { text } = await readDownload(page, () =>
      page.getByRole('button', { name: 'Add to calendar (.ics)' }).click(),
    )
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(3)
    expect(text).toContain('DTSTART;VALUE=DATE:20270420') // deemed denied: three months after filing
    expect(text).toContain('DTSTART;VALUE=DATE:20270720') // Appellate Tax Board: three months after that
    await expect(page.getByRole('region', { name: 'Your filing deadline' })).toContainText('add all three dates')
  })
})

test.describe('privacy and clearing a case', () => {
  test('nothing leaves the browser on load, and only a filed case is kept, until it is forgotten', async ({ page, baseURL }) => {
    if (!baseURL) throw new Error('The privacy test requires the configured application URL')
    const appOrigin = new URL(baseURL).origin
    const external: string[] = []
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (!/^https?:$/.test(url.protocol)) return // blob: and data: URLs never leave the browser
      if (url.origin !== appOrigin && !/fonts\.(googleapis|gstatic)\.com$/.test(url.host)) external.push(r.url())
    })
    const stored = () => page.evaluate(() => ({ local: Object.keys(localStorage), session: sessionStorage.length }))
    await ckanDown(page)
    await openTool(page)
    await expect(page.getByRole('region', { name: 'Your filing deadline' })).toContainText('Monday, February 1, 2027')
    await readDownload(page, () => page.getByRole('button', { name: 'Add to calendar (.ics)' }).click())
    expect(await stored()).toEqual({ local: [], session: 0 }) // the calendar file is built in the page
    // Entering a filing date keeps the case in this browser, by design, and the page says so.
    await page.getByLabel('The date you filed').fill('2027-01-20')
    const track = page.getByRole('region', { name: 'Track your case' })
    await expect(track).toContainText('Saved in this browser only')
    expect(await stored()).toEqual({ local: ['donna.case.v2'], session: 0 })
    // Clearing the case: the stored record goes, and the form is empty again.
    await track.getByRole('button', { name: 'Forget this case' }).click()
    await expect(track).not.toContainText('Saved in this browser only')
    // Version 2 keeps an empty store after forgetting, so a legacy v1 record cannot come back (A-03).
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('donna.case.v2'))) ?? 'null')).toEqual({ version: 2, cases: [] })
    await expect(page.getByLabel('The date you filed')).toHaveValue('')
    expect(external).toEqual([]) // the city's search is only called when the user searches
  })
})

test.describe('failures', () => {
  async function recordsUnavailable(page: Page) {
    await page.route('**/src/data/parcels.json*', (r) => r.fulfill({ status: 503, body: 'Unavailable' }))
  }

  test('the local records failing to load is explained without crashing', async ({ page }) => {
    await ckanDown(page)
    await recordsUnavailable(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await openTool(page)
    await expect(page.getByText('Some records could not be loaded')).toBeVisible()
    await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText(
      'Choose a property in step 01',
    )
    expect(errors).toEqual([])
  })

  /**
   * Known defect D-07-3 (FindProperty.tsx): the local lookup runs before the try block, so when the bundled records
   * failed to load, a search never finishes ("Searching public records… Still searching." forever), although the
   * page says searching still works. Expected failure until fixed.
   */
  test('after the local records failed, a search still finishes', async ({ page }) => {
    await ckanDown(page)
    await recordsUnavailable(page)
    await openTool(page)
    await page.getByRole('searchbox', { name: 'Street address' }).fill('Pratt')
    await expect(searchStatus(page)).toContainText(/the search stopped|No matching records found|records? found/, { timeout: 15_000 })
    await expect(searchStatus(page)).not.toContainText('Still searching')
  })

  test('a malformed record file does not crash the page', async ({ page }) => {
    await ckanDown(page)
    await page.route('**/src/data/parcels.json*', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: 'export default {"fy":2026,"parcels":[{"pid":"broken"}]}' }),
    )
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await openTool(page)
    await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText(
      'Choose a property in step 01',
    )
    await expect(page.getByRole('searchbox', { name: 'Street address' })).toBeEnabled()
    expect(errors).toEqual([])
  })
})

/**
 * Known defect D-07-4 (Assessment.tsx and Estimate.tsx Fact rows): a hint is a <p> inside a <dl> group, where only
 * <dt> and <dd> are allowed (axe "definition-list", serious). Fix: render the hint as a second <dd>. Every other
 * violation fails; when the defect is fixed the presence check fails too, so the allowance is removed.
 */
test.describe('layout and accessibility', () => {
  for (const width of [375, 768, 1024, 1440]) {
    test(`no horizontal scrolling and WCAG 2.1 AA at ${width}px`, async ({ page }, testInfo) => {
      await ckanDown(page)
      await page.setViewportSize({ width, height: 900 })
      await openTool(page)
      await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText('Westford')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      const violations = await axeViolations(page)
      expect(violations).toEqual([])
      await page.screenshot({ path: testInfo.outputPath(`manual-${width}.png`), fullPage: true })
    })
  }
})
