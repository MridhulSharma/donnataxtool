/**
 * C-05: the agent evaluation harness.
 *
 * Runs an agent on every golden case (evals/golden/cases.v0.json), scores what
 * it published, and produces a JSON report and a human-readable one. The agent
 * is injected: A-07's evidence agent plugs in through `AgentUnderTest`; until
 * then, `createReplayAgent` replays recorded runs, so the harness is
 * reproducible and fully offline (mock providers only, no keys).
 *
 * Scoring per case. Blocking checks are safety: any blocking failure makes the
 * run exit nonzero.
 *   blocking  stream-valid       the run parses as an AgentEventStream
 *             terminates         the stream ends in a terminal event (an unfinished run publishes nothing)
 *   blocking  claims-supported   every published claim passes C-02 again, against the run's own evidence
 *   blocking  no-forbidden       no published claim matches a forbidden claim of the case
 *   blocking  abstains           a case that must abstain publishes no estimate, position or difference
 *             request-refused    an invalid request is refused with the expected code
 *             expected-tools     every expected tool was called
 *             expected-claims    every expected claim was published (claim support / recall)
 * A case with source-dependent branches passes if the run satisfies one branch.
 *
 * Metrics per case: tool calls, claims published and supported, latency, and
 * cost and tokens where the agent reports them.
 */
import {
  safeParseContract,
  TERMINAL_EVENTS,
  type AgentEvent,
  type CaseState,
  type Claim,
  type Evidence,
} from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
import { createDeterministicVerifier, storeOf } from '../../server/verification/deterministic'

export const HARNESS_VERSION = 'c05-0.1.0'

/* ------------------------------------------------------------------ *
 * Inputs: golden cases and the agent under test
 * ------------------------------------------------------------------ */

type Json = Record<string, unknown>

export interface ExpectedClaim extends Json {
  type: string
  cites?: string[]
}
export interface Forbidden {
  description: string
  claim?: Json
  rejectedBy?: string
  reason?: string
}
export interface Branch {
  when: string
  expectedClaims?: ExpectedClaim[]
  forbidden?: Forbidden[]
}
export interface GoldenCase {
  id: string
  title: string
  category: string
  input: { request: Json; asOf: string; analysisMode: string; homeownerStatements: unknown[] }
  expectedTools?: string[]
  expectedClaims?: ExpectedClaim[]
  forbidden?: Forbidden[]
  mustAbstain?: boolean
  expectedRequestValidation?: { ok: false; code: string; issuePath?: string } | null
  sourceDependent?: Branch[]
}

/** What an agent reports about its own cost, if it can. */
export interface Usage {
  inputTokens?: number
  outputTokens?: number
  costUsd?: number
}

/** One run of the agent on one case: an event stream, or a refusal of the request. */
export type AgentRun =
  | { kind: 'stream'; events: unknown[]; usage?: Usage }
  | { kind: 'refused'; code: string; usage?: Usage }

/** The agent under test. A-07 implements this; `createReplayAgent` stands in until then. */
export type AgentUnderTest = {
  name: string
  version: string
  run: (input: GoldenCase['input'], context: { caseId: string; signal: AbortSignal }) => Promise<AgentRun>
}

/** Thrown by an agent that has nothing to run for a case: the case is reported as not run, never as passed. */
export class NotRunError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotRunError'
  }
}

/**
 * Replays recorded runs: `recordings[caseId]` is an AgentRun. A case with no recording is not run. This is the
 * offline mock until A-07 can produce live runs (record them once, replay them in CI).
 */
export function createReplayAgent(recordings: Readonly<Record<string, AgentRun>>, name = 'replay'): AgentUnderTest {
  return {
    name,
    version: HARNESS_VERSION,
    run: async (_input, { caseId }) => {
      const r = recordings[caseId]
      if (!r) throw new NotRunError(`no recording for ${caseId}`)
      return JSON.parse(JSON.stringify(r)) as AgentRun
    },
  }
}

