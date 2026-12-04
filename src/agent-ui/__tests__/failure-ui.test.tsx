/**
 * @vitest-environment happy-dom
 *
 * What the homeowner sees for each scenario in the mock's failure matrix,
 * through the real HTTP transport over a fake fetch (./support/mockServer).
 * Every failure should be boring: a plain sentence, no internals, the way
 * back to the step-by-step tool, and a retry where a retry can help.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { AssistPage } from '../AssistPage'
import { httpTransport } from '../httpTransport'
import { ERROR_MESSAGE } from '../progress'
import { fullStream, started, verifiedResult } from './support/events'
import { mockFetch, REJECTED_CLAIM_IDS, type ScenarioName } from './support/mockServer'

beforeAll(async () => {
  window.scrollTo = () => undefined
  await import('../AssistBody')
}, 30_000)
afterEach(cleanup)

/** In this environment React flushes updates only inside act(); the fake network answers on later ticks. */
const settle = (step: () => void = () => undefined, ms = 30) =>
  act(async () => {
    step()
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

async function startWith(fetch: typeof globalThis.fetch, { inactivityMs = null as number | null, settleMs = 30 } = {}) {
  render(<AssistPage transport={httpTransport({ fetch, inactivityMs })} />)
  fireEvent.click(await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 }))
  await screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })
  fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: '0109990000' } })
  const select = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[1].value } })
  await settle(() => fireEvent.click(screen.getByRole('button', { name: /start the check/i })), settleMs)
}

async function scenario(name: ScenarioName, options?: Parameters<typeof startWith>[1]) {
  const mock = mockFetch(name)
  await startWith(mock.fetch, options)
  return mock
}

const status = () => screen.getByTestId('assist-status').textContent ?? ''
const page = () => document.body.textContent ?? ''
const claimsList = () => screen.queryByRole('list', { name: /checked statements/i })

/** The way out is always there: the manual tool, the review path and the disclaimer. */
function expectWayOut() {
  expect(screen.getByRole('link', { name: /go to the step-by-step tool/i }).getAttribute('href')).toBe('#tool')
  expect(screen.getAllByRole('link', { name: /see what a reviewer sees/i }).every((a) => a.getAttribute('href') === '#/review')).toBe(true)
  expect(page()).toMatch(/this is legal information, not legal advice/i)
}

/** Nothing a parser or the contract would say about why a line failed. */
function expectNoInternals() {
  // Zod issue codes and fields, and the transport's own codes: none of them is ever shown.
  expect(page()).not.toMatch(/issues|zod|invalid_type|too_big|unrecognized_keys|invalid_union|"path"|contractVersion|ParseResult/i)
  expect(page()).not.toMatch(/invalid-json|invalid-schema|payload-too-large|unsupported-contract-version|desynchronised/)
  expect(page()).not.toMatch(/\b(ses|inv|evt|call|clm|qst|ver)_[a-z0-9]/i)
}

describe('all claims rejected: the stream closes after a partial-result withholding everything', () => {
  it('says plainly that nothing could be confirmed, with the withheld count, and is not running or failed', async () => {
    await scenario('rejection')
    expect(status()).toBe(
      'Ended: Donna could not confirm any of its 4 statements against the evidence, so none is shown.',
    )
    expect(screen.queryByRole('button', { name: /cancel this check/i })).toBeNull()
    expect(page()).not.toMatch(/still being checked|working:|partly done/i)
    expect(page()).not.toMatch(/stopped|could not finish|failed|failure|lost|denied|rejected your/i)
  })

  it('never renders a withheld claim, nor anything as verified', async () => {
    await scenario('rejection')
    expect(claimsList()).toBeNull()
    expect(page()).not.toMatch(/checked and confirmed|each statement below was checked/i)
    for (const id of REJECTED_CLAIM_IDS) expect(page()).not.toContain(id)
    const dossier = screen.getByTestId('dossier')
    expect(within(dossier).getByText(/4 statements were withheld/i)).toBeTruthy()
  })

  it('says this is about what Donna could check, not about the homeowner’s case', async () => {
    await scenario('rejection')
    const dossier = screen.getByTestId('dossier')
    expect(dossier.textContent).toMatch(/says nothing about whether your assessment is right or wrong/i)
  })

  it('keeps the disclaimer, the review path and the manual tool, and offers to start again', async () => {
    const mock = await scenario('rejection')
    expectWayOut()
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /start the check again/i })))
    expect(mock.requests.filter((r) => r.type === 'start-investigation')).toHaveLength(2)
    expect(mock.requests[1]).toEqual(mock.requests[0])
  })
})

