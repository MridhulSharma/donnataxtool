# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: manual.spec.ts >> failures >> after the local records failed, a search still finishes
- Location: e2e/manual.spec.ts:158:3

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: getByRole('region', { name: 'Find your property' }).getByRole('status')
Expected pattern: /No matching records found|records? found/
Received string:  "Searching public records… Still searching."
Timeout: 15000ms

Call log:
  - Expect "toContainText" getByRole('region', { name: 'Find your property' }).getByRole('status') with timeout 15000ms
  - waiting for getByRole('region', { name: 'Find your property' }).getByRole('status')
    4 × locator resolved to <p role="status" aria-live="polite" class="mt-4 min-h-[1.5rem] text-[0.95rem] text-muted"></p>
      - unexpected value ""
    30 × locator resolved to <p role="status" aria-live="polite" class="mt-4 min-h-[1.5rem] text-[0.95rem] text-muted">…</p>
       - unexpected value "Searching public records… Still searching."

```

```yaml
- status: Searching public records… Still searching.
```

# Test source

```ts
  64  |     expect(errors).toEqual([])
  65  |   })
  66  | 
  67  |   test('a search with no match says so', async ({ page }) => {
  68  |     await ckanDown(page)
  69  |     await openTool(page)
  70  |     await page.getByRole('searchbox', { name: 'Street address' }).fill('zzqqxx no such street')
  71  |     await expect(searchStatus(page)).toContainText('No matching records found', { timeout: 30_000 })
  72  |   })
  73  | })
  74  | 
  75  | test.describe('calendar export', () => {
  76  |   test('before filing: the filing deadline only, on the Boston due date', async ({ page }) => {
  77  |     await ckanDown(page)
  78  |     await openTool(page)
  79  |     const deadline = page.getByRole('region', { name: 'Your filing deadline' })
  80  |     await expect(deadline).toContainText('Monday, February 1, 2027')
  81  |     await expect(deadline.getByRole('status').first()).toContainText('about 59 days left')
  82  |     const { name, text } = await readDownload(page, () =>
  83  |       page.getByRole('button', { name: 'Add to calendar (.ics)' }).click(),
  84  |     )
  85  |     expect(name).toBe('abatement-deadlines-2027.ics')
  86  |     expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/)
  87  |     expect(text).toMatch(/END:VCALENDAR\r\n?$/)
  88  |     expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(1)
  89  |     expect(text).toContain('DTSTART;VALUE=DATE:20270201')
  90  |     await expect(deadline).toContainText('Add the later dates once you have filed')
  91  |   })
  92  | 
  93  |   test('after filing: three dates, counted from the day filed', async ({ page }) => {
  94  |     await ckanDown(page)
  95  |     await openTool(page)
  96  |     await page.getByLabel('The date you filed').fill('2027-01-20')
  97  |     const { text } = await readDownload(page, () =>
  98  |       page.getByRole('button', { name: 'Add to calendar (.ics)' }).click(),
  99  |     )
  100 |     expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(3)
  101 |     expect(text).toContain('DTSTART;VALUE=DATE:20270420') // deemed denied: three months after filing
  102 |     expect(text).toContain('DTSTART;VALUE=DATE:20270720') // Appellate Tax Board: three months after that
  103 |     await expect(page.getByRole('region', { name: 'Your filing deadline' })).toContainText('add all three dates')
  104 |   })
  105 | })
  106 | 
  107 | test.describe('privacy and clearing a case', () => {
  108 |   test('nothing leaves the browser on load, and only a filed case is kept, until it is forgotten', async ({ page }) => {
  109 |     const external: string[] = []
  110 |     page.on('request', (r) => {
  111 |       const url = new URL(r.url())
  112 |       if (!/^https?:$/.test(url.protocol)) return // blob: and data: URLs never leave the browser
  113 |       if (url.host !== '127.0.0.1:5173' && !/fonts\.(googleapis|gstatic)\.com$/.test(url.host)) external.push(r.url())
  114 |     })
  115 |     const stored = () => page.evaluate(() => ({ local: Object.keys(localStorage), session: sessionStorage.length }))
  116 |     await ckanDown(page)
  117 |     await openTool(page)
  118 |     await expect(page.getByRole('region', { name: 'Your filing deadline' })).toContainText('Monday, February 1, 2027')
  119 |     await readDownload(page, () => page.getByRole('button', { name: 'Add to calendar (.ics)' }).click())
  120 |     expect(await stored()).toEqual({ local: [], session: 0 }) // the calendar file is built in the page
  121 |     // Entering a filing date keeps the case in this browser, by design, and the page says so.
  122 |     await page.getByLabel('The date you filed').fill('2027-01-20')
  123 |     const track = page.getByRole('region', { name: 'Track your case' })
  124 |     await expect(track).toContainText('Saved in this browser only')
  125 |     expect(await stored()).toEqual({ local: ['donna.case.v1'], session: 0 })
  126 |     // Clearing the case: the stored record goes, and the form is empty again.
  127 |     await track.getByRole('button', { name: 'Forget this case' }).click()
  128 |     await expect(track).not.toContainText('Saved in this browser only')
  129 |     expect(JSON.parse((await page.evaluate(() => localStorage.getItem('donna.case.v1'))) ?? '[]')).toEqual([])
  130 |     await expect(page.getByLabel('The date you filed')).toHaveValue('')
  131 |     expect(external).toEqual([]) // the city's search is only called when the user searches
  132 |   })
  133 | })
  134 | 
  135 | test.describe('failures', () => {
  136 |   async function recordsUnavailable(page: Page) {
  137 |     await page.route('**/src/data/parcels.json*', (r) => r.fulfill({ status: 503, body: 'Unavailable' }))
  138 |   }
  139 | 
  140 |   test('the local records failing to load is explained without crashing', async ({ page }) => {
  141 |     await ckanDown(page)
  142 |     await recordsUnavailable(page)
  143 |     const errors: string[] = []
  144 |     page.on('pageerror', (e) => errors.push(e.message))
  145 |     await openTool(page)
  146 |     await expect(page.getByText('Some records could not be loaded')).toBeVisible()
  147 |     await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText(
  148 |       'Choose a property in step 01',
  149 |     )
  150 |     expect(errors).toEqual([])
  151 |   })
  152 | 
  153 |   /**
  154 |    * Known defect D-07-3 (FindProperty.tsx): the local lookup runs before the try block, so when the bundled records
  155 |    * failed to load, a search never finishes ("Searching public records… Still searching." forever), although the
  156 |    * page says searching still works. Expected failure until fixed.
  157 |    */
  158 |   test('after the local records failed, a search still finishes', async ({ page }) => {
  159 |     test.fail(true, 'known defect D-07-3: search never finishes when the local records failed to load')
  160 |     await ckanDown(page)
  161 |     await recordsUnavailable(page)
  162 |     await openTool(page)
  163 |     await page.getByRole('searchbox', { name: 'Street address' }).fill('Pratt')
> 164 |     await expect(searchStatus(page)).toContainText(/No matching records found|records? found/, { timeout: 15_000 })
      |                                      ^ Error: expect(locator).toContainText(expected) failed
  165 |   })
  166 | 
  167 |   test('a malformed record file does not crash the page', async ({ page }) => {
  168 |     await ckanDown(page)
  169 |     await page.route('**/src/data/parcels.json*', (r) =>
  170 |       r.fulfill({ contentType: 'text/javascript', body: 'export default {"fy":2026,"parcels":[{"pid":"broken"}]}' }),
  171 |     )
  172 |     const errors: string[] = []
  173 |     page.on('pageerror', (e) => errors.push(e.message))
  174 |     await openTool(page)
  175 |     await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText(
  176 |       'Choose a property in step 01',
  177 |     )
  178 |     await expect(page.getByRole('searchbox', { name: 'Street address' })).toBeEnabled()
  179 |     expect(errors).toEqual([])
  180 |   })
  181 | })
  182 | 
  183 | /**
  184 |  * Known defect D-07-4 (Assessment.tsx and Estimate.tsx Fact rows): a hint is a <p> inside a <dl> group, where only
  185 |  * <dt> and <dd> are allowed (axe "definition-list", serious). Fix: render the hint as a second <dd>. Every other
  186 |  * violation fails; when the defect is fixed the presence check fails too, so the allowance is removed.
  187 |  */
  188 | test.describe('layout and accessibility', () => {
  189 |   for (const width of [375, 768, 1024, 1440]) {
  190 |     test(`no horizontal scrolling and WCAG 2.1 AA at ${width}px`, async ({ page }, testInfo) => {
  191 |       await ckanDown(page)
  192 |       await page.setViewportSize({ width, height: 900 })
  193 |       await openTool(page)
  194 |       await expect(page.getByRole('region', { name: 'What the city has on record' })).toContainText('Westford')
  195 |       expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  196 |       const violations = await axeViolations(page)
  197 |       expect(violations.filter((v) => v.id !== 'definition-list')).toEqual([])
  198 |       expect(violations.some((v) => v.id === 'definition-list'), 'known defect D-07-4 still present').toBe(true)
  199 |       await page.screenshot({ path: testInfo.outputPath(`manual-${width}.png`), fullPage: true })
  200 |     })
  201 |   }
  202 | })
  203 | 
```