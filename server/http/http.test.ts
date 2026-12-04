/**
 * A-06 HTTP transport: POST /api/agent with a scripted InvestigationHandler.
 * A real http.Server on an ephemeral loopback port; no A-07, no provider.
 */
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { safeParseContract, type AgentEvent, type ClientRequest } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
import type { EventSink, InvestigationHandler, InvestigationResponse, StreamCompletion } from '../agent/interfaces'
import { AGENT_PATH, DEV_HOST, DEV_PORT, encodeEventLine, startAgentServer, statusFor } from '.'

const START = loadFixture('f00-client-start-request', 'ClientRequest')
const FULL_STREAM: readonly AgentEvent[] = loadFixture('f16-full-stream-above-range', 'AgentEventStream')
const CLARIFY = loadFixture('f13-clarification-event', 'AgentEvent')
const CANCEL = { contractVersion: '0.2', type: 'cancel-investigation', sessionId: 'ses_fixture0001', investigationId: 'inv_fixture0001' }

let server: Server | null = null
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
  server = null
})

interface Seen {
  requests: ClientRequest[]
  signals: AbortSignal[]
}

async function serve(respond: (request: ClientRequest, signal: AbortSignal) => Promise<InvestigationResponse> | InvestigationResponse): Promise<{ url: string; seen: Seen }> {
  const seen: Seen = { requests: [], signals: [] }
  const handler: InvestigationHandler = async (request, { signal }) => {
    seen.requests.push(request)
    seen.signals.push(signal)
    return respond(request, signal)
  }
  server = await startAgentServer({ handler, port: 0 })
  const { port } = server.address() as AddressInfo
  return { url: `http://${DEV_HOST}:${port}${AGENT_PATH}`, seen }
}

const post = (url: string, body: unknown, init: RequestInit = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: typeof body === 'string' ? body : JSON.stringify(body), ...init })

const stream = (events: readonly AgentEvent[], completion: StreamCompletion, onRun?: (sink: EventSink) => Promise<void>): InvestigationResponse => ({
  kind: 'stream',
  run: async (sink) => {
    for (const e of events) await sink.emit(e)
    if (onRun) await onRun(sink)
    return completion
  },
})

async function errorBody(res: Response) {
  const parsed = safeParseContract('ApiErrorResponse', await res.json())
  if (!parsed.ok) throw new Error('not an ApiErrorResponse')
  return parsed.value
}

/** Read the whole body; a destroyed response rejects. */
const text = (res: Response) => res.text()

/* ------------------------------------------------------------------ */

describe('request boundaries', () => {
  it('binds loopback on 5174 by default', () => {
    expect([DEV_HOST, DEV_PORT]).toEqual(['127.0.0.1', 5174])
  })

  it.each([
    ['another path', (u: string) => fetch(u.replace(AGENT_PATH, '/api/other'), { method: 'POST' }), 404],
    ['GET', (u: string) => fetch(u), 405],
    ['a non-JSON content type', (u: string) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(START) }), 415],
  ] as [string, (u: string) => Promise<Response>, number][])('refuses %s', async (_label, send, status) => {
    const { url, seen } = await serve(() => ({ kind: 'cancel-ack' }))
    const res = await send(url)
    expect(res.status).toBe(status)
    expect((await errorBody(res)).investigationId).toBeNull()
    if (status === 405) expect(res.headers.get('allow')).toBe('POST')
    expect(seen.requests).toHaveLength(0)
  })

  it('accepts a request of exactly 16 KiB and refuses one byte more', async () => {
    const { url, seen } = await serve(() => ({ kind: 'error', error: { contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'invalid-schema', retryable: false } } }))
    const base = JSON.stringify(START)
    const exact = base.slice(0, -1) + ' '.repeat(16 * 1024 - Buffer.byteLength(base)) + '}'
    expect(Buffer.byteLength(exact)).toBe(16 * 1024)
    expect((await post(url, exact)).status).toBe(400) // reached the handler, which refused it
    expect(seen.requests).toHaveLength(1)
    const res = await post(url, exact + ' ')
    expect(res.status).toBe(413)
    expect((await errorBody(res)).error).toEqual({ code: 'payload-too-large', retryable: false })
    expect(seen.requests).toHaveLength(1)
  })

  it('refuses an oversized body sent without a declared length', async () => {
    const { url, seen } = await serve(() => ({ kind: 'cancel-ack' }))
    const chunk = new TextEncoder().encode('x'.repeat(4096))
    const body = new ReadableStream({
      start(c) {
        for (let i = 0; i < 6; i++) c.enqueue(chunk)
        c.close()
      },
    })
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' } as RequestInit)
    expect(res.status).toBe(413)
    expect(seen.requests).toHaveLength(0)
  })

  it.each([
    ['invalid JSON', '{"type":', 'invalid-json'],
    ['invalid UTF-8', Buffer.from([0x7b, 0xff, 0x7d]), 'invalid-json'],
    ['an unknown request type', { ...START, type: 'run-sql' }, 'invalid-schema'],
    ['an unsupported contract version', { ...START, contractVersion: '0.1' }, 'unsupported-contract-version'],
  ] as [string, unknown, string][])('refuses %s with a typed 400 and never calls the handler', async (_label, body, code) => {
    const { url, seen } = await serve(() => ({ kind: 'cancel-ack' }))
    const res = await post(url, '', { body: body instanceof Buffer ? body : typeof body === 'string' ? body : JSON.stringify(body) })
    expect(res.status).toBe(400)
    expect(await errorBody(res)).toEqual({ contractVersion: '0.2', type: 'error', investigationId: null, error: { code, retryable: false } })
    expect(seen.requests).toHaveLength(0)
  })

  it('passes the parsed ClientRequest and a live signal to the handler', async () => {
    const { url, seen } = await serve(() => ({ kind: 'cancel-ack' }))
    await post(url, CANCEL)
    expect(seen.requests[0]).toEqual(CANCEL)
    expect(seen.signals[0]).toBeInstanceOf(AbortSignal)
  })
})

