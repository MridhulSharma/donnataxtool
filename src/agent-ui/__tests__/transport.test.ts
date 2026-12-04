/**
 * The wire seam. Driven by recordedTransport and by httpTransport over a fake
 * fetch: no test here touches the real network or a real timer it cannot
 * control.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LIMITS, safeParseContract, type AgentEvent } from '../../../shared/contracts'
import { httpTransport } from '../httpTransport'
import { recordedTransport, type Tick } from '../recordedTransport'
import type { TransportErrorCode, TransportHandlers } from '../transport'
import { cancelled, clarification, fullStream, rawEvent, started, toolStarted } from './support/events'

const START = (() => {
  const parsed = safeParseContract('ClientRequest', {
    contractVersion: '0.2',
    type: 'start-investigation',
    sessionId: null,
    requestedFiscalYear: 2026,
    parcelQuery: { by: 'parcel-id', parcelId: '0109990000' },
    message: null,
  })
  if (!parsed.ok || parsed.value.type !== 'start-investigation') throw new Error('bad test request')
  return parsed.value
})()

const ANSWER = (() => {
  const parsed = safeParseContract('ClientRequest', {
    contractVersion: '0.2',
    type: 'answer-clarification',
    sessionId: 'ses_test000001',
    investigationId: 'inv_test000001',
    questionId: 'qst_test000001',
    answer: { kind: 'parcel-choice', parcelId: '0109990000' },
  })
  if (!parsed.ok || parsed.value.type !== 'answer-clarification') throw new Error('bad test request')
  return parsed.value
})()

/** Records every handler call, with its arguments, so a test can inspect all of it. */
function recorder() {
  const calls: { handler: keyof TransportHandlers; args: unknown[] }[] = []
  const events: AgentEvent[] = []
  const errors: TransportErrorCode[] = []
  let closes = 0
  const handlers: TransportHandlers = {
    onEvent: (e) => {
      calls.push({ handler: 'onEvent', args: [e] })
      events.push(e)
    },
    onProtocolError: (code, ...rest) => {
      calls.push({ handler: 'onProtocolError', args: [code, ...rest] })
      errors.push(code)
    },
    onClose: () => {
      calls.push({ handler: 'onClose', args: [] })
      closes++
    },
  }
  return { handlers, calls, events, errors, closes: () => closes }
}

/** A tick that queues steps; the test runs them explicitly. */
function manualTick() {
  const queue: (() => void)[] = []
  const tick: Tick = (step) => void queue.push(step)
  const runAll = () => {
    while (queue.length) queue.shift()!()
  }
  const runOne = () => queue.shift()?.()
  return { tick, runAll, runOne }
}

const line = (value: unknown) => JSON.stringify(value)

describe('recordedTransport', () => {
  it('delivers every event of a clean stream in order, then closes', async () => {
    const r = recorder()
    const t = manualTick()
    const session = recordedTransport(fullStream(), t.tick).start(START, r.handlers)
    t.runAll()
    await session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })

  it('a malformed line raises invalid-json and stops the session', async () => {
    const r = recorder()
    const t = manualTick()
    const script = [line(started(0)), '{"contractVersion":"0.2","type":"tool-', line(toolStarted(1))]
    const session = recordedTransport(script, t.tick).start(START, r.handlers)
    t.runAll()
    await session.closed
    expect(r.events).toHaveLength(1)
    expect(r.errors).toEqual(['invalid-json'])
    expect(r.closes()).toBe(1)
  })

  it('a 0.1 event raises unsupported-contract-version', async () => {
    const r = recorder()
    const t = manualTick()
    const old = { ...rawEvent(1, 'tool-started', { toolCallId: 'call_test000001', tool: 'lookupParcel' }), contractVersion: '0.1' }
    recordedTransport([started(0), line(old)], t.tick).start(START, r.handlers)
    t.runAll()
    expect(r.errors).toEqual(['unsupported-contract-version'])
    expect(r.events).toHaveLength(1)
  })

  it('a sequence gap ends the session as desynchronised and delivers nothing after it', async () => {
    const r = recorder()
    const t = manualTick()
    const [e0, e1, , e3, e4] = fullStream()
    const session = recordedTransport([e0, e1, e3, e4], t.tick).start(START, r.handlers)
    t.runAll()
    await session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1])
    expect(r.errors).toEqual(['desynchronised'])
  })

  it('an oversized line raises payload-too-large', () => {
    const r = recorder()
    const t = manualTick()
    const huge = line({ ...rawEvent(1, 'tool-started'), padding: 'x'.repeat(LIMITS.messageBytes) })
    recordedTransport([started(0), huge], t.tick).start(START, r.handlers)
    t.runAll()
    expect(r.errors).toEqual(['payload-too-large'])
  })

  it('cancel() prevents any further onEvent call', async () => {
    const r = recorder()
    const t = manualTick()
    const session = recordedTransport(fullStream(), t.tick).start(START, r.handlers)
    t.runOne()
    t.runOne()
    session.cancel()
    t.runAll()
    await session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1])
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })

  it('stays open after a clarification and resumes on answer', async () => {
    const r = recorder()
    const t = manualTick()
    const transport = recordedTransport([started(0), toolStarted(1), clarification(2)], t.tick, {
      afterAnswer: [cancelled(3)],
    })
    const session = transport.start(START, r.handlers)
    t.runAll()
    expect(r.closes()).toBe(0)
    session.answer(ANSWER)
    t.runAll()
    await session.closed
    expect(r.events.map((e) => e.type)).toEqual([
      'investigation-started',
      'tool-started',
      'clarification-required',
      'investigation-cancelled',
    ])
  })

  it('never passes validation issues to a handler', () => {
    const r = recorder()
    const t = manualTick()
    // Unknown keys and a bad value: a schema failure that would produce issues.
    const bad = line({ ...rawEvent(1, 'tool-started', { toolCallId: 'nope', tool: 'rm -rf' }), secret: 'sk-live-123' })
    recordedTransport([started(0), bad], t.tick).start(START, r.handlers)
    t.runAll()
    expect(r.errors).toEqual(['invalid-schema'])
    const passed = JSON.stringify(r.calls.filter((c) => c.handler !== 'onEvent'))
    expect(passed).not.toMatch(/issues|path|message|unrecognized|secret|sk-live/i)
  })
})

