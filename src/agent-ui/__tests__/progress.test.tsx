/**
 * @vitest-environment happy-dom
 *
 * The progress panel: vocabulary coverage, retry only when it can help, the
 * partial-result count, the cancelled state, and no internal id in the DOM.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ErrorCode, ToolName, type AgentEvent, type ClientRequest } from '../../../shared/contracts'
// The one place src/ reads a shared fixture: a test, outside the app's module
// graph, because the acceptance check is "the full f16 stream", not an imitation of it.
import { loadFixture } from '../../../shared/fixtures'
import { AssistPage } from '../AssistPage'
import { Progress } from '../components/Progress'
import { ERROR_MESSAGE, OUTCOME_RESULT, STEP_STATE, TOOL_ACTIVITY } from '../progress'
import { recordedTransport, type ScriptItem, type Tick } from '../recordedTransport'
import { initialState, reduceAll } from '../state'
import type { AgentTransport } from '../transport'
import {
  cancelled,
  parseEvent,
  partialResult,
  rawEvent,
  started,
  toolCompleted,
  toolStarted,
  verificationStarted,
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

/** Every id prefix the contracts issue (shared/contracts/primitives.ts, prefixedId). */
const INTERNAL_ID = /\b(ses|inv|call|ev|evt|clm|stm|qst|ver)_/

const OUTCOMES = ['success', 'insufficient-evidence', 'not-found', 'year-mismatch', 'invalid-input', 'unavailable', 'execution-error'] as const

function failedWith(sequence: number, code: string, retryable: boolean): AgentEvent {
  return parseEvent(rawEvent(sequence, 'investigation-failed', { error: { code, retryable } }))
}

function renderProgress(events: readonly AgentEvent[], onRetry = vi.fn()) {
  render(<Progress investigation={reduceAll(initialState(), events)} onRetry={onRetry} />)
  return { region: screen.getByTestId('assist-progress'), onRetry }
}

function harness(script: readonly ScriptItem[]) {
  const queue: (() => void)[] = []
  const tick: Tick = (step) => void queue.push(step)
  const inner = recordedTransport(script, tick)
  const requests: ClientRequest[] = []
  const transport: AgentTransport = {
    start: vi.fn((request, handlers) => {
      requests.push(request)
      return inner.start(request, handlers)
    }),
  }
  const runAll = () =>
    act(() => {
      while (queue.length) queue.shift()!()
    })
  return { transport, requests, runAll }
}

async function startCheck(transport: AgentTransport, parcelId: string) {
  render(<AssistPage transport={transport} />)
  fireEvent.click(await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 }))
  await screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })
  fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: parcelId } })
  const select = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[1].value } })
  fireEvent.click(screen.getByRole('button', { name: /start the check/i }))
}

describe('progress vocabulary', () => {
  it('every ErrorCode has a plain message that never shows the code', () => {
    expect(Object.keys(ERROR_MESSAGE).sort()).toEqual([...ErrorCode.options].sort())
    for (const code of ErrorCode.options) {
      const { text, retry } = ERROR_MESSAGE[code]
      expect(text.length).toBeGreaterThan(10)
      expect(text).not.toContain(code)
      expect(typeof retry).toBe('boolean')
    }
  })

  it('every tool and every outcome has words', () => {
    expect(Object.keys(TOOL_ACTIVITY).sort()).toEqual([...ToolName.options].sort())
    expect(Object.keys(OUTCOME_RESULT).sort()).toEqual([...OUTCOMES].sort())
    expect(Object.keys(STEP_STATE).sort()).toEqual(['running', ...OUTCOMES].sort())
    // A present key with an empty value would still render a blank step.
    for (const text of [...Object.values(TOOL_ACTIVITY), ...Object.values(OUTCOME_RESULT), ...Object.values(STEP_STATE)]) {
      expect(text.trim().length).toBeGreaterThan(0)
    }
  })

  /**
   * The tools the synthetic demo runtime actually fires, run against all five
   * demo parcels (start, confirm, to the end) on the A-08 registry. Every
   * contract tool is covered above; these are the ones a demo shows, so each
   * is rendered as a step here, running and finished.
   */
  it.each(['lookupParcel', 'valueBySales', 'assess', 'checkRecord', 'exemptionLeads'] as const)(
    'live tool %s renders a worded step, running and finished',
    (tool) => {
      const { region } = renderProgress([
        started(0),
        toolStarted(1, 'call_test000001', tool),
        toolCompleted(2, 'call_test000001', tool, 'success', []),
        toolStarted(3, 'call_test000002', tool),
      ])
      const sentences = within(region).getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)
      expect(sentences).toEqual([
        `Done: ${TOOL_ACTIVITY[tool]}. ${OUTCOME_RESULT.success}`,
        `In progress: ${TOOL_ACTIVITY[tool]}.`,
      ])
    },
  )
})

