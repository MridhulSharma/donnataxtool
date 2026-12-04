/** Internal A-06/A-07 seam. Not a wire contract; shared contracts remain 0.2. */
import type {
  AgentEvent, ApiErrorResponse, CaseState, Claim, ClientRequest,
  Evidence, InvestigationId, PublicationGate, TrustedEvidenceStore,
  QuestionKind, SessionId, ToolCallRequest,
} from '../../shared/contracts'
import type { RegistryOutcome, ToolRegistry } from '../registry'
import type { CriticProvider } from '../verification/semantic'
import type { PublicationCoordinator } from '../publication'

export const RUNTIME_DEFAULTS = Object.freeze({
  toolAttempts: 12,
  modelTurns: 12,
  correctionAttempts: 2,
  providerTimeoutMs: 20_000,
  activeProcessingMs: 120_000,
} as const)

type Proposal<T> = T extends ToolCallRequest
  ? { callRef: string; tool: T['tool']; args: T['args'] }
  : never
/** callRef is model transcript correlation, never an authoritative toolCallId. */
export type ProposedToolCall = Proposal<ToolCallRequest>
type WithoutClaimId<T> = T extends Claim ? Omit<T, 'claimId'> : never
export type ProposedClaim = WithoutClaimId<Claim>

/** Untrusted proposals, even after A-06 validates their normalized shape. */
export type ModelDecision =
  | { kind: 'tools'; calls: readonly ProposedToolCall[] }
  | { kind: 'claims'; claims: readonly ProposedClaim[] }
  | { kind: 'clarification'; question: QuestionKind }
  | { kind: 'stop' }

export type ModelMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; decision: ModelDecision }
  | { role: 'tool'; callRef: string; outcome: RegistryOutcome }

export interface ModelRequest {
  /** Trusted instructions are separate from untrusted homeowner/model text. */
  instructions: string
  context: { caseState: CaseState; evidence: readonly Evidence[] }
  messages: readonly ModelMessage[]
}

export interface CallControl {
  signal: AbortSignal
  /** A-06 uses min(this, 20 seconds); A-07 bounds it by remaining active time. */
  timeoutMs: number
}

/** All numeric counters and monetary amounts are nonnegative safe integers. */
export interface UsageSnapshot {
  inputTokens: number
  outputTokens: number
  /** USD microdollars; includes conservative charges when usage is unknown. */
  chargedUsdMicros: number
  reservedUsdMicros: number
  usageIncomplete: boolean
  pricingVersion: string
}

/** Application-only authorization; never accepted from client/model input. */
export interface SessionBudgetAuthorization {
  sessionId: SessionId
  maxUsdMicros: number
}

export interface ProviderCallLimits {
  maxInputTokens: number
  maxOutputTokens: number
}

export type ModelOutcome =
  | { kind: 'decision'; decision: ModelDecision }
  | {
      kind: 'failure'
      code: 'aborted' | 'timeout' | 'budget-exceeded' | 'unavailable' | 'invalid-response'
    }

export interface InvestigationProvider {
  generate(request: ModelRequest, control: CallControl): Promise<ModelOutcome>
  /** Existing C-03 protocol, sharing this session's A-06 accounting. */
  critic(control: CallControl): CriticProvider
}

/** Retained by A-07 for the session, across investigations and resumptions. */
export interface SessionProvider {
  forInvestigation(investigationId: InvestigationId): InvestigationProvider
  /** An immutable snapshot, not a mutable accounting handle. */
  usage(): Readonly<UsageSnapshot>
}

export interface ProviderFactory {
  /**
   * A-06 owns atomic reservations/settlement for all calls, including critic calls.
   * Reopening an existing session must not reset spend or increase its authorization.
   */
  openSession(input: {
    authorization: SessionBudgetAuthorization
    callLimits: ProviderCallLimits
    mode: 'synthetic-demo'
  }): SessionProvider
}

/** A-06 validates and writes one AgentEvent JSON line; awaited for backpressure. */
export interface EventSink {
  emit(event: AgentEvent): Promise<void>
}

/** Internal completion only: EOF ends the response; no new wire 'done' message. */
export type StreamCompletion =
  | { kind: 'clarification' }
  | { kind: 'terminal' }
  | { kind: 'disconnected' }

export type InvestigationResponse =
  /** Before stream headers: application/json, the existing ApiErrorResponse. */
  | { kind: 'error'; error: ApiErrorResponse }
  /** Cancellation was applied/recorded; HTTP 204, no body and no invented event. */
  | { kind: 'cancel-ack' }
  | {
      kind: 'stream'
      /** Single-use, awaited by HTTP after opening application/x-ndjson. */
      run(sink: EventSink): Promise<StreamCompletion>
    }

/**
 * A-06 parses ClientRequest, then invokes this injected handler.
 * A-07 owns authorization, request correlation, state, IDs and all event sequences.
 * cancel-investigation must bypass the active investigation's serialization lock.
 */
export type InvestigationHandler = (
  request: ClientRequest,
  context: { signal: AbortSignal },
) => Promise<InvestigationResponse>

/** Legacy test helper type only; a pure gate is no longer an investigation dependency. */
export type PublicationAuthorization =
  | { kind: 'application'; gate: PublicationGate }
  | { kind: 'test-only'; gate: PublicationGate }

/** A-07 factory dependencies; no concrete A-06 or A-08 module import required. */
export interface InvestigationDependencies {
  registry: ToolRegistry
  providers: ProviderFactory
  /** One retained application coordinator per investigation; missing fails closed. */
  publication?: (input: {
    investigationId: InvestigationId
    store: TrustedEvidenceStore
  }) => PublicationCoordinator
  budget: { maxUsdMicros: number; callLimits: ProviderCallLimits }
  mode: 'synthetic-demo'
}
