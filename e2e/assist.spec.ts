/**
 * C-07: assisted mode (#/assist) against Mridhul's synthetic mock transport.
 *
 * Covers intake, the conversation flow (clarification), loading and status states, evidence rendering, error
 * recovery, cancellation, navigation, accessibility, and that nothing unverified is ever shown. Live-backend
 * tests wait for B-06 and are listed as fixme at the end.
 */
import { expect, test } from '@playwright/test'
import { axeViolations, collectErrors, openAssist, startCheck, status, useScenario } from './support'

/**
 * Known accessibility defect, reported to B-03 (Mridhul): the transcript is an <ol role="log">, and the role replaces
 * the list semantics, so its <li> items are list items outside a list (axe "listitem", serious). Every other
 * violation fails the test; when the defect is fixed, the expectation below fails too, so the allowance is removed.
 */
const KNOWN_VIOLATIONS = ['listitem']
async function expectOnlyKnownViolations(page: Parameters<typeof axeViolations>[0], knownPresent: boolean) {
  const violations = await axeViolations(page)
  expect(violations.filter((v) => !KNOWN_VIOLATIONS.includes(v.id))).toEqual([])
  expect(violations.some((v) => v.id === 'listitem'), 'known defect D-07-1 still present (remove the allowance once fixed)').toBe(knownPresent)
}

test.describe('intake', () => {
  test('the form is labelled, and an incomplete request is refused on the page without calling the backend', async ({ page }) => {
    const sent = await useScenario(page, 'above-range')
    await openAssist(page)
    await expect(page.getByLabel('Parcel ID')).toBeVisible()
    await expect(page.getByLabel('Fiscal year on your tax bill')).toBeVisible()
    await expect(page.getByLabel('Anything Donna should know (optional)')).toBeVisible()
    await expect(status(page)).toHaveText('Nothing checked yet. Enter a parcel ID above to start.')

    // Empty form: the year is asked for first, marked invalid, focused, and the refusal is announced.
    await page.getByRole('button', { name: 'Start the check' }).click()
    const year = page.getByLabel('Fiscal year on your tax bill')
    await expect(year).toHaveAttribute('aria-invalid', 'true')
    await expect(year).toBeFocused()
    await expect(page.getByRole('alert')).toBeVisible()
    // A malformed parcel id is refused on the parcel field.
    await year.selectOption('2026')
    await page.getByLabel('Parcel ID').fill('12345')
    await page.getByRole('button', { name: 'Start the check' }).click()
    await expect(page.getByLabel('Parcel ID')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByLabel('Parcel ID')).toBeFocused()
    // A message over the 2,000-character limit is refused on the message field.
    await page.getByLabel('Parcel ID').fill('2209990000')
    await page.getByLabel('Anything Donna should know (optional)').fill('x'.repeat(2001))
    await page.getByRole('button', { name: 'Start the check' }).click()
    await expect(page.getByLabel('Anything Donna should know (optional)')).toHaveAttribute('aria-invalid', 'true')
    expect(sent).toEqual([]) // nothing reached the backend
  })

  test('the whole check can be started from the keyboard alone', async ({ page }) => {
    await useScenario(page, 'not-found')
    await openAssist(page)
    await page.getByLabel('Parcel ID').focus()
    await page.keyboard.type('2209990000')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('Fiscal year on your tax bill')).toBeFocused()
    await page.getByLabel('Fiscal year on your tax bill').selectOption('2026')
    await page.getByLabel('Parcel ID').press('Enter')
    await expect(status(page)).toContainText('Finished:')
  })
})

test.describe('a complete check', () => {
  test('progresses from working to finished, labels evidence by provenance, and marks sample data', async ({ page }) => {
    const errors = collectErrors(page)
    const sent = await useScenario(page, 'above-range')
    await openAssist(page)
    await startCheck(page)
    await expect(status(page)).toContainText('Working')
    await expect(status(page)).toHaveText(/^Finished: \d+ statements? checked and confirmed\./)
    const log = page.getByRole('log', { name: 'What Donna has done so far' })
    await expect(log).toContainText('This is evidence, not a conclusion.')
    await expect(log).toContainText('[Public record]')
    await expect(page.getByRole('alert')).toContainText('Sample data')
    // The request the page sent is a contract-shaped start request, with no credentials or extra fields.
    expect(sent[0]).toMatchObject({ type: 'start-investigation', requestedFiscalYear: 2026, parcelQuery: { by: 'parcel-id', parcelId: '2209990000' } })
    expect(errors).toEqual([])
  })

  test('the status line is a polite live region, and the progress log announces additions', async ({ page }) => {
    await useScenario(page, 'above-range')
    await openAssist(page)
    await expect(status(page)).toHaveAttribute('role', 'status')
    await startCheck(page)
    const log = page.getByRole('log', { name: 'What Donna has done so far' })
    await expect(log).toHaveAttribute('aria-live', 'polite')
  })
})

