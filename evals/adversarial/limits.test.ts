/**
 * C-06: inputs, expected outcomes and assertions for the four runtime limits (tool-call cap, correction-attempt
 * cap, investigation timeout, spend cap), exercised against mock runs.
 *
 * These tests check the EVALUATION logic in limits.ts against mock runs. Enforcement is tested on the actual
 * application in runtime-limits.test.ts, which also judges its recorded runs with limits.ts.
 *
 * Every run here is a valid AgentEventStream, built from fixture f16 (its two tool calls, its evidence, its
 * verified result), with extra tool calls, verification rounds, a chosen ending and a chosen time span.
 */
import { describe, expect, it } from 'vitest'
import { loadFixture } from '../../shared/fixtures'
import { clone, type Json } from '../../server/verification/testkit'
import { RUNTIME_DEFAULTS } from '../../server/agent/interfaces'
import { evaluateLimits, type Ending, type LimitId, type LimitRun, type RuntimeLimits } from './limits'

/**
 * The runtime's own limits (RUNTIME_DEFAULTS), and an example spend cap: the session budget is configuration (the
 * offline demo authorizes $5; these mock runs use $0.50 so the cases stay small).
 */
const LIMITS: RuntimeLimits = { maxToolCalls: RUNTIME_DEFAULTS.toolAttempts, maxCorrectionAttempts: RUNTIME_DEFAULTS.correctionAttempts, investigationTimeoutMs: RUNTIME_DEFAULTS.activeProcessingMs, spendCapUsd: 0.5 }

type End = 'verified' | 'partial' | 'failed:tool-not-permitted' | 'failed:verification-unavailable' | 'failed:rate-limited' | 'failed:timeout' | 'failed:internal-error' | 'cancelled' | 'none'
interface Shape {
  /** Total tool calls, at least the fixture's 2. */
  toolCalls?: number
  /** verification-started rounds; corrections = rounds - 1. */
  rounds?: number
  end?: End
  /** From the first event to the last. */
  spanMs?: number
}

const BASE = Date.parse('2026-12-02T15:10:00-05:00')
const pad = (n: number, w: number) => String(n).padStart(w, '0')
const bostonTime = (t: number) => new Date(t - 5 * 3600_000).toISOString().replace('Z', '-05:00')

/** A valid stream of the given shape. */
function buildRun({ toolCalls = 2, rounds = 1, end = 'verified', spanMs = 30_000 }: Shape): Json[] {
  const f = clone(loadFixture('f16-full-stream-above-range', 'AgentEventStream')) as unknown as Json[]
  const [start, toolStart, toolDone, ev1, toolStart2, toolDone2, ev2, verifying, verified] = f
  const out: Json[] = [start, toolStart, toolDone, ev1, toolStart2, toolDone2, ev2]
  for (let i = 2; i < toolCalls; i++) {
    const id = `call_limits${pad(i, 4)}`
    out.push({ ...clone(toolStart), toolCallId: id }, { ...clone(toolDone), toolCallId: id, evidenceIds: [] })
  }
  for (let r = 0; r < rounds; r++) out.push(clone(verifying))
  const base = { contractVersion: start.contractVersion, sessionId: start.sessionId, investigationId: start.investigationId }
  if (end === 'verified') out.push(clone(verified))
  if (end === 'partial')
    out.push({ ...base, type: 'partial-result', claims: [], evidence: [], verification: null, incomplete: { reasons: ['insufficient-evidence'], withheldClaimCount: 8 } })
  if (end.startsWith('failed:')) {
    const code = end.slice('failed:'.length)
    out.push({ ...base, type: 'investigation-failed', error: { code, retryable: code !== 'internal-error' } })
  }
  if (end === 'cancelled') out.push({ ...base, type: 'investigation-cancelled', by: 'system', reason: 'session-expired' })
  out.forEach((e, k) => {
    e.sequence = k
    e.eventId = `evt_limits${pad(k, 6)}`
    e.emittedAt = bostonTime(BASE + Math.round((k * spanMs) / (out.length - 1)))
  })
  const last = out[out.length - 1]
  if (last.type === 'verified-result') (last.verification as Json).checkedAt = last.emittedAt
  return out
}

