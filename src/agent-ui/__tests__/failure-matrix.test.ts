/**
 * The mock's whole failure matrix, and the real handler's non-stream replies,
 * through httpTransport over a fake fetch. No socket is opened: see
 * ./support/mockServer.ts.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type AgentEvent } from '../../../shared/contracts'
import { httpTransport } from '../httpTransport'
import type { ServerError, TransportErrorCode, TransportHandlers, TransportSession } from '../transport'
import { mockFetch, SCENARIOS, type ScenarioName } from './support/mockServer'
import { fullStream, started, verifiedResult } from './support/events'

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

function run(fetch: typeof globalThis.fetch, inactivityMs: number | null = null) {
  const events: AgentEvent[] = []
  const errors: { code: TransportErrorCode; server?: ServerError }[] = []
  let closes = 0
  const handlers: TransportHandlers = {
    onEvent: (e) => events.push(e),
    onProtocolError: (code, server) => errors.push({ code, server }),
    onClose: () => closes++,
  }
  const session: TransportSession = httpTransport({ baseUrl: '/api/agent', fetch, inactivityMs }).start(START, handlers)
  return { session, events, errors, closes: () => closes, types: () => events.map((e) => e.type) }
}

function scenario(name: ScenarioName, inactivityMs: number | null = null) {
  const mock = mockFetch(name)
  return { ...run(mock.fetch, inactivityMs), requests: mock.requests }
}

function respond(response: () => Response) {
  return (async () => response()) as typeof fetch
}

const ndjson = (text: string, contentType: string | null = 'application/x-ndjson') =>
  new Response(text, { status: 200, headers: contentType === null ? {} : { 'Content-Type': contentType } })

describe('the mock failure matrix, through httpTransport', () => {
  it('covers every scenario the mock serves', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(
      [
        'above-range',
        'clarification',
        'hang',
        'insufficient-sales',
        'malformed',
        'not-found',
        'oversized',
        'rejection',
        'sequence-gap',
        'server-error',
        'tool-failure',
        'unresolved-year',
        'version-mismatch',
      ].sort(),
    )
  })

  it('above-range: the whole stream, ending in verified-result', async () => {
    const r = scenario('above-range')
    await r.session.closed
    expect(r.types().at(-1)).toBe('verified-result')
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(r.errors).toEqual([])
  })

  it('malformed: stops at the broken line with invalid-json, and nothing after it arrives', async () => {
    const r = scenario('malformed')
    await r.session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2])
    expect(r.errors).toEqual([{ code: 'invalid-json', server: undefined }])
    expect(r.closes()).toBe(1)
  })

  it('version-mismatch: stops with unsupported-contract-version', async () => {
    const r = scenario('version-mismatch')
    await r.session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0])
    expect(r.errors.map((e) => e.code)).toEqual(['unsupported-contract-version'])
  })

  it('sequence-gap: stops as desynchronised before the out-of-order event', async () => {
    const r = scenario('sequence-gap')
    await r.session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1])
    expect(r.errors.map((e) => e.code)).toEqual(['desynchronised'])
  })

  it('oversized: refuses the line over the contract cap', async () => {
    const r = scenario('oversized')
    await r.session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0])
    expect(r.errors.map((e) => e.code)).toEqual(['payload-too-large'])
  })

  it('hang: headers then silence ends with inactivity-timeout', async () => {
    const r = scenario('hang', 25)
    await r.session.closed
    expect(r.events).toEqual([])
    expect(r.errors.map((e) => e.code)).toEqual(['inactivity-timeout'])
  })

  it('server-error: carries the ApiErrorResponse code and retryability, nothing else', async () => {
    const r = scenario('server-error')
    await r.session.closed
    expect(r.errors).toEqual([{ code: 'server-error', server: { code: 'internal-error', retryable: true } }])
  })

  it('rejection: a partial-result withholding every claim, then the body closes; ended, not an error', async () => {
    const r = scenario('rejection')
    await r.session.closed
    const last = r.events.at(-1)
    expect(last?.type).toBe('partial-result')
    if (last?.type !== 'partial-result') return
    expect(last.claims).toEqual([])
    expect(last.verification).toBeNull()
    expect(last.incomplete).toEqual({ reasons: ['claims-withheld'], withheldClaimCount: 4 })
    expect(r.types()).not.toContain('verified-result')
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })

  it('tool-failure: investigation-failed is a terminal event, not a transport error', async () => {
    const r = scenario('tool-failure')
    await r.session.closed
    expect(r.types().at(-1)).toBe('investigation-failed')
    expect(r.errors).toEqual([])
  })

  it('clarification: waits on the question, then the answer continues the same sequence', async () => {
    const r = scenario('clarification')
    await expect.poll(() => r.types().at(-1)).toBe('clarification-required')
    expect(r.closes()).toBe(0)
    const q = r.events.at(-1)
    if (q?.type !== 'clarification-required') throw new Error('no question')
    const answer = safeParseContract('ClientRequest', {
      contractVersion: '0.2',
      type: 'answer-clarification',
      sessionId: q.sessionId,
      investigationId: q.investigationId,
      questionId: q.question.questionId,
      answer: { kind: 'parcel-choice', parcelId: q.candidates[0].parcelId },
    })
    if (!answer.ok || answer.value.type !== 'answer-clarification') throw new Error('bad answer')
    r.session.answer(answer.value)
    await r.session.closed
    expect(r.types().at(-1)).toBe('verified-result')
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2, 3])
    expect(r.errors).toEqual([])
    expect(r.requests.map((x) => x.type)).toEqual(['start-investigation', 'answer-clarification'])
  })

  it.each(['not-found', 'insufficient-sales', 'unresolved-year'] as const)(
    '%s: a verified result that says what was not established',
    async (name) => {
      const r = scenario(name)
      await r.session.closed
      expect(r.types()).toEqual(['investigation-started', 'verification-started', 'verified-result'])
      expect(r.errors).toEqual([])
    },
  )

  it('every start-investigation request carries message: null', async () => {
    const r = scenario('above-range')
    await r.session.closed
    expect(r.requests[0]).toMatchObject({ type: 'start-investigation', message: null })
  })
})

describe('what the real handler does that the mock did not', () => {
  it('a 204 means no stream: the session ends quietly, with no error', async () => {
    const r = run(respond(() => new Response(null, { status: 204 })))
    await r.session.closed
    expect(r.events).toEqual([])
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })

  it('a 200 with no content-type is refused as invalid-schema, and nothing in it is delivered', async () => {
    const text = fullStream().map((e) => JSON.stringify(e)).join('\n') + '\n'
    const r = run(respond(() => ndjson(text, null)))
    await r.session.closed
    expect(r.events).toEqual([])
    expect(r.errors.map((e) => e.code)).toEqual(['invalid-schema'])
  })

  it('a 200 with the wrong content-type is refused as invalid-schema', async () => {
    const text = fullStream().map((e) => JSON.stringify(e)).join('\n') + '\n'
    const r = run(respond(() => ndjson(text, 'text/html; charset=utf-8')))
    await r.session.closed
    expect(r.events).toEqual([])
    expect(r.errors.map((e) => e.code)).toEqual(['invalid-schema'])
  })

  it('accepts application/x-ndjson with parameters, in any case', async () => {
    const text = fullStream().map((e) => JSON.stringify(e)).join('\n') + '\n'
    const r = run(respond(() => ndjson(text, 'Application/X-NDJSON; charset=utf-8')))
    await r.session.closed
    expect(r.errors).toEqual([])
    expect(r.types().at(-1)).toBe('verified-result')
  })

  it('a 405 with Allow: POST maps to its ApiErrorResponse code', async () => {
    const body = { contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'invalid-schema', retryable: false } }
    const r = run(respond(() => new Response(JSON.stringify(body), { status: 405, headers: { 'Content-Type': 'application/json', Allow: 'POST' } })))
    await r.session.closed
    expect(r.errors).toEqual([{ code: 'server-error', server: { code: 'invalid-schema', retryable: false } }])
  })

  it('a 415 (the handler refusing a request content-type) maps to invalid-json', async () => {
    const body = { contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'invalid-json', retryable: false } }
    const r = run(respond(() => new Response(JSON.stringify(body), { status: 415, headers: { 'Content-Type': 'application/json' } })))
    await r.session.closed
    expect(r.errors).toEqual([{ code: 'server-error', server: { code: 'invalid-json', retryable: false } }])
  })

  it('an error status with an unreadable body is still a server-error, with no detail', async () => {
    const r = run(respond(() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })))
    await r.session.closed
    expect(r.errors).toEqual([{ code: 'server-error', server: undefined }])
  })

  it('nothing after a terminal event is delivered: not another event, not a broken line', async () => {
    const after = [started(8), '{"broken', verifiedResult(9)].map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
    const text = [...fullStream().map((e) => JSON.stringify(e)), ...after].join('\n') + '\n'
    const r = run(respond(() => ndjson(text)))
    await r.session.closed
    expect(r.events.map((e) => e.sequence)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })

  it('a body that closes without a terminal event ends the session, with no error', async () => {
    const text = fullStream().slice(0, 4).map((e) => JSON.stringify(e)).join('\n') + '\n'
    const r = run(respond(() => ndjson(text)))
    await r.session.closed
    expect(r.events).toHaveLength(4)
    expect(r.errors).toEqual([])
    expect(r.closes()).toBe(1)
  })
})