describe('responses before streaming', () => {
  it.each([
    ['invalid-schema', 400], ['payload-too-large', 413], ['tool-not-permitted', 409], ['rate-limited', 429],
    ['timeout', 504], ['verification-unavailable', 503], ['internal-error', 500],
  ] as const)('an ApiErrorResponse %s is sent as JSON with status %i', async (code, status) => {
    const error = { contractVersion: '0.2', type: 'error', investigationId: 'inv_fixture0001', error: { code, retryable: code === 'rate-limited' } } as const
    const { url } = await serve(() => ({ kind: 'error', error: error as never }))
    const res = await post(url, START)
    expect(res.status).toBe(status)
    expect(statusFor(code)).toBe(status)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual(error)
  })

  it('a handler exception is a retryable internal error with nothing of the exception', async () => {
    const { url } = await serve(() => {
      throw new Error('stack trace with sk-ant-secret')
    })
    const res = await post(url, START)
    expect(res.status).toBe(500)
    const body = await res.text()
    expect(body).not.toContain('sk-ant')
    expect(JSON.parse(body)).toEqual({ contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'internal-error', retryable: true } })
  })

  it('an invalid error response from the handler becomes an internal error', async () => {
    const { url } = await serve(() => ({ kind: 'error', error: { type: 'error', message: 'leak' } as never }))
    const res = await post(url, START)
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('leak')
  })

  it('a cancellation acknowledged is 204 with no body', async () => {
    const { url } = await serve(() => ({ kind: 'cancel-ack' }))
    const res = await post(url, CANCEL)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
  })

  it.each([
    ['a cancel-ack to a start request', START, { kind: 'cancel-ack' }],
    ['a stream for a cancellation', CANCEL, stream([], { kind: 'terminal' })],
    ['an unknown response', START, { kind: 'done' }],
  ] as [string, unknown, InvestigationResponse][])('refuses %s as an internal error', async (_label, body, response) => {
    const { url } = await serve(() => response)
    expect((await post(url, body)).status).toBe(500)
  })
})

/* ------------------------------------------------------------------ */

