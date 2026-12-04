/**
 * The wire seam between the assisted-mode interface and whatever produces
 * AgentEvents: the backend over HTTP, or a recording in tests.
 *
 * Every transport feeds raw text lines into one EventGate, and the gate is the
 * only place an inbound line becomes an AgentEvent. Its rules:
 *
 *   - Every line goes through parseContractJson('AgentEvent', line). Nothing
 *     else is trusted.
 *   - A parse failure reports the ParseResult code and ends the session.
 *     `parsed.issues` is dropped: no handler ever receives it.
 *   - A sequence that is not exactly the next one ends the session as
 *     'desynchronised'. The gate never tries to resynchronise.
 *   - cancel() aborts the AbortController; after it, no handler is called
 *     except the single onClose.
 *   - An inactivity timeout, armed only while a reply is expected, ends the
 *     session. Waiting for the homeowner to answer a question is not inactivity.
 */
import {
  TERMINAL_EVENTS,
  parseContractJson,
  type AgentEvent,
  type ApiErrorResponse,
  type ClientRequest,
  type InvestigationId,
  type ParseFailureCode,
  type SessionId,
} from '../../shared/contracts'

export type StartRequest = Extract<ClientRequest, { type: 'start-investigation' }>
export type AnswerRequest = Extract<ClientRequest, { type: 'answer-clarification' }>

/**
 * Why a session ended abnormally. Codes only: the interface words them.
 *
 *   ParseFailureCode     a line failed parseContractJson
 *   desynchronised       a sequence gap or repeat
 *   inactivity-timeout   nothing arrived for too long while a reply was expected
 *   connection-failed    the request could not be made or the body broke off
 *   server-error         the backend answered with an error status
 */
export type TransportErrorCode =
  | ParseFailureCode
  | 'desynchronised'
  | 'inactivity-timeout'
  | 'connection-failed'
  | 'server-error'

/** For 'server-error' only: the code and retryability from a valid ApiErrorResponse body, if there was one. */
export type ServerError = ApiErrorResponse['error']

export interface TransportHandlers {
  onEvent(event: AgentEvent): void
  onProtocolError(code: TransportErrorCode, server?: ServerError): void
  /** Called exactly once, when the session ends for any reason. */
  onClose(): void
}

export interface TransportSession {
  /** Sends an answer to the pending question. Ignored unless a question is pending. */
  answer(request: AnswerRequest): void
  cancel(): void
  /** Resolves once the session has ended and onClose has been called. */
  readonly closed: Promise<void>
}

export interface AgentTransport {
  start(request: StartRequest, handlers: TransportHandlers): TransportSession
}

export interface GateOptions {
  /** Milliseconds without a line, while a reply is expected, before the session ends. null: no timer. */
  inactivityMs: number | null
}

export const DEFAULT_INACTIVITY_MS = 30_000

/**
 * One session's inbound side. Transports call `line()` for each complete
 * line, `replyEnded()` when a response body finishes, and `fail()` for their
 * own errors. The gate decides what reaches the handlers.
 */
export class EventGate {
  readonly #handlers: TransportHandlers
  readonly #inactivityMs: number | null
  readonly #controller = new AbortController()
  #resolveClosed!: () => void
  readonly closed = new Promise<void>((resolve) => (this.#resolveClosed = resolve))
  #open = true
  #expected = 0
  #last: AgentEvent | null = null
  #ids: { sessionId: SessionId; investigationId: InvestigationId } | null = null
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(handlers: TransportHandlers, options: GateOptions) {
    this.#handlers = handlers
    this.#inactivityMs = options.inactivityMs
  }

  /** Aborted when the session ends, however it ends. Pass it to fetch. */
  get signal(): AbortSignal {
    return this.#controller.signal
  }

  get isOpen(): boolean {
    return this.#open
  }

  /** True while the last event was a question and nothing has followed it. */
  get awaitingAnswer(): boolean {
    return this.#open && this.#last?.type === 'clarification-required'
  }

  /** Session and investigation ids, once investigation-started has arrived. */
  get ids() {
    return this.#ids
  }

  /** A reply is now expected: start (or restart) the inactivity clock. */
  expectReply(): void {
    if (!this.#open || this.#inactivityMs === null) return
    this.#clearTimer()
    this.#timer = setTimeout(() => this.fail('inactivity-timeout'), this.#inactivityMs)
  }

  line(text: string): void {
    if (!this.#open) return
    if (text.trim() === '') return
    this.expectReply()
    const parsed = parseContractJson('AgentEvent', text)
    if (!parsed.ok) return this.fail(parsed.code) // parsed.issues stops here
    const event = parsed.value
    if (event.sequence !== this.#expected) return this.fail('desynchronised')
    this.#expected++
    this.#last = event
    if (event.type === 'investigation-started') {
      this.#ids = { sessionId: event.sessionId, investigationId: event.investigationId }
    }
    this.#handlers.onEvent(event)
    if (!this.#open) return // a handler cancelled
    if (TERMINAL_EVENTS.includes(event.type)) return this.#finish()
    if (event.type === 'clarification-required') this.#clearTimer()
  }

  /**
   * A response body finished. Over HTTP nothing more can arrive on it, so the
   * session ends here unless it is waiting on the homeowner's answer.
   */
  replyEnded(): void {
    if (!this.#open) return
    if (this.awaitingAnswer) return this.#clearTimer()
    this.#finish()
  }

  fail(code: TransportErrorCode, server?: ServerError): void {
    if (!this.#open) return
    this.#handlers.onProtocolError(code, server)
    this.#finish()
  }

  /**
   * The backend ended the session without a stream (HTTP 204). No error is
   * reported, even if a question was waiting: nothing more can arrive.
   */
  end(): void {
    this.#finish()
  }

  /** Ends the session at the homeowner's request. No error is reported. */
  cancel(): void {
    this.#finish()
  }

  #clearTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer)
    this.#timer = null
  }

  #finish(): void {
    if (!this.#open) return
    this.#open = false
    this.#clearTimer()
    this.#controller.abort()
    this.#handlers.onClose()
    this.#resolveClosed()
  }
}
