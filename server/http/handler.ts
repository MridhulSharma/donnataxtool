/**
 * POST /api/agent: the frontend's transport (ui/agent-transport) on Node's http.
 *
 *   request   ClientRequest JSON, at most 16 KiB, parsed with the contract
 *   errors    before streaming: the existing ApiErrorResponse as JSON, non-2xx
 *   cancel    204, no body, once the injected handler accepts it
 *   stream    200 application/x-ndjson; one contract-valid AgentEvent per line,
 *             each line within 512 KiB, written with backpressure
 *
 * This layer never creates, reorders or renumbers events, and never appends
 * an error to a stream: A-07 owns events, sequence and state. A response that
 * cannot end cleanly (an invalid event, an exception, a completion that does
 * not match the last event) is destroyed, so the client sees an incomplete
 * stream, never a successful one. A dropped connection aborts the handler's
 * signal.
 *
 * Nothing is logged: no bodies, no events, no errors.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CONTRACT_VERSION,
  LIMITS,
  parseContractJson,
  safeParseContract,
  TERMINAL_EVENTS,
  utf8ByteLength,
  type AgentEvent,
  type ApiErrorResponse,
  type ClientRequest,
  type ErrorCode,
} from '../../shared/contracts'
import type { EventSink, InvestigationHandler, InvestigationResponse, StreamCompletion } from '../agent/interfaces'

export const AGENT_PATH = '/api/agent'

export interface AgentHttpOptions {
  handler: InvestigationHandler
}

/** HTTP status for an ApiErrorResponse code. */
export function statusFor(code: ErrorCode): number {
  switch (code) {
    case 'payload-too-large':
      return 413
    case 'tool-not-permitted':
      return 409
    case 'rate-limited':
      return 429
    case 'timeout':
      return 504
    case 'source-unavailable':
    case 'verification-unavailable':
      return 503
    case 'internal-error':
      return 500
    default:
      return 400
  }
}

const apiError = (code: ErrorCode, retryable = false, investigationId: ApiErrorResponse['investigationId'] = null): ApiErrorResponse => ({
  contractVersion: CONTRACT_VERSION,
  type: 'error',
  investigationId,
  error: { code, retryable },
})

const INTERNAL = apiError('internal-error', true)

function sendError(res: ServerResponse, status: number, body: ApiErrorResponse, extra: Record<string, string> = {}): void {
  if (res.headersSent || res.destroyed) return
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra })
  res.end(text)
}

/** Read the body, refusing it as soon as it exceeds the limit. */
function readBody(req: IncomingMessage, limit: number): Promise<{ ok: true; text: string } | { ok: false; code: 'payload-too-large' | 'invalid-json' | 'aborted' }> {
  return new Promise((resolve) => {
    const declared = req.headers['content-length']
    if (declared !== undefined && (!/^[0-9]+$/.test(declared) || Number(declared) > limit)) {
      req.resume()
      resolve({ ok: false, code: 'payload-too-large' })
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    const finish = (r: Awaited<ReturnType<typeof readBody>>) => {
      if (done) return
      done = true
      resolve(r)
    }
    req.on('data', (chunk: Buffer) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        req.removeAllListeners('data')
        req.resume()
        finish({ ok: false, code: 'payload-too-large' })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        // Fatal decoding: invalid UTF-8 is not silently repaired.
        finish({ ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)) })
      } catch {
        finish({ ok: false, code: 'invalid-json' })
      }
    })
    req.on('error', () => finish({ ok: false, code: 'aborted' }))
    req.on('aborted', () => finish({ ok: false, code: 'aborted' }))
  })
}

/**
 * One event as an NDJSON line, or null when it is not a contract-valid AgentEvent
 * or its JSON exceeds `maxBytes` (the newline is not counted).
 */
export function encodeEventLine(event: unknown, maxBytes: number = LIMITS.messageBytes): { event: AgentEvent; line: string } | null {
  const checked = safeParseContract('AgentEvent', event)
  if (!checked.ok) return null
  const json = JSON.stringify(checked.value)
  if (utf8ByteLength(json) > maxBytes) return null
  return { event: checked.value, line: `${json}\n` }
}

class SinkClosed extends Error {
  constructor() {
    super('event stream closed')
    this.name = 'SinkClosed'
  }
}