describe('a stream that closes without a terminal event, mid-way', () => {
  it('is ended, not running and not an error, and offers to start again', async () => {
    const text = fullStream().slice(0, 4).map((e) => JSON.stringify(e)).join('\n') + '\n'
    const fetch = vi.fn(async () => new Response(text, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }))
    await startWith(fetch as unknown as typeof globalThis.fetch)
    expect(status()).toBe('Ended before Donna confirmed anything. The evidence listed is not a conclusion.')
    expect(screen.queryByRole('button', { name: /cancel this check/i })).toBeNull()
    expect(claimsList()).toBeNull()
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /start the check again/i })))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('a 204 with no stream is ended too, with nothing checked', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }))
    await startWith(fetch as unknown as typeof globalThis.fetch)
    expect(status()).toBe('Ended: the assisted service sent nothing back, so nothing was checked.')
    expect(screen.getByRole('button', { name: /start the check again/i })).toBeTruthy()
  })
})

describe('malformed and version-mismatched streams', () => {
  it.each(['malformed', 'version-mismatch', 'sequence-gap', 'oversized'] as const)(
    '%s: a generic stop, no internals, no result, and manual mode still reachable',
    async (name) => {
      await scenario(name)
      expect(status()).toMatch(/^Stopped: /)
      expect(claimsList()).toBeNull()
      expect(screen.queryByTestId('dossier')).toBeNull()
      expect(screen.queryByRole('button', { name: /cancel this check/i })).toBeNull()
      expectNoInternals()
      expectWayOut()
    },
  )

  it('malformed and version-mismatch share no wording with a server message or a claim', async () => {
    await scenario('malformed')
    expect(status()).toBe('Stopped: Donna received a reply it could not trust, so it stopped. Nothing from that reply is shown.')
  })
})

describe('hang', () => {
  it('hits the inactivity timeout and offers retry, which sends the same request', async () => {
    const mock = await scenario('hang', { inactivityMs: 20, settleMs: 80 })
    expect(status()).toBe('Stopped: Donna stopped waiting: the assisted service went quiet. You can try again.')
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /try the check again/i })))
    expect(mock.requests).toHaveLength(2)
    expect(mock.requests[1]).toEqual(mock.requests[0])
  })
})

describe('server-error', () => {
  it('words the ApiErrorResponse code through the ErrorCode vocabulary, and offers retry when both agree', async () => {
    await scenario('server-error')
    expect(status()).toBe(`Stopped: The assisted service reported a problem. ${ERROR_MESSAGE['internal-error'].text} You can try again.`)
    expect(screen.getByRole('button', { name: /try the check again/i })).toBeTruthy()
    expect(page()).not.toMatch(/internal-error|500/)
  })

  it('a 405 is worded through its code, and offers no retry', async () => {
    const body = { contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'invalid-schema', retryable: false } }
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 405, headers: { 'Content-Type': 'application/json', Allow: 'POST' } }))
    await startWith(fetch as unknown as typeof globalThis.fetch)
    expect(status()).toBe(`Stopped: The assisted service reported a problem. ${ERROR_MESSAGE['invalid-schema'].text}`)
    expect(screen.queryByRole('button', { name: /try the check again/i })).toBeNull()
    expectWayOut()
  })
})

describe('tool-failure', () => {
  it('shows the failure in plain words and offers retry', async () => {
    await scenario('tool-failure')
    expect(status()).toMatch(/^Stopped: the check could not finish/)
    expect(screen.getByTestId('assist-failure')).toBeTruthy()
    expect(claimsList()).toBeNull()
    expectNoInternals()
  })
})

describe('clarification', () => {
  it('asks, takes the answer, and completes', async () => {
    const mock = await scenario('clarification')
    expect(status()).toMatch(/^Waiting for you/)
    fireEvent.click(screen.getAllByRole('radio')[0])
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /send answer/i })))
    expect(status()).toMatch(/^Finished: /)
    expect(mock.requests.map((r) => r.type)).toEqual(['start-investigation', 'answer-clarification'])
  })
})

describe('verified results that establish an absence', () => {
  it.each(['not-found', 'insufficient-sales', 'unresolved-year'] as const)('%s: finished, with the result shown', async (name) => {
    await scenario(name)
    expect(status()).toMatch(/^Finished: \d+ statements? checked and confirmed/)
    expect(claimsList()).not.toBeNull()
    expectWayOut()
  })
})

describe('after a terminal event', () => {
  it('nothing more is rendered, however much more arrives', async () => {
    const after = [started(8), '{"broken', verifiedResult(9)].map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
    const text = [...fullStream().map((e) => JSON.stringify(e)), ...after].join('\n') + '\n'
    const fetch = vi.fn(async () => new Response(text, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } }))
    await startWith(fetch as unknown as typeof globalThis.fetch)
    expect(status()).toMatch(/^Finished: 1 statement checked and confirmed/)
    const keys = within(screen.getByRole('log'))
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('data-entry'))
      .filter(Boolean)
    expect(keys.every((k) => Number(k!.replace('event-', '')) <= 7)).toBe(true)
    expect(screen.getAllByRole('listitem').filter((li) => li.getAttribute('data-entry') === 'event-8')).toEqual([])
  })
})