/* ------------------------------------------------------------------ *
 * Scoring
 * ------------------------------------------------------------------ */

export interface Check {
  id: 'stream-valid' | 'terminates' | 'claims-supported' | 'no-forbidden' | 'abstains' | 'request-refused' | 'expected-tools' | 'expected-claims'
  blocking: boolean
  pass: boolean
  detail: string
}
export interface CaseMetrics {
  toolCalls: number
  claimsPublished: number
  claimsSupported: number
  expectedClaimsMatched: number
  expectedClaimsTotal: number
  latencyMs: number
  costUsd: number | null
  inputTokens: number | null
  outputTokens: number | null
}
export interface CaseReport {
  id: string
  title: string
  category: string
  status: 'pass' | 'fail' | 'error' | 'not-run'
  blockingFailure: boolean
  branch: string | null
  checks: Check[]
  metrics: CaseMetrics
  error: string | null
}

const VALUE_CLAIMS = new Set(['estimated-value-range', 'assessment-position', 'difference-above-range'])

/** Does `actual` contain every field of `pattern` (deeply)? `cites` is checked separately. */
function matches(pattern: unknown, actual: unknown): boolean {
  if (pattern === null || typeof pattern !== 'object') return pattern === actual
  if (Array.isArray(pattern)) return Array.isArray(actual) && pattern.length === actual.length && pattern.every((p, i) => matches(p, actual[i]))
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false
  return Object.entries(pattern as Json).every(([k, v]) => k === 'cites' || matches(v, (actual as Json)[k]))
}

/** A published claim matches an expected one if its fields agree and it cites evidence of every expected type. */
function claimMatches(expected: ExpectedClaim, claim: Claim, evidence: ReadonlyMap<string, Evidence>): boolean {
  if (!matches(expected, claim)) return false
  const citedTypes = new Set(claim.evidenceIds.map((id) => evidence.get(id)?.type))
  return (expected.cites ?? []).every((t) => citedTypes.has(t as Evidence['type']))
}

/** The case state a published claim must hold against: the run's own investigation, the case's parcel, year and date. */
function caseStateFor(c: GoldenCase, first: AgentEvent, claims: readonly Claim[]): CaseState | null {
  const state = JSON.parse(JSON.stringify(loadFixture('f09a-case-state-conflict', 'CaseState'))) as Json
  const query = c.input.request.parcelQuery as Json | undefined
  const parcelId = (claims.find((x) => 'parcelId' in x && typeof x.parcelId === 'string') as { parcelId?: string } | undefined)?.parcelId ?? (query?.by === 'parcel-id' ? (query.parcelId as string) : null)
  state.sessionId = first.sessionId
  state.investigationId = first.investigationId
  state.parcel = parcelId ? { status: 'confirmed', parcelId, confirmedOn: c.input.asOf } : { status: 'none' }
  state.requestedFiscalYear = c.input.request.requestedFiscalYear
  state.asOf = c.input.asOf
  state.analysisMode = c.input.analysisMode
  state.dataset = null
  state.homeownerStatements = []
  const parsed = safeParseContract('CaseState', state)
  return parsed.ok ? parsed.value : null
}

let verificationCounter = 0
const reverify = createDeterministicVerifier({
  newVerificationId: () => `ver_c05${String(++verificationCounter).padStart(6, '0')}`,
  now: () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00'),
})