/** Was the stream left where its completion says it is? */
function completionMatches(completion: StreamCompletion, last: AgentEvent | null): boolean {
  if (completion.kind === 'terminal') return last !== null && (TERMINAL_EVENTS as readonly string[]).includes(last.type)
  if (completion.kind === 'clarification') return last !== null && last.type === 'clarification-required'
  return false
}

const isResponse = (r: unknown): r is InvestigationResponse =>
  !!r && typeof r === 'object' && ['error', 'cancel-ack', 'stream'].includes((r as { kind?: unknown }).kind as string)

/** Create the request listener. Mount it on an http.Server (see server.ts). */
export function createAgentHttpHandler(options: AgentHttpOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const { handler } = options
  if (typeof handler !== 'function') throw new TypeError('An InvestigationHandler is required.')

  return (req, res) => {
    void serve(req, res).catch(() => {
      if (!res.headersSent) sendError(res, 500, INTERNAL)
      else res.destroy()
    })
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0]
    if (path !== AGENT_PATH) {
      req.resume()
      return sendError(res, 404, apiError('invalid-schema'))
    }
    if (req.method !== 'POST') {
      req.resume()
      return sendError(res, 405, apiError('invalid-schema'), { Allow: 'POST' })
    }
    const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (type !== 'application/json') {
      req.resume()
      return sendError(res, 415, apiError('invalid-json'))
    }

    // Connection loss, at any point before the response finishes, aborts the handler.
    const controller = new AbortController()
    res.on('close', () => {
      if (!res.writableFinished) controller.abort()
    })

    const body = await readBody(req, LIMITS.clientRequestBytes)
    if (!body.ok) {
      if (body.code === 'aborted') return void res.destroy()
      return sendError(res, statusFor(body.code), apiError(body.code), body.code === 'payload-too-large' ? { Connection: 'close' } : {})
    }
    const parsed = parseContractJson('ClientRequest', body.text)
    if (!parsed.ok) return sendError(res, statusFor(parsed.code), apiError(parsed.code))
    const request: ClientRequest = parsed.value

    let response: unknown
    try {
      response = await handler(request, { signal: controller.signal })
    } catch {
      return sendError(res, 500, INTERNAL)
    }
    if (controller.signal.aborted || res.destroyed) return
    if (!isResponse(response)) return sendError(res, 500, INTERNAL)

    if (response.kind === 'error') {
      const error = safeParseContract('ApiErrorResponse', response.error)
      if (!error.ok) return sendError(res, 500, INTERNAL)
      return sendError(res, statusFor(error.value.error.code), error.value)
    }

    if (response.kind === 'cancel-ack') {
      if (request.type !== 'cancel-investigation') return sendError(res, 500, INTERNAL)
      res.writeHead(204, { 'Cache-Control': 'no-store' })
      return void res.end()
    }

    if (request.type === 'cancel-investigation' || typeof response.run !== 'function') return sendError(res, 500, INTERNAL)
    await stream(res, response.run, controller)
  }

  async function stream(res: ServerResponse, run: (sink: EventSink) => Promise<StreamCompletion>, controller: AbortController): Promise<void> {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    res.flushHeaders()

    let last: AgentEvent | null = null
    let broken = false
    const breakStream = () => {
      broken = true
      controller.abort()
      res.destroy()
    }

    const sink: EventSink = Object.freeze({
      emit: async (event: AgentEvent): Promise<void> => {
        if (broken || controller.signal.aborted || res.destroyed || res.writableEnded) throw new SinkClosed()
        if (last !== null && (TERMINAL_EVENTS as readonly string[]).includes(last.type)) {
          breakStream()
          throw new SinkClosed()
        }
        const encoded = encodeEventLine(event)
        if (!encoded) {
          breakStream()
          throw new SinkClosed()
        }
        last = encoded.event
        if (!res.write(encoded.line)) {
          await new Promise<void>((resolve) => {
            const done = () => {
              res.off('drain', done)
              res.off('close', done)
              resolve()
            }
            res.on('drain', done)
            res.on('close', done)
          })
          if (res.destroyed) throw new SinkClosed()
        }
      },
    })

    let completion: StreamCompletion
    try {
      completion = await run(sink)
    } catch {
      return void breakStream()
    }
    if (broken || res.destroyed) return
    if (!completion || typeof completion !== 'object' || !completionMatches(completion, last)) return void breakStream()
    res.end()
  }
}
