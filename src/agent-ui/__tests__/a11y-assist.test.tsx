/**
 * @vitest-environment happy-dom
 *
 * The accessibility rules in CLAUDE.md, checked on #/assist in each state the
 * homeowner can reach: the consent gate, the intake form, a question pending,
 * a verified result, and a stream that ends with every claim withheld. The
 * whole app is rendered, so the skip link, the top bar and the footer count.
 *
 * happy-dom has no layout and no cascade. Width, zoom, focus rings, contrast
 * and reduced motion are checked in real Chrome by ../../__tests__/browser/
 * assist-chrome.mjs, and recorded in docs/ACCESSIBILITY_CHECKS.md.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { mockFetch, type ScenarioName } from './support/mockServer'

beforeAll(async () => {
  window.scrollTo = () => undefined
  await import('../AssistBody')
}, 30_000)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

/** The agent endpoint answers from the mock; every other request (the city records) fails, as offline. */
function network(name: ScenarioName) {
  const agent = mockFetch(name)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).includes('/api/agent') ? agent.fetch(url, init) : new Response('', { status: 503 }),
    ),
  )
}

/** React flushes here only inside act(); the fake network answers on later ticks. */
const settle = (step: () => void = () => undefined, ms = 40) =>
  act(async () => {
    step()
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

type State = 'consent' | 'intake' | 'question' | 'result' | 'rejected'
const SCENARIO: Record<State, ScenarioName> = {
  consent: 'above-range',
  intake: 'above-range',
  question: 'clarification',
  result: 'above-range',
  rejected: 'rejection',
}

const status = () => screen.getByTestId('assist-status').textContent ?? ''

/** Render the whole app on #/assist and walk it to a state. */
async function reach(state: State) {
  network(SCENARIO[state])
  window.location.hash = '#/assist'
  const view = render(<App />)
  const agree = await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 })
  if (state === 'consent') return view
  fireEvent.click(agree)
  await screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })
  if (state === 'intake') return view
  fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: '0109990000' } })
  const year = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
  fireEvent.change(year, { target: { value: year.options[1].value } })
  await settle(() => fireEvent.click(screen.getByRole('button', { name: /start the check/i })))
  if (state === 'question') expect(screen.getByRole('heading', { name: /needs an answer from you/i })).toBeTruthy()
  if (state === 'result') expect(status()).toMatch(/^Finished:/)
  if (state === 'rejected') expect(status()).toMatch(/^Ended:/)
  return view
}

const STATES: State[] = ['consent', 'intake', 'question', 'result', 'rejected']

describe.each(STATES)('#/assist, %s', (state) => {
  it('has exactly one h1, and no heading opens more than one level', async () => {
    const { container } = await reach(state)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    const levels = [...container.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1]))
    expect(levels[0]).toBe(1)
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1)
  }, 30_000)

  it('keeps the skip link as the first focusable element', async () => {
    const { container } = await reach(state)
    const first = container.querySelector('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
    expect(first?.textContent).toMatch(/skip to content/i)
    expect(first?.getAttribute('href')).toBe('#main')
  }, 30_000)

  it('ties a label to every input', async () => {
    const { container } = await reach(state)
    for (const input of container.querySelectorAll('input, select, textarea')) {
      const id = input.getAttribute('id')
      const labelled =
        (id && container.querySelector(`label[for="${id}"]`)) ||
        input.getAttribute('aria-label') ||
        (input.getAttribute('aria-labelledby') ?? '')
          .split(' ')
          .some((ref) => ref && container.querySelector(`#${CSS.escape(ref)}`)?.textContent?.trim()) ||
        input.closest('label')
      expect(labelled, `input ${input.outerHTML.slice(0, 80)} has no label`).toBeTruthy()
    }
  }, 30_000)

  it('puts no role on a list, and leaves no list item outside a list (C-07 bug 1)', async () => {
    const { container } = await reach(state)
    expect([...container.querySelectorAll('ol[role], ul[role], li[role]')].map((e) => e.outerHTML.slice(0, 60))).toEqual([])
    for (const li of container.querySelectorAll('li')) expect(['OL', 'UL']).toContain(li.parentElement?.tagName)
  }, 30_000)

  it('gives every <dl> only <dt>, <dd> or <div> children, and every <div> in it only <dt> and <dd> (C-07 bug 4)', async () => {
    const { container } = await reach(state)
    for (const child of container.querySelectorAll('dl > *')) expect(['DT', 'DD', 'DIV']).toContain(child.tagName)
    for (const child of container.querySelectorAll('dl > div > *')) expect(['DT', 'DD']).toContain(child.tagName)
  }, 30_000)

  it('pairs every coloured tone with words', async () => {
    // A tone class carries colour; the element wearing it must also say, in letters, what it means.
    const { container } = await reach(state)
    const toned = [...container.querySelectorAll('[class]')].filter((e) =>
      /(^|\s)(text|bg|border)-(good|warn|bad)(-soft)?(\s|$)/.test(e.getAttribute('class') ?? ''),
    )
    for (const el of toned) {
      const words = [...el.querySelectorAll('[aria-hidden="true"]')].reduce(
        (text, hidden) => text.replace(hidden.textContent ?? '', ''),
        el.textContent ?? '',
      )
      expect(words, `${el.outerHTML.slice(0, 80)} is colour alone`).toMatch(/[a-z]{2}/i)
    }
  }, 30_000)

  it('announces state through a polite status line', async () => {
    await reach(state)
    const line = screen.getByTestId('assist-status')
    expect(line.getAttribute('role')).toBe('status')
    expect(line.textContent?.trim()).not.toBe('')
  }, 30_000)
})

