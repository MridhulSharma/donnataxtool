/**
 * A pure reducer over the AgentEvent stream: (state, event) => state.
 *
 * No React, no I/O. Events are expected to have been parsed with
 * parseContractJson already; this file enforces what one event cannot prove
 * on its own: that it arrives in order, for this investigation, and not after
 * the session has closed.
 *
 * Rules:
 *   - An event whose sequence is not `nextSequence` marks the state
 *     desynchronised and applies NOTHING else from it.
 *   - Once desynchronised or closed, every further event is ignored and the
 *     same state object is returned. Start again from `initialState()`.
 *   - A terminal event (TERMINAL_EVENTS) closes the session.
 */
import { TERMINAL_EVENTS, type AgentEvent, type Evidence } from '../../shared/contracts'
import type { DesyncReason, InvestigationState, ToolStep } from './types'

export function initialState(): InvestigationState {
  return {
    phase: 'idle',
    closed: false,
    desync: null,
    nextSequence: 0,
    session: null,
    tools: [],
    evidence: [],
    question: null,
    claimsBeingChecked: null,
    result: null,
    failure: null,
    cancellation: null,
  }
}

function desynchronise(state: InvestigationState, reason: DesyncReason, received: unknown): InvestigationState {
  return {
    ...state,
    desync: {
      reason,
      expected: state.nextSequence,
      received: typeof received === 'number' ? received : null,
    },
  }
}

/** Adds evidence not already held, keeping the first copy of each id. */
function mergeEvidence(held: readonly Evidence[], incoming: readonly Evidence[]): readonly Evidence[] {
  const seen = new Set(held.map((e) => e.evidenceId))
  const added = incoming.filter((e) => !seen.has(e.evidenceId) && seen.add(e.evidenceId))
  return added.length === 0 ? held : [...held, ...added]
}

/**
 * Reached only by an event whose type the compiler says cannot exist. The
 * `never` parameter is the proof that the switch below covers every variant:
 * add one to the contract and this call stops compiling until it is handled.
 */
function unknownEvent(state: InvestigationState, event: never): InvestigationState {
  return desynchronise(state, 'unknown-event', (event as { sequence?: unknown }).sequence)
}

export function reduce(state: InvestigationState, event: AgentEvent): InvestigationState {
  if (state.closed || state.desync) return state

  if (event.sequence !== state.nextSequence) {
    return desynchronise(state, event.sequence > state.nextSequence ? 'sequence-gap' : 'sequence-repeat', event.sequence)
  }
  if (state.session === null) {
    if (event.type !== 'investigation-started') return desynchronise(state, 'not-started', event.sequence)
  } else if (event.sessionId !== state.session.sessionId || event.investigationId !== state.session.investigationId) {
    return desynchronise(state, 'other-investigation', event.sequence)
  }

  const next = apply(state, event)
  if (next.desync) return next
  return {
    ...next,
    nextSequence: state.nextSequence + 1,
    closed: TERMINAL_EVENTS.includes(event.type),
  }
}

/** Applies one in-order event. Returns a desynchronised state, never a half-applied one. */
function apply(state: InvestigationState, event: AgentEvent): InvestigationState {
  switch (event.type) {
    case 'investigation-started':
      // Sequence 0 is the only place this can arrive; a second start fails the sequence check first.
      return {
        ...state,
        phase: 'working',
        session: {
          sessionId: event.sessionId,
          investigationId: event.investigationId,
          requestedFiscalYear: event.requestedFiscalYear,
          analysisMode: event.analysisMode,
          asOf: event.asOf,
        },
      }

    case 'tool-started': {
      if (state.tools.some((t) => t.toolCallId === event.toolCallId)) {
        return desynchronise(state, 'unmatched-tool-call', event.sequence)
      }
      const step: ToolStep = { toolCallId: event.toolCallId, tool: event.tool, status: 'running', evidenceIds: [] }
      return { ...state, phase: 'working', question: null, tools: [...state.tools, step] }
    }

    case 'tool-completed': {
      const index = state.tools.findIndex(
        (t) => t.toolCallId === event.toolCallId && t.tool === event.tool && t.status === 'running',
      )
      if (index === -1) return desynchronise(state, 'unmatched-tool-call', event.sequence)
      const tools = state.tools.map((t, i) =>
        i === index ? { ...t, status: event.outcome, evidenceIds: event.evidenceIds } : t,
      )
      return { ...state, phase: 'working', question: null, tools }
    }

    case 'clarification-required':
      return {
        ...state,
        phase: 'awaiting-clarification',
        question: { question: event.question, candidates: event.candidates },
      }

    case 'evidence-collected':
      return { ...state, phase: 'working', question: null, evidence: mergeEvidence(state.evidence, event.evidence) }

    case 'verification-started':
      return { ...state, phase: 'verifying', question: null, claimsBeingChecked: event.claimCount }

    case 'partial-result':
      // A pending question survives a partial result: the result may be partial *because* of it.
      return {
        ...state,
        phase: 'partial',
        evidence: mergeEvidence(state.evidence, event.evidence),
        result: {
          kind: 'partial',
          claims: event.claims,
          evidence: event.evidence,
          verification: event.verification,
          incomplete: event.incomplete,
        },
      }

    case 'verified-result':
      return {
        ...state,
        phase: 'complete',
        question: null,
        evidence: mergeEvidence(state.evidence, event.evidence),
        result: { kind: 'verified', claims: event.claims, evidence: event.evidence, verification: event.verification },
      }

    case 'investigation-failed':
      return { ...state, phase: 'failed', question: null, failure: event.error }

    case 'investigation-cancelled':
      return { ...state, phase: 'cancelled', question: null, cancellation: { by: event.by, reason: event.reason } }

    default:
      return unknownEvent(state, event)
  }
}

/** Applies events in order. Convenient for replaying a recorded stream. */
export function reduceAll(state: InvestigationState, events: readonly AgentEvent[]): InvestigationState {
  return events.reduce(reduce, state)
}