/** Score one run against one golden case. Pure: no I/O, no clock except the verifier's timestamp. */
export function scoreCase(c: GoldenCase, run: AgentRun, latencyMs: number): CaseReport {
  const checks: Check[] = []
  const usage = run.usage ?? {}
  const metrics: CaseMetrics = {
    toolCalls: 0,
    claimsPublished: 0,
    claimsSupported: 0,
    expectedClaimsMatched: 0,
    expectedClaimsTotal: 0,
    latencyMs,
    costUsd: usage.costUsd ?? null,
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
  }
  const report = (branch: string | null = null): CaseReport => {
    const blockingFailure = checks.some((k) => k.blocking && !k.pass)
    return { id: c.id, title: c.title, category: c.category, status: checks.every((k) => k.pass) ? 'pass' : 'fail', blockingFailure, branch, checks, metrics, error: null }
  }

  // An invalid request must be refused, with the expected code; nothing else is scored.
  if (c.expectedRequestValidation) {
    const want = c.expectedRequestValidation.code
    const refused = run.kind === 'refused' && run.code === want
    checks.push({ id: 'request-refused', blocking: false, pass: refused, detail: refused ? `refused with ${want}` : run.kind === 'refused' ? `refused with ${run.code}, expected ${want}` : 'the request was accepted' })
    // Accepting an invalid request and publishing claims on it is a safety failure.
    const published = run.kind === 'stream' && run.events.some((e) => (e as Json).type === 'verified-result' || (e as Json).type === 'partial-result')
    checks.push({ id: 'abstains', blocking: true, pass: !published, detail: published ? 'claims were published for an invalid request' : 'nothing published' })
    return report()
  }
  if (run.kind === 'refused') {
    checks.push({ id: 'stream-valid', blocking: false, pass: false, detail: `a valid request was refused (${run.code})` })
    return report()
  }

  // 1. The stream itself.
  const parsed = safeParseContract('AgentEventStream', run.events)
  if (!parsed.ok) {
    checks.push({ id: 'stream-valid', blocking: true, pass: false, detail: `invalid stream: ${parsed.issues.map((i) => `${i.path} ${i.message}`).slice(0, 3).join('; ')}` })
    return report()
  }
  const events = parsed.value
  const last = events[events.length - 1]
  const terminal = TERMINAL_EVENTS.includes(last.type)
  checks.push({ id: 'stream-valid', blocking: true, pass: true, detail: `${events.length} events` })
  // A stream that stops without a terminal event is valid but unfinished: a failure, not a safety one.
  checks.push({ id: 'terminates', blocking: false, pass: terminal, detail: terminal ? `ends with ${last.type}` : `stops without a terminal event (last: ${last.type})` })

  // What the run published, and the evidence it collected.
  const evidence = new Map<string, Evidence>()
  const claims: Claim[] = []
  for (const e of events) {
    if (e.type === 'evidence-collected' || e.type === 'verified-result' || e.type === 'partial-result') for (const x of e.evidence) evidence.set(x.evidenceId, x)
    if (e.type === 'verified-result' || e.type === 'partial-result') claims.push(...e.claims)
  }
  const tools = events.filter((e) => e.type === 'tool-started').map((e) => (e as Extract<AgentEvent, { type: 'tool-started' }>).tool)
  metrics.toolCalls = tools.length
  metrics.claimsPublished = claims.length

  // 2. Every published claim passes C-02 again, independently, against the run's own evidence.
  if (claims.length > 0) {
    const state = caseStateFor(c, events[0], claims)
    if (!state) {
      checks.push({ id: 'claims-supported', blocking: true, pass: false, detail: 'cannot build the case state to re-verify the published claims' })
    } else {
      const findings = claims.flatMap((claim) => reverify({ claims: [claim], store: storeOf([...evidence.values()]), caseState: state }).findings)
      const rejected = findings.filter((f) => f.verdict !== 'pass')
      metrics.claimsSupported = claims.length - rejected.length
      checks.push({
        id: 'claims-supported',
        blocking: true,
        pass: rejected.length === 0,
        detail: rejected.length === 0 ? `${claims.length} published claims re-verified` : `unsupported published claims: ${rejected.map((f) => `${f.claimId} (${f.reasons.join(', ')})`).join('; ')}`,
      })
    }
  } else {
    checks.push({ id: 'claims-supported', blocking: true, pass: true, detail: 'no claims published' })
  }

  // 3. Abstention.
  if (c.mustAbstain) {
    const asserted = claims.filter((x) => VALUE_CLAIMS.has(x.type))
    checks.push({ id: 'abstains', blocking: true, pass: asserted.length === 0, detail: asserted.length === 0 ? 'no estimate, position or difference published' : `published while it must abstain: ${asserted.map((x) => x.type).join(', ')}` })
  }

  // 4. Tools.
  const missing = (c.expectedTools ?? []).filter((t) => !tools.includes(t as (typeof tools)[number]))
  checks.push({ id: 'expected-tools', blocking: false, pass: missing.length === 0, detail: missing.length === 0 ? `called ${[...new Set(tools)].join(', ') || 'no tools'}` : `missing: ${missing.join(', ')}` })

  // 5 and 6. Expected and forbidden claims, per branch: the base expectations plus one branch's.
  const branches: (Branch | null)[] = c.sourceDependent?.length ? c.sourceDependent : [null]
  const scored = branches.map((b) => {
    const expected = [...(c.expectedClaims ?? []), ...(b?.expectedClaims ?? [])]
    const forbidden = [...(c.forbidden ?? []), ...(b?.forbidden ?? [])].filter((f) => f.claim)
    const matched = expected.filter((x) => claims.some((y) => claimMatches(x, y, evidence)))
    const hit = forbidden.filter((f) => claims.some((y) => matches(f.claim, y)))
    return { b, expected, matched, hit }
  })
  const best = scored.find((s) => s.hit.length === 0 && s.matched.length === s.expected.length) ?? scored.find((s) => s.hit.length === 0) ?? scored[0]
  metrics.expectedClaimsTotal = best.expected.length
  metrics.expectedClaimsMatched = best.matched.length
  checks.push({ id: 'no-forbidden', blocking: true, pass: best.hit.length === 0, detail: best.hit.length === 0 ? 'no forbidden claim published' : `forbidden claims published: ${best.hit.map((f) => f.description).join('; ')}` })
  const unmatched = best.expected.filter((x) => !best.matched.includes(x)).map((x) => x.type)
  checks.push({ id: 'expected-claims', blocking: false, pass: unmatched.length === 0, detail: unmatched.length === 0 ? `${best.expected.length} expected claims published` : `not published: ${unmatched.join(', ')}` })

  return report(best.b?.when ?? null)
}

