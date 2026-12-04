/**
 * The HTTP transport: POST a ClientRequest as JSON, read the reply as
 * newline-delimited JSON, and hand each complete line to the EventGate.
 *
 * NO CREDENTIALS. The browser authenticates with nothing: no API key, no
 * token, no cookie (`credentials: 'omit'`). Nothing here reads a secret from a
 * VITE_ variable, because anything in a VITE_ variable is published in the
 * bundle. Any key the backend needs lives on the backend.
 */
import { LIMITS, parseContractJson, type ClientRequest } from '../../shared/contracts'
import { DEFAULT_INACTIVITY_MS, EventGate, type AgentTransport, type TransportSession } from './transport'

export interface HttpTransportOptions {
  /** Defaults to VITE_AGENT_API_URL, then '/api/agent'. A URL, never a secret. */
  baseUrl?: string
  fetch?: typeof fetch
  /** null disables the timer. */
  inactivityMs?: number | null
}

export function defaultAgentUrl(): string {
  const configured: unknown = import.meta.env.VITE_AGENT_API_URL
  return typeof configured === 'string' && configured !== '' ? configured : '/api/agent'
}

/** An error body is small; read at most this much of it. */
const ERROR_BODY_BYTES = 4096

export function httpTransport(options: HttpTransportOptions = {}): AgentTransport {
  const url = options.baseUrl ?? defaultAgentUrl()
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const inactivityMs = options.inactivityMs === undefined ? DEFAULT_INACTIVITY_MS : options.inactivityMs

  const post = (request: ClientRequest, signal?: AbortSignal) =>
    doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify(request),
      credentials: 'omit',
      signal,
    })

  return {
    start(request, handlers): TransportSession {
      const gate = new EventGate(handlers, { inactivityMs })

      const exchange = async (body: ClientRequest): Promise<void> => {
        gate.expectReply()
        try {
          const response = await post(body, gate.signal)
          if (!response.ok) return gate.fail('server-error', await readServerError(response))
          // 204: the handler accepted the request and has no stream for it. Nothing more will come.
          if (response.status === 204) return gate.end()
          // Anything else that is not NDJSON is not an event stream, whatever its body holds.
          if (!isNdjson(response.headers.get('content-type'))) return gate.fail('invalid-schema')
          if (!response.body) return gate.fail('connection-failed')
          await readLines(response.body, gate)
        } catch {
          // An abort is the session ending on purpose; anything else is the connection.
          if (gate.isOpen) gate.fail('connection-failed')
        }
      }
      void exchange(request)

      return {
        answer(answer) {
          if (!gate.awaitingAnswer) return
          void exchange(answer)
        },
        cancel() {
          const ids = gate.ids
          const wasOpen = gate.isOpen
          gate.cancel()
          // Tell the backend, best effort, outside the aborted signal.
          if (wasOpen && ids) {
            post({ contractVersion: '0.2', type: 'cancel-investigation', ...ids }).catch(() => undefined)
          }
        },
        closed: gate.closed,
      }
    },
  }
}

/** application/x-ndjson, with or without parameters, in any case. */
function isNdjson(contentType: string | null): boolean {
  return (contentType ?? '').split(';')[0].trim().toLowerCase() === 'application/x-ndjson'
}

async function readServerError(response: Response) {
  try {
    const text = (await response.text()).slice(0, ERROR_BODY_BYTES)
    const parsed = parseContractJson('ApiErrorResponse', text)
    return parsed.ok ? parsed.value.error : undefined
  } catch {
    return undefined
  }
}

/**
 * Splits a byte stream on newlines and feeds each complete line to the gate.
 * A line growing past the contract's size cap is refused at once, without
 * waiting for its end. A final line with no newline is still fed.
 */
async function readLines(body: ReadableStream<Uint8Array>, gate: EventGate): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (gate.isOpen) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline !== -1 && gate.isOpen) {
        gate.line(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
      // UTF-16 length never exceeds UTF-8 bytes, so this is a safe early refusal.
      if (buffer.length > LIMITS.messageBytes) return gate.fail('payload-too-large')
    }
    buffer += decoder.decode()
    if (buffer !== '') gate.line(buffer)
    gate.replyEnded()
  } finally {
    reader.cancel().catch(() => undefined)
  }
}
