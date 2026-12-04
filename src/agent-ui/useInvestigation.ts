/**
 * Binds the Phase 1 reducer to a transport.
 *
 * Strict-mode safe by construction: a session is opened only from start(),
 * an event handler, never from an effect, so a double mount cannot open two.
 * Every transport callback checks that its session is still the current one
 * and that the component is still mounted before touching state, and
 * unmounting cancels the session.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import { safeParseContract, type AgentEvent, type Evidence } from '../../shared/contracts'
import { initialState, reduce } from './state'
import type { AgentTransport, AnswerRequest, ServerError, TransportErrorCode, TransportSession } from './transport'
import type { InvestigationState } from './types'

export type AnswerChoice = AnswerRequest['answer']

export type TranscriptEntry =
  | { key: string; kind: 'event'; event: AgentEvent }
  | { key: string; kind: 'answer'; questionKey: string; answer: AnswerChoice }

/**
 * Whether the homeowner has agreed, on this page and in this visit, to send
 * their details to the assisted-mode server. Held in memory only: never
 * persisted, and reset by clear().
 */
export type Consent = 'unasked' | 'given' | 'declined'

export interface IntakeState {
  consent: Consent
  investigation: InvestigationState
  /** One entry per event, keyed by sequence, plus one per answer the homeowner sent. */
  transcript: readonly TranscriptEntry[]
  connection: 'idle' | 'open' | 'closed'
  /** True when the homeowner pressed Cancel. */
  stoppedByUser: boolean
  transportError: { code: TransportErrorCode; server?: ServerError } | null
}

export type StartRefusal = 'no-consent' | 'check-parcel-id' | 'no-transport'
export type StartResult = { ok: true } | { ok: false; reason: StartRefusal }

type Action =
  | { kind: 'consent'; consent: Exclude<Consent, 'unasked'> }
  | { kind: 'clear' }
  | { kind: 'begin' }
  | { kind: 'event'; event: AgentEvent }
  | { kind: 'answered'; questionKey: string; answer: AnswerChoice }
  | { kind: 'error'; code: TransportErrorCode; server?: ServerError }
  | { kind: 'closed' }
  | { kind: 'stopped' }

const EMPTY: IntakeState = {
  consent: 'unasked',
  investigation: initialState(),
  transcript: [],
  connection: 'idle',
  stoppedByUser: false,
  transportError: null,
}

function intake(state: IntakeState, action: Action): IntakeState {
  switch (action.kind) {
    case 'consent':
      return { ...state, consent: action.consent }
    case 'clear':
      return { ...EMPTY, investigation: initialState() }
    case 'begin':
      return { ...EMPTY, consent: state.consent, investigation: initialState(), connection: 'open' }
    case 'event': {
      const key = `event-${action.event.sequence}`
      // The gate never delivers a sequence twice; this keeps a render from ever doing so either.
      if (state.transcript.some((e) => e.key === key)) return state
      return {
        ...state,
        investigation: reduce(state.investigation, action.event),
        transcript: [...state.transcript, { key, kind: 'event', event: action.event }],
      }
    }
    case 'answered':
      return {
        ...state,
        transcript: [
          ...state.transcript,
          { key: `answer-${action.questionKey}`, kind: 'answer', questionKey: action.questionKey, answer: action.answer },
        ],
      }
    case 'error':
      return { ...state, transportError: { code: action.code, server: action.server } }
    case 'closed':
      return { ...state, connection: 'closed' }
    case 'stopped':
      return { ...state, stoppedByUser: true }
  }
}

export interface StartInput {
  parcelId: string
  fiscalYear: number
}

export function useInvestigation(transport: AgentTransport | null) {
  const [state, dispatch] = useReducer(intake, EMPTY)
  const session = useRef<TransportSession | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      session.current?.cancel()
      session.current = null
    }
  }, [])

  const start = useCallback(
    ({ parcelId, fiscalYear }: StartInput): StartResult => {
      // Nothing is sent, and no transport is touched, until the homeowner has agreed.
      if (state.consent !== 'given') return { ok: false, reason: 'no-consent' }
      // The parcel id stays a string end to end: never Number(), or '0109990000' loses its zero.
      const parsed = safeParseContract('ClientRequest', {
        contractVersion: '0.2',
        type: 'start-investigation',
        sessionId: null,
        requestedFiscalYear: fiscalYear,
        parcelQuery: { by: 'parcel-id', parcelId },
        // Always null: the server never forwards a homeowner's free text to the model,
        // so the interface does not collect any.
        message: null,
      })
      if (!parsed.ok || parsed.value.type !== 'start-investigation') return { ok: false, reason: 'check-parcel-id' }
      if (!transport) return { ok: false, reason: 'no-transport' }

      session.current?.cancel()
      dispatch({ kind: 'begin' })
      let current: TransportSession | null = null
      const live = () => mounted.current && session.current === current
      current = transport.start(parsed.value, {
        onEvent: (event) => live() && dispatch({ kind: 'event', event }),
        onProtocolError: (code, server) => live() && dispatch({ kind: 'error', code, server }),
        onClose: () => live() && dispatch({ kind: 'closed' }),
      })
      session.current = current
      return { ok: true }
    },
    [transport, state.consent],
  )

  const answer = useCallback(
    (choice: AnswerChoice): boolean => {
      const { session: ids, question } = state.investigation
      if (!session.current || !ids || !question) return false
      const parsed = safeParseContract('ClientRequest', {
        contractVersion: '0.2',
        type: 'answer-clarification',
        sessionId: ids.sessionId,
        investigationId: ids.investigationId,
        questionId: question.question.questionId,
        answer: choice,
      })
      if (!parsed.ok || parsed.value.type !== 'answer-clarification') return false
      dispatch({ kind: 'answered', questionKey: question.question.questionId, answer: parsed.value.answer })
      session.current.answer(parsed.value)
      return true
    },
    [state.investigation],
  )

  const cancel = useCallback(() => {
    if (!session.current || state.connection !== 'open') return
    dispatch({ kind: 'stopped' })
    session.current.cancel()
  }, [state.connection])

  const setConsent = useCallback((consent: Exclude<Consent, 'unasked'>) => dispatch({ kind: 'consent', consent }), [])

  /** Ends any live session and forgets everything: the check, the transcript and the consent. */
  const clear = useCallback(() => {
    const live = session.current
    session.current = null // first, so the closing session's callbacks are ignored
    live?.cancel()
    dispatch({ kind: 'clear' })
  }, [])

  return { state, start, answer, cancel, setConsent, clear }
}

/**
 * Whether anything received so far comes from synthetic data. Such a session
 * must say so, loudly. The contract requires every item drawn from a
 * synthetic dataset to carry the 'synthetic-data' limitation, so that is the
 * one thing to look for.
 */
export function isSynthetic(state: InvestigationState): boolean {
  const all: readonly Evidence[] = [...state.evidence, ...(state.result?.evidence ?? [])]
  return all.some((e) => e.limitations.includes('synthetic-data'))
}
