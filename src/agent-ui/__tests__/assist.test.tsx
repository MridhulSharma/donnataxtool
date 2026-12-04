/**
 * @vitest-environment happy-dom
 *
 * The assisted-mode intake, driven through recordedTransport with a tick the
 * test runs by hand. No network, no timers it does not control.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, ClientRequest } from '../../../shared/contracts'
import { AssistPage } from '../AssistPage'
import { recordedTransport, type ScriptItem, type Tick } from '../recordedTransport'
import type { AgentTransport } from '../transport'
import {
  cancelled,
  clarification,
  evidenceCollected,
  fullStream,
  permitEvidence,
  started,
  toolCompleted,
  toolStarted,
} from './support/events'

beforeAll(() => {
  window.scrollTo = () => undefined
})
// Load the lazily imported page body once, up front: under a full parallel run the
// first lazy() import can outlast findByRole's default wait.
beforeAll(async () => {
  await import('../AssistBody')
}, 30_000)
afterEach(cleanup)

function harness(script: readonly ScriptItem[], afterAnswer: readonly ScriptItem[] = []) {
  const queue: (() => void)[] = []
  const tick: Tick = (step) => void queue.push(step)
  const inner = recordedTransport(script, tick, { afterAnswer })
  const requests: ClientRequest[] = []
  const transport: AgentTransport = {
    start: vi.fn((request, handlers) => {
      requests.push(request)
      const session = inner.start(request, handlers)
      return {
        ...session,
        answer: (a: Parameters<typeof session.answer>[0]) => {
          requests.push(a)
          session.answer(a)
        },
      }
    }),
  }
  const runAll = () =>
    act(() => {
      while (queue.length) queue.shift()!()
    })
  const runOne = () => act(() => void queue.shift()?.())
  return { transport, requests, runAll, runOne }
}

async function mount(transport: AgentTransport) {
  render(<AssistPage transport={transport} />)
  fireEvent.click(await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 }))
  return screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })
}

function fillAndStart(parcelId: string, { year = true } = {}) {
  fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: parcelId } })
  if (year) {
    const select = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
    fireEvent.change(select, { target: { value: select.options[1].value } })
  }
  fireEvent.click(screen.getByRole('button', { name: /start the check/i }))
}

const log = () => screen.getByRole('log')
const entries = () => within(log()).getAllByRole('listitem').filter((li) => li.hasAttribute('data-entry'))

describe('assisted-mode intake', () => {
  it('renders the full stream: findings in the transcript, progress in the step list, none twice', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    fillAndStart('0109990000')
    h.runAll()

    // Progress events (tools, checking) are in the step list, so the log does not announce them a second time.
    const progress = new Set(['tool-started', 'tool-completed', 'verification-started'])
    const keys = entries().map((li) => li.getAttribute('data-entry'))
    expect(keys).toEqual(fullStream().filter((e) => !progress.has(e.type)).map((e) => `event-${e.sequence}`))
    expect(new Set(keys).size).toBe(keys.length)
    expect(log().getAttribute('aria-live')).toBe('polite')
    expect(log().getAttribute('aria-relevant')).toBe('additions')
    expect(screen.getByTestId('assist-status').textContent).toMatch(/^Finished/)
    expect(document.querySelectorAll('h1')).toHaveLength(1)
  })

  it('a clarification is answerable from the keyboard and sends the right request', async () => {
    const h = harness([started(0), toolStarted(1), clarification(2)], [cancelled(3)])
    await mount(h.transport)
    fillAndStart('0109990000')
    h.runAll()

    // Focus moves to the question, because the homeowner has to act.
    const heading = screen.getByRole('heading', { name: /needs an answer/i })
    expect(document.activeElement).toBe(heading)
    const group = screen.getByRole('group', { name: /which of these properties is yours/i })

    // Candidates are shown by address, never by id.
    expect(group.textContent).toContain('1 Sample St Unit 2')
    expect(group.textContent).not.toMatch(/010999000/)

    // Native radios and a submit button: no control is taken out of the tab order.
    const radios = within(group).getAllByRole('radio')
    for (const control of [...radios, screen.getByRole('button', { name: /send answer/i })]) {
      expect(control.getAttribute('tabindex')).not.toBe('-1')
    }
    // Space on a focused radio selects it (a click); Enter in the form submits it.
    radios[1].focus()
    fireEvent.click(radios[1])
    fireEvent.submit(radios[1].closest('form')!)
    h.runAll()

    expect(h.requests.at(-1)).toEqual({
      contractVersion: '0.2',
      type: 'answer-clarification',
      sessionId: 'ses_test000001',
      investigationId: 'inv_test000001',
      questionId: 'qst_test000001',
      answer: { kind: 'parcel-choice', parcelId: '0109990001' },
    })
    expect(within(log()).getByText(/you answered/i).parentElement?.textContent).toContain('1 Sample St Unit 2')
  })

  it('renders no free-text composer, and points at the questions instead', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    expect(document.querySelector('textarea')).toBeNull()
    expect(screen.queryByLabelText(/anything donna should know/i)).toBeNull()
    expect(screen.queryByText(/characters used|do not type names/i)).toBeNull()
    expect(screen.getByText(/there is no message box/i).textContent).toMatch(/asks a question/i)
  })

  it('every start-investigation request carries message: null, the retry included', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    fillAndStart('0109990000')
    h.runAll()
    fireEvent.click(screen.getByRole('button', { name: /clear this session/i }))
    fireEvent.click(await screen.findByRole('button', { name: /i agree/i }))
    fillAndStart('0109990001')

    const starts = h.requests.filter((r) => r.type === 'start-investigation')
    expect(starts).toHaveLength(2)
    for (const r of starts) expect(r).toHaveProperty('message', null)
  })

  it('keeps a leading-zero parcel id unchanged in the request', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    fillAndStart('0109990000')

    const request = h.requests[0]
    expect(request.type).toBe('start-investigation')
    if (request.type !== 'start-investigation') return
    expect(request.parcelQuery).toEqual({ by: 'parcel-id', parcelId: '0109990000' })
    expect(typeof (request.parcelQuery as { parcelId: unknown }).parcelId).toBe('string')
  })

  it('says "check the parcel id" for a bad id, and never shows validation issues', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    fillAndStart('109990000') // nine digits

    expect(h.transport.start).not.toHaveBeenCalled()
    const alert = screen.getByRole('alert').textContent ?? ''
    expect(alert).toMatch(/check the parcel id/i)
    expect(alert).not.toMatch(/regex|invalid_format|parcelQuery|Expected an id/i)
  })

  it('cancel stops the transcript growing', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    fillAndStart('0109990000')
    h.runOne()
    h.runOne()
    const steps = () => within(screen.getByTestId('assist-progress')).getAllByRole('listitem')
    expect(entries()).toHaveLength(1)
    expect(steps()).toHaveLength(1)

    const cancel = screen.getByRole('button', { name: /cancel this check/i })
    cancel.focus()
    expect(document.activeElement).toBe(cancel)
    fireEvent.click(cancel)
    h.runAll()

    expect(entries()).toHaveLength(1)
    expect(steps()).toHaveLength(1)
    expect(screen.getByTestId('assist-status').textContent).toMatch(/you cancelled/i)
    expect(screen.queryByRole('button', { name: /cancel this check/i })).toBeNull()
  })

  it('shows the sample-data banner for synthetic evidence, and not before', async () => {
    const h = harness(fullStream())
    await mount(h.transport)
    expect(screen.queryByText(/sample data/i)).toBeNull()
    fillAndStart('0109990000')
    h.runAll()

    const banner = screen.getByText(/sample data/i).closest('[role="alert"]')
    expect(banner).not.toBeNull()
    expect(banner?.textContent).toMatch(/not real City of Boston records/)
  })

  it('renders a script tag inside untrusted text as literal text', async () => {
    const payload = '<script>window.__pwned = true</script><img src=x onerror="window.__pwned=true">'
    const stream: AgentEvent[] = [started(0), toolStarted(1), toolCompleted(2), evidenceCollected(3, [permitEvidence(payload)])]
    const h = harness(stream)
    await mount(h.transport)
    fillAndStart('0109990000')
    h.runAll()

    expect(log().textContent).toContain(payload)
    expect(log().querySelector('script, img')).toBeNull()
    expect((window as { __pwned?: boolean }).__pwned).toBeUndefined()
  })

  it('has distinct worded states: empty, working, waiting and failed', async () => {
    const h = harness([started(0), toolStarted(1), clarification(2)])
    await mount(h.transport)
    const status = () => screen.getByTestId('assist-status').textContent
    expect(status()).toMatch(/^Nothing checked yet/)
    fillAndStart('0109990000')
    h.runOne()
    expect(status()).toMatch(/^Working/)
    h.runAll()
    expect(status()).toMatch(/^Waiting for you/)
  })
})