describe('progress panel', () => {
  it('grows a step per tool, each with a state word, in a polite live region', () => {
    const { region } = renderProgress([
      started(0),
      toolStarted(1),
      toolCompleted(2),
      toolStarted(3, 'call_test000002', 'valueBySales'),
    ])
    expect(region.getAttribute('aria-live')).toBe('polite')
    const steps = within(region).getAllByRole('listitem')
    // The sentence, without the aria-hidden icon beside it.
    expect(steps.map((s) => s.querySelector('p')?.textContent)).toEqual([
      `Done: ${TOOL_ACTIVITY.lookupParcel}. ${OUTCOME_RESULT.success}`,
      `In progress: ${TOOL_ACTIVITY.valueBySales}.`,
    ])
    // The spinner is decoration: hidden from assistive technology, its meaning carried by "In progress".
    const spinner = region.querySelector('.step-spinner')
    expect(spinner?.getAttribute('aria-hidden')).toBe('true')
  })

  it('shows that statements are being checked, with the count', () => {
    const { region } = renderProgress([started(0), toolStarted(1), toolCompleted(2), verificationStarted(3)])
    expect(region.textContent).toContain('In progress: Checking 1 statement against the evidence.')
  })

  it('partial-result announces how many statements are still being checked', () => {
    const { region } = renderProgress([started(0), toolStarted(1), toolCompleted(2), partialResult(3)])
    const partial = within(region).getByTestId('assist-partial')
    expect(partial.textContent).toContain('Only the statements shown are verified.')
    expect(partial.textContent).toContain('2 statements are still being checked and are not shown.')
  })

  it('a retryable failure offers retry, and the button calls back', () => {
    const { region, onRetry } = renderProgress([started(0), failedWith(1, 'source-unavailable', true)])
    expect(region.textContent).toContain(ERROR_MESSAGE['source-unavailable'].text)
    fireEvent.click(within(region).getByRole('button', { name: /try the check again/i }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('a non-retryable failure does not offer retry', () => {
    const { region } = renderProgress([started(0), failedWith(1, 'source-unavailable', false)])
    expect(region.textContent).toContain(ERROR_MESSAGE['source-unavailable'].text)
    expect(within(region).queryByRole('button')).toBeNull()
    expect(region.textContent).toMatch(/trying again will not help/i)
  })

  it('a retryable flag does not offer retry for a code a retry cannot fix', () => {
    const { region } = renderProgress([started(0), failedWith(1, 'invalid-parcel-id', true)])
    expect(within(region).queryByRole('button')).toBeNull()
  })

  it('cancellation is its own calm state, not a failure', () => {
    const { region } = renderProgress([started(0), toolStarted(1), cancelled(2)])
    const note = within(region).getByTestId('assist-cancelled')
    expect(note.textContent).toMatch(/^Cancelled\./)
    expect(note.textContent).toMatch(/nothing went wrong/i)
    expect(within(region).queryByTestId('assist-failure')).toBeNull()
    expect(within(region).queryByRole('button')).toBeNull()
  })
})

describe('progress in the page', () => {
  it('retry sends the same start request again', async () => {
    const h = harness([started(0), toolStarted(1), failedWith(2, 'timeout', true)])
    await startCheck(h.transport, '0109990000')
    h.runAll()

    fireEvent.click(screen.getByRole('button', { name: /try the check again/i }))
    expect(h.transport.start).toHaveBeenCalledTimes(2)
    expect(h.requests[1]).toEqual(h.requests[0])
  })

  it('renders the full f16 stream with no internal id anywhere in the DOM', async () => {
    const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream')
    const h = harness(stream)
    await startCheck(h.transport, '0109990000')
    h.runAll()

    // The stream was rendered to the end, so the check below is not vacuous.
    expect(screen.getByTestId('assist-status').textContent).toMatch(/^Finished/)
    const steps = within(screen.getByTestId('assist-progress')).getAllByRole('listitem')
    expect(steps.length).toBe(stream.filter((e) => e.type === 'tool-started').length + 1)
    // The fixture does carry tool call ids, the ids the step list is keyed by.
    expect(JSON.stringify(stream)).toMatch(/"call_/)

    // Text and markup both: an id in an attribute is as much a leak as one in a sentence.
    expect(document.body.textContent ?? '').not.toMatch(INTERNAL_ID)
    expect(document.body.innerHTML).not.toMatch(INTERNAL_ID)
  })
})