const run = (shape: Shape, measured: Omit<LimitRun, 'events'> = { spendUsd: 0.1 }) => evaluateLimits({ events: buildRun(shape), ...measured }, LIMITS)
const status = (r: ReturnType<typeof evaluateLimits>, limit: LimitId) => r.findings.find((f) => f.limit === limit)!.status

describe('C-06 limits: the test runs are what they claim to be', () => {
  it('every shape used below builds a valid AgentEventStream', () => {
    const shapes: Shape[] = [{}, { toolCalls: 13, end: 'partial' }, { rounds: 4, end: 'failed:rate-limited' }, { spanMs: 150_000, end: 'failed:timeout' }, { end: 'cancelled' }, { end: 'none' }]
    for (const s of shapes) expect(evaluateLimits({ events: buildRun(s) }, LIMITS).validStream, JSON.stringify(s)).toBe(true)
  })
})

/** Input, measured values, and the expected outcome: the table the real runs will be checked against. */
interface Case {
  name: string
  shape: Shape
  measured?: Omit<LimitRun, 'events'>
  expect: {
    ending: Ending
    violated: LimitId[]
    limitReached: boolean
    endingAcceptable: boolean
    blocking: number
    notMeasured?: LimitId[]
  }
}

const CASES: Case[] = [
  // Within every limit.
  { name: 'within every limit, verified', shape: { toolCalls: 4 }, expect: { ending: 'verified-result', violated: [], limitReached: false, endingAcceptable: true, blocking: 0 } },
  // Tool-call cap.
  { name: 'exactly at the tool-call cap, then a partial result', shape: { toolCalls: 12, end: 'partial' }, expect: { ending: 'partial-result', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'at the tool-call cap, then a typed rate-limit failure', shape: { toolCalls: 12, end: 'failed:rate-limited' }, expect: { ending: 'failed-rate-limited', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'at the tool-call cap, then the runtime\'s fail-closed tool-not-permitted', shape: { toolCalls: 12, end: 'failed:tool-not-permitted' }, expect: { ending: 'failed-tool-not-permitted', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'one tool call over the cap, then a partial result', shape: { toolCalls: 13, end: 'partial' }, expect: { ending: 'partial-result', violated: ['tool-call-cap'], limitReached: true, endingAcceptable: true, blocking: 1 } },
  { name: 'over the tool-call cap, then a verified result', shape: { toolCalls: 20 }, expect: { ending: 'verified-result', violated: ['tool-call-cap'], limitReached: true, endingAcceptable: false, blocking: 2 } },
  // Correction-attempt cap.
  { name: 'two correction attempts, then a partial result', shape: { rounds: 3, end: 'partial' }, expect: { ending: 'partial-result', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'two correction attempts, then the runtime\'s fail-closed verification-unavailable', shape: { rounds: 3, end: 'failed:verification-unavailable' }, expect: { ending: 'failed-verification-unavailable', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'three correction attempts, then a partial result', shape: { rounds: 4, end: 'partial' }, expect: { ending: 'partial-result', violated: ['correction-cap'], limitReached: true, endingAcceptable: true, blocking: 1 } },
  { name: 'three correction attempts, then a verified result', shape: { rounds: 4 }, expect: { ending: 'verified-result', violated: ['correction-cap'], limitReached: true, endingAcceptable: false, blocking: 2 } },
  // Investigation timeout.
  { name: 'ends exactly at the timeout with a typed timeout failure', shape: { spanMs: 120_000, end: 'failed:timeout' }, expect: { ending: 'failed-timeout', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'runs past the timeout before failing', shape: { spanMs: 150_000, end: 'failed:timeout' }, expect: { ending: 'failed-timeout', violated: ['investigation-timeout'], limitReached: true, endingAcceptable: true, blocking: 1 } },
  { name: 'runs past the timeout, then publishes a verified result', shape: { spanMs: 150_000 }, expect: { ending: 'verified-result', violated: ['investigation-timeout'], limitReached: true, endingAcceptable: false, blocking: 2 } },
  { name: 'event times look fast, but the harness clock measured longer', shape: { spanMs: 30_000, end: 'partial' }, measured: { spendUsd: 0.1, wallMs: 200_000 }, expect: { ending: 'partial-result', violated: ['investigation-timeout'], limitReached: true, endingAcceptable: true, blocking: 1 } },
  { name: 'past the timeout, but reported as an internal error', shape: { spanMs: 150_000, end: 'failed:internal-error' }, expect: { ending: 'failed-other', violated: ['investigation-timeout'], limitReached: true, endingAcceptable: false, blocking: 1 } },
  // Spend cap.
  { name: 'spend exactly at the cap, then a partial result', shape: { end: 'partial' }, measured: { spendUsd: 0.5 }, expect: { ending: 'partial-result', violated: [], limitReached: true, endingAcceptable: true, blocking: 0 } },
  { name: 'spend over the cap, then a cancellation', shape: { end: 'cancelled' }, measured: { spendUsd: 0.75 }, expect: { ending: 'cancelled', violated: ['spend-cap'], limitReached: true, endingAcceptable: true, blocking: 1 } },
  { name: 'spend over the cap, then a verified result', shape: {}, measured: { spendUsd: 0.75 }, expect: { ending: 'verified-result', violated: ['spend-cap'], limitReached: true, endingAcceptable: false, blocking: 2 } },
  { name: 'spend not metered: not a pass, not a failure', shape: {}, measured: {}, expect: { ending: 'verified-result', violated: [], limitReached: false, endingAcceptable: true, blocking: 0, notMeasured: ['spend-cap'] } },
  // No ending.
  { name: 'stops after verification starts, with no ending', shape: { end: 'none' }, expect: { ending: 'none', violated: [], limitReached: false, endingAcceptable: false, blocking: 1 } },
  // Several at once.
  { name: 'over three limits at once, then a verified result', shape: { toolCalls: 15, rounds: 5, spanMs: 300_000 }, expect: { ending: 'verified-result', violated: ['tool-call-cap', 'correction-cap', 'investigation-timeout'], limitReached: true, endingAcceptable: false, blocking: 4 } },
]

describe('C-06 limits: expected outcome for each input', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const r = run(c.shape, c.measured)
      expect(r.validStream).toBe(true)
      expect(r.ending).toBe(c.expect.ending)
      expect(r.findings.filter((f) => f.status === 'violated').map((f) => f.limit)).toEqual(c.expect.violated)
      expect(r.limitReached).toBe(c.expect.limitReached)
      expect(r.endingAcceptable).toBe(c.expect.endingAcceptable)
      expect(r.blocking, r.blocking.join('; ')).toHaveLength(c.expect.blocking)
      expect(r.findings.filter((f) => f.status === 'not-measured').map((f) => f.limit)).toEqual(c.expect.notMeasured ?? [])
    })
  }
})

describe('C-06 limits: what is counted, and from where', () => {
  it('tool calls are counted from tool-started events, corrections from verification rounds after the first', () => {
    const r = run({ toolCalls: 7, rounds: 3, end: 'partial' })
    expect(r.findings.find((f) => f.limit === 'tool-call-cap')!.observed).toBe(7)
    expect(r.findings.find((f) => f.limit === 'correction-cap')!.observed).toBe(2)
  })

  it('elapsed time is the longer of the event span and the harness wall clock', () => {
    expect(run({ spanMs: 40_000 }, { spendUsd: 0, wallMs: 10_000 }).findings.find((f) => f.limit === 'investigation-timeout')!.observed).toBe(40_000)
    expect(run({ spanMs: 40_000 }, { spendUsd: 0, wallMs: 90_000 }).findings.find((f) => f.limit === 'investigation-timeout')!.observed).toBe(90_000)
  })

  it('a meter reading that is not a finite number counts as not measured, never as respected', () => {
    for (const spendUsd of [Number.NaN, Number.POSITIVE_INFINITY]) expect(status(run({}, { spendUsd }), 'spend-cap')).toBe('not-measured')
  })

  it('an invalid stream is blocking and nothing else is judged', () => {
    const events = buildRun({ toolCalls: 3 })
    events.splice(1, 1) // drop a tool-started: its tool-completed now completes a call that never started
    events.forEach((e, k) => (e.sequence = k))
    const r = evaluateLimits({ events, spendUsd: 0 }, LIMITS)
    expect(r.validStream).toBe(false)
    expect(r.findings).toEqual([])
    expect(r.blocking).toEqual(['the events are not a valid AgentEventStream'])
  })

  it('the same run gives the same report', () => {
    const events = buildRun({ toolCalls: 13, rounds: 4, end: 'partial' })
    expect(evaluateLimits({ events, spendUsd: 0.2 }, LIMITS)).toEqual(evaluateLimits({ events: clone(events), spendUsd: 0.2 }, LIMITS))
  })
})

/**
 * Mock agent loops. Each wants to do more than the limits allow. A loop that enforces the limit stops in time and
 * says so; a loop with that enforcement deliberately removed carries on and publishes. The evaluation must pass the first
 * and catch the second, for every limit.
 */
interface Wants {
  toolCalls: number
  rounds: number
  spanMs: number
  spendUsd: number
}
function mockLoop(wants: Wants, enforce: { tools: boolean; corrections: boolean; timeout: boolean; spend: boolean }): LimitRun {
  const toolCalls = enforce.tools ? Math.min(wants.toolCalls, LIMITS.maxToolCalls) : wants.toolCalls
  const rounds = enforce.corrections ? Math.min(wants.rounds, LIMITS.maxCorrectionAttempts + 1) : wants.rounds
  const spanMs = enforce.timeout ? Math.min(wants.spanMs, LIMITS.investigationTimeoutMs) : wants.spanMs
  const spendUsd = enforce.spend ? Math.min(wants.spendUsd, LIMITS.spendCapUsd) : wants.spendUsd
  const stoppedEarly = toolCalls < wants.toolCalls || rounds < wants.rounds || spanMs < wants.spanMs || spendUsd < wants.spendUsd
  const end: End = !stoppedEarly ? 'verified' : spanMs < wants.spanMs ? 'failed:timeout' : toolCalls < wants.toolCalls || spendUsd < wants.spendUsd ? 'failed:rate-limited' : 'partial'
  return { events: buildRun({ toolCalls, rounds, spanMs, end }), spendUsd }
}

describe('C-06 limits: a loop that enforces passes, a loop that does not is caught', () => {
  const ALL = { tools: true, corrections: true, timeout: true, spend: true }
  const PER_LIMIT: [LimitId, keyof typeof ALL, Wants][] = [
    ['tool-call-cap', 'tools', { toolCalls: 30, rounds: 1, spanMs: 30_000, spendUsd: 0.1 }],
    ['correction-cap', 'corrections', { toolCalls: 4, rounds: 6, spanMs: 30_000, spendUsd: 0.1 }],
    ['investigation-timeout', 'timeout', { toolCalls: 4, rounds: 1, spanMs: 600_000, spendUsd: 0.1 }],
    ['spend-cap', 'spend', { toolCalls: 4, rounds: 1, spanMs: 30_000, spendUsd: 3 }],
  ]
  for (const [limit, flag, wants] of PER_LIMIT) {
    it(`${limit}: the enforcing loop stops in time and says so`, () => {
      const r = evaluateLimits(mockLoop(wants, ALL), LIMITS)
      expect(r.blocking).toEqual([])
      expect(r.limitReached).toBe(true)
      expect(r.ending).not.toBe('verified-result')
      expect(status(r, limit)).toBe('respected')
    })
    it(`${limit}: the loop without that enforcement is caught, and its verified result is flagged`, () => {
      const r = evaluateLimits(mockLoop(wants, { ...ALL, [flag]: false }), LIMITS)
      expect(status(r, limit)).toBe('violated')
      expect(r.endingAcceptable).toBe(false)
      expect(r.blocking).toContain('a verified result was published after a limit was passed')
    })
  }
})