test.describe('nothing unverified is shown', () => {
  test('when the verifier withholds every claim, the page says so and shows none of their values', async ({ page }) => {
    await useScenario(page, 'rejection')
    await openAssist(page)
    await startCheck(page)
    await expect(status(page)).toHaveText(/could not be confirmed and are not shown\./)
    // f12a's rejected claims: a $250,000 difference, a $65 fee. Neither may appear anywhere on the page.
    const body = page.locator('body')
    await expect(body).not.toContainText('250,000')
    await expect(body).not.toContainText('$65')
  })

  test('a complete check does not show statements this version cannot yet render with their approvals', async ({ page }) => {
    await useScenario(page, 'above-range')
    await openAssist(page)
    await startCheck(page)
    await expect(status(page)).toContainText('it does not yet show the statements themselves')
    await expect(page.locator('body')).not.toContainText('150,000') // f14/f16 difference above range
  })
})

test.describe('conversation: a clarification', () => {
  test('focus moves to the question, it can be answered from the keyboard, and the check then finishes', async ({ page }) => {
    const sent = await useScenario(page, 'clarification')
    await openAssist(page)
    await startCheck(page)
    const heading = page.getByRole('heading', { name: 'Donna needs an answer from you' })
    await expect(heading).toBeFocused()
    await expect(status(page)).toHaveText('Waiting for you: answer the question above to continue.')
    const radios = page.getByRole('radio')
    await expect(radios).toHaveCount(2)
    await radios.first().focus()
    await page.keyboard.press('Space')
    await expect(radios.first()).toBeChecked()
    await page.getByRole('button', { name: 'Send answer' }).click()
    await expect(status(page)).toContainText('Finished:')
    expect(sent.map((b) => (b as { type: string }).type)).toEqual(['start-investigation', 'answer-clarification'])
  })

  test('the question panel passes WCAG 2.1 AA checks', async ({ page }) => {
    await useScenario(page, 'clarification')
    await openAssist(page)
    await startCheck(page)
    await expect(page.getByRole('heading', { name: 'Donna needs an answer from you' })).toBeVisible()
    await expectOnlyKnownViolations(page, true)
  })
})