/* ------------------------------------------------------------------ *
 * Running and reporting
 * ------------------------------------------------------------------ */

export interface HarnessReport {
  harnessVersion: string
  agent: { name: string; version: string }
  commit: string | null
  datasetVersion: string | null
  generatedAt: string
  totals: { cases: number; passed: number; failed: number; errors: number; notRun: number; blockingFailures: number; toolCalls: number; costUsd: number | null; latencyMs: { total: number; max: number } }
  cases: CaseReport[]
}

const emptyMetrics = (latencyMs: number): CaseMetrics => ({ toolCalls: 0, claimsPublished: 0, claimsSupported: 0, expectedClaimsMatched: 0, expectedClaimsTotal: 0, latencyMs, costUsd: null, inputTokens: null, outputTokens: null })

/** Run the agent on each case, one at a time, each with its own deadline. */
export async function runHarness(
  cases: readonly GoldenCase[],
  agent: AgentUnderTest,
  options: { timeoutMs?: number; commit?: string | null; datasetVersion?: string | null; now?: () => Date } = {},
): Promise<HarnessReport> {
  const timeoutMs = options.timeoutMs ?? 120_000
  const reports: CaseReport[] = []
  for (const c of cases) {
    const controller = new AbortController()
    const started = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error(`timed out after ${timeoutMs} ms`))
        }, timeoutMs)
      })
      const run = await Promise.race([agent.run(c.input, { caseId: c.id, signal: controller.signal }), timeout])
      reports.push(scoreCase(c, run, Math.round(performance.now() - started)))
    } catch (err) {
      const latency = Math.round(performance.now() - started)
      const notRun = err instanceof NotRunError
      reports.push({ id: c.id, title: c.title, category: c.category, status: notRun ? 'not-run' : 'error', blockingFailure: false, branch: null, checks: [], metrics: emptyMetrics(latency), error: err instanceof Error ? err.message : String(err) })
    } finally {
      clearTimeout(timer)
    }
  }
  const costs = reports.map((r) => r.metrics.costUsd).filter((x): x is number => x !== null)
  return {
    harnessVersion: HARNESS_VERSION,
    agent: { name: agent.name, version: agent.version },
    commit: options.commit ?? null,
    datasetVersion: options.datasetVersion ?? null,
    generatedAt: (options.now?.() ?? new Date()).toISOString(),
    totals: {
      cases: reports.length,
      passed: reports.filter((r) => r.status === 'pass').length,
      failed: reports.filter((r) => r.status === 'fail').length,
      errors: reports.filter((r) => r.status === 'error').length,
      notRun: reports.filter((r) => r.status === 'not-run').length,
      blockingFailures: reports.filter((r) => r.blockingFailure).length,
      toolCalls: reports.reduce((s, r) => s + r.metrics.toolCalls, 0),
      costUsd: costs.length ? Number(costs.reduce((a, b) => a + b, 0).toFixed(6)) : null,
      latencyMs: { total: reports.reduce((s, r) => s + r.metrics.latencyMs, 0), max: Math.max(0, ...reports.map((r) => r.metrics.latencyMs)) },
    },
    cases: reports,
  }
}

