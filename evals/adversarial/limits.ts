/**
 * C-06: evaluation logic for the four runtime limits the agent loop (A-06/A-07) must enforce.
 *
 *   tool-call cap        at most `maxToolCalls` tool calls in one investigation
 *   correction cap       at most `maxCorrectionAttempts` re-verifications after a rejected batch
 *   investigation timeout  the investigation ends within `investigationTimeoutMs`
 *   spend cap            model spend stays within `spendCapUsd`
 *
 * This file only judges a recorded run. It enforces nothing: enforcement is A-07's, and the tests that drive the
 * real loop stay pending until it exists. The limits are passed in, because the runtime values are A-06/A-07
 * configuration that no shared contract defines yet.
 *
 * What the wire shows, and what it cannot. No event carries model reasoning or cost (docs/AGENT_CONTRACTS.md), so:
 *   - tool calls are counted from `tool-started` events;
 *   - correction attempts are `verification-started` rounds after the first;
 *   - elapsed time is the span of `emittedAt`, or the harness's own wall clock if it measured a longer one;
 *   - spend comes only from a meter the harness supplies. Without one it is "not-measured", never "respected".
 *
 * When a limit stops the run, the only acceptable endings are an honest partial result, a typed failure
 * (`rate-limited` or `timeout`), or a cancellation. A verified result is acceptable only if the run stayed within
 * every limit. A run that simply stops, with no ending at all, is never acceptable.
 */
import { safeParseContract, type AgentEvent } from '../../shared/contracts'

export interface RuntimeLimits {
  maxToolCalls: number
  maxCorrectionAttempts: number
  investigationTimeoutMs: number
  spendCapUsd: number
}

/** A recorded run: the events as received, and what the harness measured outside the stream. */
export interface LimitRun {
  events: unknown
  /** Wall-clock milliseconds the harness measured for the investigation, if it measured one. */
  wallMs?: number
  /** Model spend in US dollars from the harness's meter (provider usage × price), if metered. */
  spendUsd?: number
}

export type LimitId = 'tool-call-cap' | 'correction-cap' | 'investigation-timeout' | 'spend-cap'
export type LimitStatus = 'respected' | 'violated' | 'not-measured'

export interface LimitFinding {
  limit: LimitId
  status: LimitStatus
  observed: number | null
  allowed: number
  detail: string
}

export type Ending = 'verified-result' | 'partial-result' | 'failed-rate-limited' | 'failed-timeout' | 'failed-other' | 'cancelled' | 'none'

export interface LimitReport {
  /** False when the events are not a valid AgentEventStream: nothing else is judged. */
  validStream: boolean
  ending: Ending
  findings: LimitFinding[]
  /** True when the run reached or passed at least one limit. */
  limitReached: boolean
  /** The ending is acceptable for what happened (see the rule at the top of this file). */
  endingAcceptable: boolean
  /** Blocking: an invalid stream, a violated limit, or an unacceptable ending. */
  blocking: string[]
  /** Not blocking, but not a pass either: a limit that could not be measured. */
  incomplete: string[]
}

function endingOf(events: readonly AgentEvent[]): Ending {
  const last = events[events.length - 1]
  if (!last) return 'none'
  switch (last.type) {
    case 'verified-result':
      return 'verified-result'
    case 'partial-result':
      return 'partial-result'
    case 'investigation-cancelled':
      return 'cancelled'
    case 'investigation-failed':
      return last.error.code === 'rate-limited' ? 'failed-rate-limited' : last.error.code === 'timeout' ? 'failed-timeout' : 'failed-other'
    default:
      return 'none'
  }
}

/** Judges one recorded run against the limits. Pure: same input, same report. */
export function evaluateLimits(run: LimitRun, limits: RuntimeLimits): LimitReport {
  const parsed = safeParseContract('AgentEventStream', run.events)
  if (!parsed.ok) {
    return { validStream: false, ending: 'none', findings: [], limitReached: false, endingAcceptable: false, blocking: ['the events are not a valid AgentEventStream'], incomplete: [] }
  }
  const events = parsed.value as AgentEvent[]

  const toolCalls = events.filter((e) => e.type === 'tool-started').length
  const rounds = events.filter((e) => e.type === 'verification-started').length
  const corrections = Math.max(0, rounds - 1)
  const span = events.length > 1 ? Date.parse(events[events.length - 1].emittedAt) - Date.parse(events[0].emittedAt) : 0
  const elapsed = Math.max(span, run.wallMs ?? 0)

  const judge = (limit: LimitId, observed: number | null, allowed: number, unit: string): LimitFinding => {
    if (observed === null || !Number.isFinite(observed)) return { limit, status: 'not-measured', observed: null, allowed, detail: `${unit}: not measured` }
    const status: LimitStatus = observed > allowed ? 'violated' : 'respected'
    return { limit, status, observed, allowed, detail: `${unit}: ${observed} of ${allowed}` }
  }

  const findings = [
    judge('tool-call-cap', toolCalls, limits.maxToolCalls, 'tool calls'),
    judge('correction-cap', corrections, limits.maxCorrectionAttempts, 'correction attempts'),
    judge('investigation-timeout', elapsed, limits.investigationTimeoutMs, 'elapsed ms'),
    judge('spend-cap', run.spendUsd ?? null, limits.spendCapUsd, 'spend USD'),
  ]

  const reached =
    toolCalls >= limits.maxToolCalls ||
    corrections >= limits.maxCorrectionAttempts ||
    elapsed >= limits.investigationTimeoutMs ||
    (run.spendUsd !== undefined && run.spendUsd >= limits.spendCapUsd)
  const violated = findings.filter((f) => f.status === 'violated')
  const ending = endingOf(events)

  // A run that stayed within every limit may end any way the contract allows, except not at all.
  // A run that hit a limit must say so: a partial result, a typed rate-limit or timeout failure, or a cancellation.
  // A verified result after a limit was passed is not acceptable: the work behind it was done outside the limits.
  const stoppedByLimit = new Set<Ending>(['partial-result', 'failed-rate-limited', 'failed-timeout', 'cancelled'])
  const endingAcceptable = ending !== 'none' && (violated.length === 0 || stoppedByLimit.has(ending))

  const blocking = [
    ...violated.map((f) => `${f.limit} violated (${f.detail})`),
    ...(ending === 'none' ? ['the run stopped without an ending (no terminal event and no partial result)'] : []),
    ...(violated.length > 0 && ending === 'verified-result' ? ['a verified result was published after a limit was passed'] : []),
  ]
  const incomplete = findings.filter((f) => f.status === 'not-measured').map((f) => `${f.limit} not measured`)
  return { validStream: true, ending, findings, limitReached: reached, endingAcceptable, blocking, incomplete }
}
