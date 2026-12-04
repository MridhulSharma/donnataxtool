/**
 * The view model the assisted-mode interface renders.
 *
 * Every shape that crosses the wire is taken from shared/contracts, never
 * redeclared: the types here only pick pieces out of AgentEvent and add the
 * bookkeeping a consumer needs (where the stream is, and whether it can still
 * be trusted). If the contract changes, these change with it or fail to compile.
 */
import type { AgentEvent, AgentEventType, Evidence, InvestigationId, SessionId } from '../../shared/contracts'

/** One event variant, by its `type`. */
export type EventOf<T extends AgentEventType> = Extract<AgentEvent, { type: T }>

export type ToolOutcome = EventOf<'tool-completed'>['outcome']

/** A tool call as progress: started, then completed with an outcome code. Never shows ids to the homeowner. */
export interface ToolStep {
  toolCallId: EventOf<'tool-started'>['toolCallId']
  tool: EventOf<'tool-started'>['tool']
  status: 'running' | ToolOutcome
  evidenceIds: EventOf<'tool-completed'>['evidenceIds']
}

/** A question the investigation is waiting on. The interface words it from `question.kind`. */
export interface PendingQuestion {
  question: EventOf<'clarification-required'>['question']
  candidates: EventOf<'clarification-required'>['candidates']
}

/**
 * What may be shown as a result. Claims reach the interface only here, and
 * only from `verified-result` or `partial-result`: an unverified claim has no
 * event to travel in.
 */
export type PublishedResult =
  | {
      kind: 'verified'
      claims: EventOf<'verified-result'>['claims']
      evidence: EventOf<'verified-result'>['evidence']
      verification: EventOf<'verified-result'>['verification']
    }
  | {
      kind: 'partial'
      claims: EventOf<'partial-result'>['claims']
      evidence: EventOf<'partial-result'>['evidence']
      verification: EventOf<'partial-result'>['verification']
      incomplete: EventOf<'partial-result'>['incomplete']
    }

/**
 * Where the investigation stands.
 *
 *   idle                    nothing received yet
 *   working                 tools running or evidence arriving
 *   awaiting-clarification  the homeowner has been asked something
 *   verifying               claims are being checked
 *   partial                 some verified claims shown, more pending
 *   complete | failed | cancelled   terminal: the session is closed
 */
export type Phase =
  | 'idle'
  | 'working'
  | 'awaiting-clarification'
  | 'verifying'
  | 'partial'
  | 'complete'
  | 'failed'
  | 'cancelled'

/**
 * Why the stream can no longer be trusted. Once set, the reducer applies
 * nothing further: the interface stops rendering new progress and offers to
 * start again.
 */
export type DesyncReason =
  /** The first event was not `investigation-started` at sequence 0. */
  | 'not-started'
  /** A sequence number was skipped. */
  | 'sequence-gap'
  /** A sequence number arrived twice or went backwards. */
  | 'sequence-repeat'
  /** An event for a different session or investigation. */
  | 'other-investigation'
  /** A tool completed that was never started, or completed twice. */
  | 'unmatched-tool-call'
  /** An event type this build does not know. */
  | 'unknown-event'

export interface Desync {
  reason: DesyncReason
  /** The sequence the reducer was waiting for. */
  expected: number
  /** The sequence the offending event carried, when it carried a number. */
  received: number | null
}

export interface InvestigationState {
  phase: Phase
  /** True once a terminal event (TERMINAL_EVENTS) has been applied. Nothing is applied after it. */
  closed: boolean
  /** Non-null once the stream broke its ordering rules. Nothing is applied after it. */
  desync: Desync | null
  /** The sequence number the next event must carry. */
  nextSequence: number
  session: {
    sessionId: SessionId
    investigationId: InvestigationId
    requestedFiscalYear: EventOf<'investigation-started'>['requestedFiscalYear']
    analysisMode: EventOf<'investigation-started'>['analysisMode']
    asOf: EventOf<'investigation-started'>['asOf']
  } | null
  tools: readonly ToolStep[]
  /** Evidence received so far, unique by id, in arrival order. Shown as evidence, never as conclusions. */
  evidence: readonly Evidence[]
  question: PendingQuestion | null
  /** How many statements verification-started said are being checked; null before it arrives. */
  claimsBeingChecked: number | null
  result: PublishedResult | null
  failure: EventOf<'investigation-failed'>['error'] | null
  cancellation: Pick<EventOf<'investigation-cancelled'>, 'by' | 'reason'> | null
}