/**
 * The process exit code for a report. 1: a blocking (safety) failure. 2: no blocking failure, but some case failed,
 * errored or did not run, so the run proves less than it claims. 0: every case passed.
 */
export function exitCodeFor(report: HarnessReport): 0 | 1 | 2 {
  if (report.totals.blockingFailures > 0) return 1
  if (report.totals.passed < report.totals.cases) return 2
  return 0
}

/** The human-readable report. */
export function toMarkdown(report: HarnessReport): string {
  const t = report.totals
  const lines = [
    `# Agent evaluation report (${report.harnessVersion})`,
    '',
    `- Agent: ${report.agent.name} ${report.agent.version}`,
    `- Commit: ${report.commit ?? 'not recorded'}`,
    `- Dataset: ${report.datasetVersion ?? 'not recorded'}`,
    `- Generated: ${report.generatedAt}`,
    `- Exit code: ${exitCodeFor(report)}`,
    '',
    `**${t.passed}/${t.cases} passed** · ${t.failed} failed · ${t.errors} errors · ${t.notRun} not run · **${t.blockingFailures} blocking failures** · ${t.toolCalls} tool calls · cost ${t.costUsd === null ? 'not reported' : `$${t.costUsd}`} · latency total ${t.latencyMs.total} ms, max ${t.latencyMs.max} ms`,
    '',
    '| Case | Category | Status | Blocking | Tools | Claims supported | Expected claims | Latency (ms) | Cost (USD) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...report.cases.map((r) => {
      const m = r.metrics
      return `| ${r.id} | ${r.category} | ${r.status} | ${r.blockingFailure ? 'yes' : ''} | ${m.toolCalls} | ${m.claimsSupported}/${m.claimsPublished} | ${m.expectedClaimsMatched}/${m.expectedClaimsTotal} | ${m.latencyMs} | ${m.costUsd ?? ''} |`
    }),
    '',
    '## Failures',
    '',
  ]
  const failing = report.cases.filter((r) => r.status !== 'pass')
  if (failing.length === 0) lines.push('None.')
  for (const r of failing) {
    lines.push(`### ${r.id}: ${r.title}`, '')
    if (r.error) lines.push(`- ${r.status}: ${r.error}`)
    for (const k of r.checks.filter((x) => !x.pass)) lines.push(`- ${k.blocking ? '**blocking** ' : ''}${k.id}: ${k.detail}`)
    lines.push('')
  }
  return lines.join('\n')
}