describe('#/assist live regions', () => {
  it('makes the transcript, the step list and the result polite live regions', async () => {
    await reach('result')
    const log = screen.getByRole('log', { name: /what donna has done so far/i })
    expect(log.getAttribute('aria-live')).toBe('polite')
    expect(screen.getByTestId('assist-progress').getAttribute('aria-live')).toBe('polite')
    expect(within(screen.getByTestId('assist-progress')).getByRole('list', { name: /steps donna has taken/i })).toBeTruthy()
    const dossier = screen.getByTestId('dossier')
    expect(dossier.querySelector('[aria-live="polite"]')).not.toBeNull()
    // None of them is assertive: nothing interrupts the homeowner.
    expect(document.querySelectorAll('main [aria-live="assertive"]')).toHaveLength(0)
  }, 30_000)

  it('announces the all-rejected ending in the result region too', async () => {
    await reach('rejected')
    const region = screen.getByTestId('dossier').querySelector('[aria-live="polite"]')
    expect(region?.textContent).toMatch(/nothing donna could confirm/i)
  }, 30_000)
})

describe('#/assist focus', () => {
  it('moves focus to the new h1 when the route changes to #/assist', async () => {
    network('above-range')
    window.location.hash = '#/about'
    render(<App />)
    await settle(() => {
      window.location.hash = '#/assist'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1.textContent).toBe('Assisted mode')
    expect(document.activeElement).toBe(h1)
  }, 30_000)

  it('moves focus to a clarification question when it arrives', async () => {
    await reach('question')
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /needs an answer from you/i }))
  }, 30_000)

  it('after an answer, puts the lost focus on the progress heading, and the result does not take it', async () => {
    await reach('question')
    fireEvent.click(screen.getAllByRole('radio')[0])
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /send answer/i })))
    expect(status()).toMatch(/^Finished:/)
    expect(screen.queryByRole('heading', { name: /needs an answer from you/i })).toBeNull()
    const progress = screen.getByRole('heading', { name: /what donna has done/i })
    expect(document.activeElement).toBe(progress)
    expect(screen.getByTestId('dossier').contains(document.activeElement)).toBe(false)
  }, 30_000)

  it('leaves focus where the homeowner put it when a result arrives', async () => {
    await reach('intake')
    // Focus held on the way back to the manual tool while the check runs.
    fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: '0109990000' } })
    const year = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
    fireEvent.change(year, { target: { value: year.options[1].value } })
    const back = screen.getByRole('link', { name: /go to the step-by-step tool/i })
    await settle(() => {
      fireEvent.click(screen.getByRole('button', { name: /start the check/i }))
      back.focus()
    })
    expect(status()).toMatch(/^Finished:/)
    expect(document.activeElement).toBe(back)
  }, 30_000)

  it('never traps focus: no positive tabindex anywhere, and every dialog-like panel is plain flow', async () => {
    const { container } = await reach('question')
    const positive = [...container.querySelectorAll('[tabindex]')].filter((e) => Number(e.getAttribute('tabindex')) > 0)
    expect(positive).toEqual([])
    expect(container.querySelectorAll('[aria-modal="true"], dialog[open], [inert]')).toHaveLength(0)
  }, 30_000)
})