describe('httpTransport over a fake fetch', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A Response whose body yields the given chunks, then optionally stays open. */
  function ndjson(chunks: string[], { hang = false } = {}): Response {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c))
        if (!hang) controller.close()
      },
    })
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } })
  }

  it('POSTs the request as JSON with no credentials, and reassembles lines split across chunks', async () => {
    const r = recorder()
    const text = fullStream().map(line).join('\n') + '\n'
    const fetch = vi.fn(async () => ndjson([text.slice(0, 37), text.slice(37, 900), text.slice(900)]))
    const session = httpTransport({ baseUrl: '/api/agent', fetch, inactivityMs: null }).start(START, r.handlers)
    await session.closed

    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(r.errors).toEqual([])
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/agent')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('omit')
    expect(JSON.parse(String(init.body))).toEqual(START)
    const headers = new Headers(init.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect([...headers.keys()].some((k) => /auth|key|token/i.test(k))).toBe(false)
  })

  it('a server error body is read as an ApiErrorResponse and nothing else', async () => {
    const r = recorder()
    const body = { contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'internal-error', retryable: true } }
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 500 }))
    const session = httpTransport({ fetch, inactivityMs: null }).start(START, r.handlers)
    await session.closed
    expect(r.errors).toEqual(['server-error'])
    expect(r.calls.find((c) => c.handler === 'onProtocolError')?.args[1]).toEqual({ code: 'internal-error', retryable: true })
  })

  it('a stream that goes silent ends with inactivity-timeout', async () => {
    vi.useFakeTimers()
    const r = recorder()
    const fetch = vi.fn(async () => ndjson([line(started(0)) + '\n'], { hang: true }))
    const session = httpTransport({ fetch, inactivityMs: 1000 }).start(START, r.handlers)
    await vi.advanceTimersByTimeAsync(999)
    expect(r.errors).toEqual([])
    await vi.advanceTimersByTimeAsync(2)
    await session.closed
    expect(r.events).toHaveLength(1)
    expect(r.errors).toEqual(['inactivity-timeout'])
  })

  it('a line longer than the contract cap is refused without waiting for its end', async () => {
    const r = recorder()
    const fetch = vi.fn(async () => ndjson([line(started(0)) + '\n', 'x'.repeat(LIMITS.messageBytes + 1)], { hang: true }))
    const session = httpTransport({ fetch, inactivityMs: null }).start(START, r.handlers)
    await session.closed
    expect(r.errors).toEqual(['payload-too-large'])
  })

  it('cancel aborts the request and nothing is delivered afterwards', async () => {
    const r = recorder()
    let signal: AbortSignal | undefined
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      signal ??= init?.signal ?? undefined // the first call: the investigation itself
      return ndjson([line(started(0)) + '\n'], { hang: true })
    })
    const session = httpTransport({ fetch, inactivityMs: null }).start(START, r.handlers)
    await vi.waitFor(() => expect(r.events).toHaveLength(1))
    session.cancel()
    await session.closed
    expect(signal?.aborted).toBe(true)
    expect(r.errors).toEqual([])
    // The backend is told too, once, with the ids from investigation-started.
    const sent = fetch.mock.calls.slice(1).map(([, init]) => JSON.parse(String(init?.body)))
    expect(sent).toEqual([
      { contractVersion: '0.2', type: 'cancel-investigation', sessionId: 'ses_test000001', investigationId: 'inv_test000001' },
    ])
    expect(r.closes()).toBe(1)
  })
})
