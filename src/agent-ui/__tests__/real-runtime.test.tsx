/**
 * @vitest-environment happy-dom
 *
 * The happy path, against what the REAL offline runtime sent. The capture in
 * ./real-runtime-capture.json was recorded from `npm run dev:agent:demo`
 * (server/main.ts --synthetic-demo) and is replayed here byte for byte by a
 * fake fetch, which also checks that every request the client sends is the one
 * the runtime received. Nothing here touches the network.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { TERMINAL_EVENTS, safeParseContract, type AgentEvent } from '../../../shared/contracts'
import { AssistPage } from '../AssistPage'
import { httpTransport } from '../httpTransport'
import type { TransportErrorCode } from '../transport'
import capture from './real-runtime-capture.json'

interface Exchange {
  request: unknown
  status: number
  contentType: string | null
  body: string
}
const EXCHANGES = capture.exchanges as Exchange[]

/** Every event the runtime sent, across all of its responses, in order. */
const RECORDED: AgentEvent[] = EXCHANGES.flatMap((x) =>
  x.body
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const parsed = safeParseContract('AgentEvent', JSON.parse(l))
      if (!parsed.ok) throw new Error(`capture line does not parse: ${parsed.code}`)
      return parsed.value
    }),
)

/**
 * Replays the capture: the n-th request gets the n-th recorded response, split
 * across chunks at awkward places. A request that differs from the recorded
 * one is noted, and answered with a 400 so the run cannot pass by accident.
 */
function replay() {
  const sent: unknown[] = []
  const mismatches: string[] = []
  const fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body: unknown = JSON.parse(String(init?.body))
    const x = EXCHANGES[sent.length]
    sent.push(body)
    if (!x || JSON.stringify(body) !== JSON.stringify(x.request)) {
      mismatches.push(JSON.stringify(body))
      return new Response('{}', { status: 400 })
    }
    const bytes = new TextEncoder().encode(x.body)
    const cuts = [0, 7, Math.floor(bytes.length / 2), bytes.length - 3, bytes.length]
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 1; i < cuts.length; i++) controller.enqueue(bytes.slice(cuts[i - 1], cuts[i]))
        controller.close()
      },
    })
    return new Response(stream, { status: x.status, headers: x.contentType ? { 'Content-Type': x.contentType } : {} })
  }) as typeof globalThis.fetch
  return { fetch, sent, mismatches }
}

/**
 * Runs a step and lets the fake network answer inside act(). In this test
 * environment React does not flush a state update made outside act(), and
 * the replayed responses arrive on later microtasks.
 */
const settle = (step: () => void) =>
  act(async () => {
    step()
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

describe('the recorded capture', () => {
  it('is a complete investigation from the real runtime: started, questions, tools, a terminal event', () => {
    expect(capture.capture.source).toMatch(/dev:agent:demo/)
    expect(EXCHANGES.every((x) => x.status === 200 && x.contentType === 'application/x-ndjson')).toBe(true)
    expect(RECORDED.map((e) => e.sequence)).toEqual(RECORDED.map((_, i) => i))
    expect(RECORDED[0].type).toBe('investigation-started')
    expect(TERMINAL_EVENTS).toContain(RECORDED.at(-1)!.type)
    expect(RECORDED.filter((e) => e.type === 'clarification-required')).toHaveLength(EXCHANGES.length - 1)
  })
})

describe('httpTransport against the recorded real stream', () => {
  it('parses every event, in order, through each question, to the terminal event', async () => {
    const r = replay()
    const events: AgentEvent[] = []
    const errors: TransportErrorCode[] = []
    let closes = 0
    const start = EXCHANGES[0].request
    const parsedStart = safeParseContract('ClientRequest', start)
    if (!parsedStart.ok || parsedStart.value.type !== 'start-investigation') throw new Error('capture start is not a start')
    const session = httpTransport({ baseUrl: '/api/agent', fetch: r.fetch, inactivityMs: null }).start(parsedStart.value, {
      onEvent: (e) => events.push(e),
      onProtocolError: (code) => errors.push(code),
      onClose: () => closes++,
    })
    for (const x of EXCHANGES.slice(1)) {
      await expect.poll(() => events.at(-1)?.type).toBe('clarification-required')
      const answer = safeParseContract('ClientRequest', x.request)
      if (!answer.ok || answer.value.type !== 'answer-clarification') throw new Error('capture answer is not an answer')
      const before = events.length
      session.answer(answer.value)
      await expect.poll(() => events.length).toBeGreaterThan(before)
    }
    await session.closed

    expect(r.mismatches).toEqual([])
    expect(events.map((e) => e.type)).toEqual(RECORDED.map((e) => e.type))
    expect(events.at(-1)!.type).toBe('verified-result')
    expect(errors).toEqual([])
    expect(closes).toBe(1)
    expect(r.sent[0]).toMatchObject({ type: 'start-investigation', message: null })
  })
})

describe('#/assist against the recorded real stream', () => {
  beforeAll(async () => {
    window.scrollTo = () => undefined
    await import('../AssistBody')
  }, 30_000)
  beforeAll(() => {
    // The capture asks about FY2027; on this date the form offers FY2027 and FY2026.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${capture.capture.capturedOn}T15:00:00Z`))
  })
  afterAll(() => vi.useRealTimers())
  afterEach(cleanup)

  it('the homeowner runs the whole check: the requests match the recording and the result is shown', async () => {
    const r = replay()
    const transport = httpTransport({ fetch: r.fetch, inactivityMs: null })
    render(<AssistPage transport={transport} />)
    fireEvent.click(await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 }))
    await screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })

    fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: capture.capture.parcelId } })
    fireEvent.change(screen.getByLabelText(/fiscal year on your tax bill/i), { target: { value: '2027' } })
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /start the check/i })))
    expect(screen.getByTestId('assist-status').textContent).toMatch(/^Waiting for you/)

    // confirm-parcel
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /^yes$/i })))
    // confirm-fiscal-year
    const year = screen.getByRole('combobox', { name: /which fiscal year is printed on your tax bill/i })
    fireEvent.change(year, { target: { value: '2027' } })
    await settle(() => fireEvent.click(screen.getByRole('button', { name: /send answer/i })))

    await waitFor(() => expect(screen.getByTestId('assist-status').textContent).toMatch(/^Finished: 2 statements checked and confirmed/))
    expect(r.mismatches).toEqual([])
    expect(r.sent).toHaveLength(EXCHANGES.length)

    // Rendered in order: the transcript's entries follow the event sequence.
    const keys = within(screen.getByRole('log'))
      .getAllByRole('listitem')
      .map((li) => li.getAttribute('data-entry'))
      .filter((k): k is string => k !== null)
    const sequences = keys.filter((k) => k.startsWith('event-')).map((k) => Number(k.slice(6)))
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b))

    const dossier = screen.getByTestId('dossier')
    expect(within(dossier).getAllByRole('listitem', { hidden: false }).length).toBeGreaterThanOrEqual(2)
    expect(within(dossier).getByRole('link', { name: /see what a reviewer sees/i }).getAttribute('href')).toBe('#/review')
    expect(screen.getByRole('alert').textContent).toMatch(/sample data/i)
    // Nothing is still running.
    expect(screen.queryByRole('button', { name: /cancel this check/i })).toBeNull()
  })
})