describe('NDJSON streaming', () => {
  it('streams the f16 events as contract-valid lines and ends cleanly on a terminal event', async () => {
    let runs = 0
    const { url } = await serve(() => ({
      kind: 'stream',
      run: async (sink) => {
        runs++
        for (const e of FULL_STREAM) await sink.emit(e)
        return { kind: 'terminal' }
      },
    }))
    const res = await post(url, START)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/x-ndjson')
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await text(res)
    expect(body.endsWith('\n')).toBe(true)
    const lines = body.trimEnd().split('\n').map((l) => JSON.parse(l) as unknown)
    expect(lines).toEqual(FULL_STREAM)
    expect(safeParseContract('AgentEventStream', lines).ok).toBe(true)
    expect(runs).toBe(1)
  })

  it('ends cleanly after clarification-required, with no extra envelope', async () => {
    const { url } = await serve(() => stream([CLARIFY], { kind: 'clarification' }))
    const body = await text(await post(url, START))
    expect(body).toBe(`${JSON.stringify(CLARIFY)}\n`)
  })

  it('delivers each line as it is emitted, not when the run ends', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const { url } = await serve(() => stream([FULL_STREAM[0]], { kind: 'terminal' }, async (sink) => {
      await gate
      for (const e of FULL_STREAM.slice(1)) await sink.emit(e)
    }))
    const res = await post(url, START)
    const reader = res.body!.getReader()
    const first = new TextDecoder().decode((await reader.read()).value)
    expect(JSON.parse(first.trimEnd())).toEqual(FULL_STREAM[0])
    release()
    while (!(await reader.read()).done);
  })

  it.each([
    ['an invalid event', [{ ...FULL_STREAM[0], type: 'debug', prompt: 'secret' }]],
    ['an event after a terminal one', [...FULL_STREAM, FULL_STREAM[0]]],
  ] as [string, AgentEvent[]][])('%s destroys the response and stops the run', async (_label, events) => {
    let emitError: unknown = null
    const { url, seen } = await serve(() => ({
      kind: 'stream',
      run: async (sink) => {
        try {
          for (const e of events) await sink.emit(e)
        } catch (e) {
          emitError = e
          throw e
        }
        return { kind: 'terminal' }
      },
    }))
    const res = await post(url, START)
    await expect(text(res)).rejects.toThrow()
    expect(emitError).not.toBeNull()
    expect(seen.signals[0].aborted).toBe(true)
  })

  it.each([
    ['terminal completion without a terminal event', FULL_STREAM.slice(0, 3), { kind: 'terminal' }],
    ['clarification completion without a question', FULL_STREAM.slice(0, 3), { kind: 'clarification' }],
    ['a disconnected completion', FULL_STREAM.slice(0, 3), { kind: 'disconnected' }],
  ] as [string, AgentEvent[], StreamCompletion][])('%s is an incomplete stream, never a clean end', async (_label, events, completion) => {
    const { url } = await serve(() => stream(events, completion))
    await expect(text(await post(url, START))).rejects.toThrow()
  })

  it('a run that throws after headers aborts the response without appending an error', async () => {
    const { url } = await serve(() => stream([FULL_STREAM[0]], { kind: 'terminal' }, async () => {
      throw new Error('boom sk-ant-secret')
    }))
    await expect(text(await post(url, START))).rejects.toThrow()
  })

  it('a client disconnect aborts the handler signal and closes the sink', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    let lateEmit: unknown = 'not attempted'
    const { url, seen } = await serve(() => stream([FULL_STREAM[0]], { kind: 'terminal' }, async (sink) => {
      await gate
      lateEmit = await sink.emit(FULL_STREAM[1]).then(() => 'delivered', (e: Error) => e.name)
    }))
    const client = new AbortController()
    const res = await post(url, START, { signal: client.signal })
    const reader = res.body!.getReader()
    await reader.read()
    client.abort()
    await new Promise((r) => setTimeout(r, 30))
    expect(seen.signals[0].aborted).toBe(true)
    release()
    await new Promise((r) => setTimeout(r, 10))
    expect(lateEmit).toBe('SinkClosed')
  })

  it('a disconnect while the handler is deciding aborts its signal', async () => {
    let decided: () => void = () => {}
    const { url, seen } = await serve((_r, signal) => new Promise((resolve) => {
      decided = () => resolve({ kind: 'cancel-ack' })
      signal.addEventListener('abort', () => resolve({ kind: 'cancel-ack' }))
    }))
    const client = new AbortController()
    const pending = post(url, CANCEL, { signal: client.signal }).catch(() => null)
    await new Promise((r) => setTimeout(r, 20))
    client.abort()
    await pending
    await new Promise((r) => setTimeout(r, 20))
    expect(seen.signals[0].aborted).toBe(true)
    decided()
  })
})

describe('event lines', () => {
  it('a valid event encodes as one JSON line', () => {
    const line = encodeEventLine(FULL_STREAM[0])
    expect(line?.line).toBe(`${JSON.stringify(FULL_STREAM[0])}\n`)
  })

  it('a line over the byte limit is refused, measured in UTF-8 bytes', () => {
    const bytes = Buffer.byteLength(JSON.stringify(FULL_STREAM[0]))
    expect(encodeEventLine(FULL_STREAM[0], bytes)).not.toBeNull()
    expect(encodeEventLine(FULL_STREAM[0], bytes - 1)).toBeNull()
  })

  it('anything that is not an AgentEvent is refused', () => {
    expect(encodeEventLine({ ...FULL_STREAM[0], extra: 1 })).toBeNull()
    expect(encodeEventLine({ contractVersion: '0.2', type: 'error', investigationId: null, error: { code: 'internal-error', retryable: true } })).toBeNull()
  })
})