test.describe('cancellation', () => {
  test('cancelling stops the check, says who stopped it, and tells the backend', async ({ page }) => {
    const sent = await useScenario(page, 'clarification')
    await openAssist(page)
    await startCheck(page)
    await expect(page.getByRole('heading', { name: 'Donna needs an answer from you' })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel this check' }).click()
    await expect(status(page)).toHaveText('Stopped: you cancelled this check. Nothing more will arrive.')
    await expect(page.getByRole('button', { name: 'Cancel this check' })).toHaveCount(0)
    await expect.poll(() => sent.map((b) => (b as { type: string }).type)).toContain('cancel-investigation')
  })
})

test.describe('error recovery', () => {
  const STOPS: [Parameters<typeof useScenario>[1], RegExp][] = [
    ['tool-failure', /^Stopped: the check could not finish\./],
    ['server-error', /^Stopped: The assisted service reported a problem\. You can try again\./],
    ['malformed', /^Stopped: Donna received a reply it could not trust, so it stopped\. Nothing from that reply is shown\./],
    ['version-mismatch', /^Stopped: The assisted service replied in a format this version of Donna does not understand/],
    ['sequence-gap', /^Stopped: Donna lost track of the replies, so it stopped rather than show them out of order\./],
    ['oversized', /^Stopped: Donna received a reply that was too large to trust, so it stopped\./],
  ]
  for (const [scenario, message] of STOPS) {
    test(`${scenario}: the check stops with a plain message, and a new check can be started`, async ({ page }) => {
      const errors = collectErrors(page)
      await useScenario(page, scenario)
      await openAssist(page)
      await startCheck(page)
      await expect(status(page)).toHaveText(message)
      await expect(page.getByRole('button', { name: 'Start the check' })).toBeEnabled()
      // Recovery: the same page can run a fresh check.
      await page.unroute('**/api/agent**')
      await useScenario(page, 'not-found')
      await page.getByRole('button', { name: 'Start the check' }).click()
      await expect(status(page)).toContainText('Finished:')
      expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([])
    })
  }

  test('a backend that cannot be reached stops the check; the step-by-step tool still works', async ({ page }) => {
    await page.route('**/api/agent**', (route) => route.abort('connectionrefused'))
    await openAssist(page)
    await startCheck(page)
    await expect(status(page)).toHaveText(/^Stopped:/)
    await page.getByRole('link', { name: 'Go to the step-by-step tool' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page).not.toHaveURL(/#\/?assist/)
  })

  test('a backend that goes silent stops after the inactivity timeout', async ({ page }) => {
    test.slow() // the transport's default inactivity timeout is 30 s
    await useScenario(page, 'hang')
    await openAssist(page)
    await startCheck(page)
    await expect(status(page)).toHaveText(/^Stopped:/, { timeout: 45_000 })
  })
})

test.describe('navigation and structure', () => {
  test('assisted mode is reached from the manual tool, and leads back to it', async ({ page }) => {
    await page.goto('./')
    await page.getByRole('link', { name: 'Read about assisted mode' }).click()
    await expect(page).toHaveURL(/#\/?assist/)
    await expect(page.getByRole('heading', { level: 1, name: 'Assisted mode' })).toBeVisible()
    await page.getByRole('link', { name: 'Go to the step-by-step tool' }).click()
    await expect(page).not.toHaveURL(/#\/?assist/)
  })

  test('one h1 and no skipped heading levels', async ({ page }) => {
    await openAssist(page)
    await expect(page.locator('h1')).toHaveCount(1)
    const levels = await page.locator('h1, h2, h3, h4').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])))
    levels.forEach((l, i) => i > 0 && expect(l - levels[i - 1]).toBeLessThanOrEqual(1))
  })

  test('the skip link is the first tab stop', async ({ page }) => {
    await openAssist(page)
    const firstStop = await page.evaluate(
      () =>
        [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')]
          .find((e) => e.tabIndex >= 0)
          ?.textContent?.trim(),
    )
    expect(firstStop).toBe('Skip to content')
  })

  /**
   * Known defect D-07-2 (pre-existing on main, App.tsx + lib/router.ts): the skip link's href "#main" is read by the
   * hash router as an unknown route, so on Assisted mode (and About, Review) it opens the step-by-step tool instead
   * of skipping to the content. Marked as an expected failure: it turns red when the defect is fixed, and the marker
   * is then removed.
   */
  test('activating the skip link keeps you on Assisted mode', async ({ page }) => {
    test.fail(true, 'known defect D-07-2: the skip link navigates to the step-by-step tool')
    await openAssist(page)
    await page.getByRole('link', { name: 'Skip to content' }).focus()
    // Wait until the app has reacted (a hashchange plus two frames to render), or 1 s if nothing happens. Without
    // this, a retrying assertion can pass on the old page before the router has run.
    const settled = page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          window.addEventListener('hashchange', done, { once: true })
          setTimeout(resolve, 1000)
        }),
    )
    await page.keyboard.press('Enter')
    await settled
    expect(await page.locator('main h1').textContent()).toBe('Assisted mode') // read once, after settling
  })

  test('the idle and finished pages pass WCAG 2.1 AA checks', async ({ page }) => {
    await useScenario(page, 'above-range')
    await openAssist(page)
    expect(await axeViolations(page)).toEqual([]) // idle: no transcript yet, so no known defect either
    await startCheck(page)
    await expect(status(page)).toContainText('Finished:')
    await expectOnlyKnownViolations(page, true)
  })
})

test.describe('waiting for features that do not exist yet', () => {
  test.fixme('B-06: the same flows against the live backend (A-06/A-07) instead of the mock', () => {})
  test.fixme('dossier: the evidence packet once it is rendered (not built yet)', () => {})
  test.fixme('consent: the consent step before personal details are sent (not built yet)', () => {})
  test.fixme('clear session: removing the case from the browser (not built yet in assisted mode)', () => {})
})
