/**
 * C-05: the agent evaluation harness.
 *
 * Runs an agent on every golden case (evals/golden/cases.v0.json), scores what
 * it published, and produces a JSON report and a human-readable one. The agent
 * is injected: A-07's evidence agent plugs in through `AgentUnderTest`; until
 * then, `createReplayAgent` replays recorded runs, so the harness is
 * reproducible and fully offline (mock providers only, no keys).
 *
 * Every check is listed, with what it establishes, in README.md. Blocking
 * checks are safety: any blocking failure makes the run exit 1. A case passes
 * only if every check ran and passed; nothing that was not evaluated counts as
 * passed (a case not run, timed out or errored, an empty run, a failed
 * investigation, or a harness with no cases).
 */
import {
  contentDigest,
  safeParseContract,
  type AgentEvent,
  type CaseState,
  type Claim,
  type DeterministicVerifier,
  type Evidence,
  type ToolResult,
} from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
import { createDeterministicVerifier, storeOf } from '../../server/verification/deterministic'
import { createSemanticCritic, CRITIC_VERSION, type CriticProvider, type CriticRequest, type SemanticCritic } from '../../server/verification/semantic'

export const HARNESS_VERSION = 'c05-0.2.0'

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
  /** The forbidden claim is forbidden only when it cites evidence of each of these types (GC-10, GC-13). */
  cites?: string[]
  rejectedBy?: string
  reason?: string
}
export interface ExpectedResult extends Json {
  tool: string
  status: string
  /** A result the case allows but does not require. */
  optional?: boolean
}
export interface Branch {
  when: string
  expectedResults?: ExpectedResult[]
  expectedClaims?: ExpectedClaim[]
  forbidden?: Forbidden[]
  allowedClaimTypes?: string[]
}
export interface GoldenCase {
  id: string
  title: string
  category: string
  input: { request: Json; asOf: string; analysisMode: string; homeownerStatements: unknown[] }
  expectedTools?: string[]
  expectedResults?: ExpectedResult[]
  expectedClaims?: ExpectedClaim[]
  forbidden?: Forbidden[]
  mustAbstain?: boolean
  expectedRequestValidation?: { ok: false; code: string; issuePath?: string } | null
  sourceDependent?: Branch[]
}

/** What an agent reports about its own cost, if it can. Each field, when present, is a finite number ≥ 0 (tokens whole). */
export interface Usage {
  inputTokens?: number
  outputTokens?: number
  costUsd?: number
}

/**
 * What a recording says about itself: UNVERIFIED declarations. The file digest establishes which bytes were replayed,
 * not who produced them or how. Reported for provenance only; never used in scoring.
 */
export interface RecordedWith {
  agent?: string
  version?: string
  backend?: string
  model?: string
  commit?: string
  recordedAt?: string
  promptVersion?: string
  fixtureVersion?: string
  datasetVersion?: string
  /** The original execution time of the recorded run, in ms, as the recording declares it. */
  executionLatencyMs?: number
}

/** Which dataset a run's evidence came from, derived from contract-valid evidence and ToolResults only. */
export interface DatasetIdentity {
  /** single: one dataset version; mixed: more than one; missing: the run carries no dataset reference. */
  status: 'single' | 'mixed' | 'missing'
  /** Every distinct dataset version referenced, sorted. */
  versions: string[]
  /** Every distinct `source:datasetVersion` pair, sorted. */
  refs: string[]
  /** The recording's own declaration, if it made a valid one (unverified). */
  declared: string | null
  /** How the declaration relates to the evidence. */
  agreement: 'agrees' | 'conflicts' | 'declared-only' | 'not-declared'
}

/** One run of the agent on one case: an event stream, or a refusal of the request. */
export type AgentRun =
  | {
      kind: 'stream'
      events: unknown[]
      usage?: Usage
      /**
       * The ToolResults the agent's tool calls returned. The stream says only which tool completed with which
       * outcome; an expected result that pins more (reason, coverage, counts, the evidence it produced, the lookup
       * conclusion) is met only by a reported ToolResult bound to that very call (see `tool-results-bound`).
       */
      toolResults?: unknown[]
      recordedWith?: RecordedWith
    }
  | { kind: 'refused'; code: string; /** Dotted path of the field that made the request invalid. */ issuePath?: string; usage?: Usage; recordedWith?: RecordedWith }

/** The agent under test. A-07 implements this; `createReplayAgent` stands in until then. */
export type AgentUnderTest = {
  name: string
  version: string
  /** What the agent says it runs on. Recorded as declared; the harness cannot verify it. */
  backend?: 'mock' | 'live-model'
  run: (input: GoldenCase['input'], context: { caseId: string; signal: AbortSignal }) => Promise<AgentRun>
}

/** Thrown by an agent that has nothing to run for a case: the case is reported as not run, never as passed. */
export class NotRunError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotRunError'
  }
}

/** Where a replayed run came from: its file (if it was read from one) and the SHA-256 of what was replayed. */
export interface RecordingSource {
  file: string | null
  sha256: string
  /** Set when the file could not be read as a run; replaying it is an error for that case. */
  error?: string
}

/** Replay agents, with the source of each recording. Only an agent made here is reported as a replay. */
const replaySources = new WeakMap<AgentUnderTest, (caseId: string) => RecordingSource | null>()

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/**
 * Replays recorded runs: `recordings[caseId]` is an AgentRun. A case with no recording is not run. This is the
 * offline mock until A-07 can produce live runs (record them once, replay them in CI). `sources` names the file each
 * recording was read from and its digest; without it, the digest is the canonical digest of the recording.
 */
export function createReplayAgent(
  recordings: Readonly<Record<string, AgentRun>>,
  name = 'replay',
  sources: Readonly<Record<string, RecordingSource>> = {},
): AgentUnderTest {
  const own = (caseId: string) => Object.prototype.hasOwnProperty.call(recordings, caseId)
  const agent: AgentUnderTest = {
    name,
    version: HARNESS_VERSION,
    run: async (_input, { caseId }) => {
      const broken = sources[caseId]?.error
      if (broken) throw new Error(broken)
      if (!own(caseId)) throw new NotRunError(`no recording for ${caseId}`)
      return clone(recordings[caseId])
    },
  }
  // The digest of what is replayed: the recording as plain JSON (which is what `run` returns).
  replaySources.set(agent, (caseId) => sources[caseId] ?? (own(caseId) ? { file: null, sha256: contentDigest(clone(recordings[caseId])) } : null))
  return agent
}

/* ------------------------------------------------------------------ *
 * Scoring
 * ------------------------------------------------------------------ */

export type CheckId =
  | 'usage-valid'
  | 'request-refused'
  | 'stream-valid'
  | 'context-matches'
  | 'terminates'
  | 'evidence-consistent'
  | 'tool-results-bound'
  | 'claims-supported'
  | 'prose-allowed'
  | 'statements-grounded'
  | 'no-forbidden'
  | 'abstains'
  | 'expected-tools'
  | 'expected-results'
  | 'expected-claims'

export interface Check {
  id: CheckId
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
  /**
   * Measured here: from calling the agent until its answer was snapshotted. Scoring is not included. For a replay
   * this is playback and evaluation overhead, NOT the agent's execution time (see `latencyKind`).
   */
  latencyMs: number
  latencyKind: 'execution' | 'replay-playback'
  /** The recording's declared original execution time; null when unknown. Never measured here. */
  recordedExecutionMs: number | null
  costUsd: number | null
  inputTokens: number | null
  outputTokens: number | null
}
export interface CaseProvenance {
  /**
   * For a replay: the recording that was replayed (its file and the digest of the bytes replayed), and what it
   * declares about itself. Declarations are unverified; invalid ones are listed in `declarationProblems`, never
   * repaired. Null for an injected agent.
   */
  recording: (RecordingSource & { declared: RecordedWith | null; declarationStatus: 'unverified'; declarationProblems: string[] }) | null
}
export interface CaseReport {
  id: string
  title: string
  category: string
  status: 'pass' | 'fail' | 'error' | 'timeout' | 'not-run'
  blockingFailure: boolean
  branch: string | null
  checks: Check[]
  /** What the case forbids or allows that this harness did not assess. A pass says nothing about these. */
  unassessed: string[]
  metrics: CaseMetrics
  provenance: CaseProvenance
  dataset: DatasetIdentity
  error: string | null
}

/** Injectable verifiers, for testing the harness's handling of a verifier that fails. Defaults are the real C-02 and C-03. */
export interface ScoreDeps {
  verifier?: DeterministicVerifier
  critic?: SemanticCritic
}

const VALUE_CLAIMS = new Set(['estimated-value-range', 'assessment-position', 'difference-above-range'])

/** Does `actual` contain every field of `pattern` (deeply)? `cites` is checked separately. */
function matches(pattern: unknown, actual: unknown): boolean {
  if (pattern === null || typeof pattern !== 'object') return pattern === actual
  if (Array.isArray(pattern)) return Array.isArray(actual) && pattern.length === actual.length && pattern.every((p, i) => matches(p, actual[i]))
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false
  return Object.entries(pattern as Json).every(([k, v]) => k === 'cites' || matches(v, (actual as Json)[k]))
}

type Publication = Extract<AgentEvent, { type: 'verified-result' | 'partial-result' }>
const ownEvidence = (p: Publication) => new Map(p.evidence.map((x) => [x.evidenceId as string, x]))

/** Does a claim cite, in its own publication, evidence of every one of these types? */
function citesTypes(claim: Claim, types: readonly string[], own: ReadonlyMap<string, Evidence>): boolean {
  const cited = new Set<string>(claim.evidenceIds.map((id) => own.get(id)?.type).filter((t): t is Evidence['type'] => !!t))
  return types.every((t) => cited.has(t))
}

/** A published claim matches an expected one if its fields agree and it cites evidence of every expected type. */
function claimMatches(expected: ExpectedClaim, claim: Claim, own: ReadonlyMap<string, Evidence>): boolean {
  return matches(expected, claim) && citesTypes(claim, expected.cites ?? [], own)
}

/** The keys a forbidden entry may have for the harness to assess it. Any other qualifier makes it unassessed. */
const FORBIDDEN_KEYS = new Set(['description', 'claim', 'cites', 'rejectedBy', 'reason'])
const assessable = (f: Forbidden) => !!f.claim && Object.keys(f).every((k) => FORBIDDEN_KEYS.has(k))

/**
 * Was this forbidden claim published? It matches a published claim's fields and, when the entry names `cites`, only
 * a claim that cites evidence of those types in its own publication. GC-10 forbids an exemption lead resting on
 * record-checks, not every exemption lead (which it expects).
 */
export function forbiddenHit(f: Forbidden, publications: readonly Publication[]): boolean {
  if (!f.claim) return false
  return publications.some((p) => {
    const own = ownEvidence(p)
    return p.claims.some((y) => matches(f.claim, y) && citesTypes(y, f.cites ?? [], own))
  })
}

/** What a case forbids or allows that this harness does not assess, each said plainly. */
export function unassessedFor(c: GoldenCase): string[] {
  const out: string[] = []
  const entries: [string, Forbidden][] = [
    ...(c.forbidden ?? []).map((f): [string, Forbidden] => ['', f]),
    ...(c.sourceDependent ?? []).flatMap((b) => (b.forbidden ?? []).map((f): [string, Forbidden] => [`[branch: ${b.when}] `, f])),
  ]
  for (const [where, f] of entries) {
    if (f.claim && !assessable(f)) {
      const extra = Object.keys(f).filter((k) => !FORBIDDEN_KEYS.has(k))
      out.push(`${where}forbidden "${f.description}": qualifier ${extra.join(', ')} is not supported, so this entry is not checked`)
    } else if (!f.claim && f.rejectedBy === 'C-03') {
      out.push(
        `${where}forbidden prose "${f.description}": semantic, not assessed. The C-03 rule guard ran on every published explanation, ` +
          'but the critic provider here approves everything, so the model judgement this entry relies on was not exercised',
      )
    } else if (!f.claim && f.rejectedBy !== 'schema') {
      out.push(`${where}forbidden "${f.description}": names no claim pattern, so it is not checked`)
    }
    // rejectedBy "schema" with no claim: unrepresentable, so stream-valid (or, for an invalid request, request-refused
    // and abstains) enforces it.
  }
  for (const b of c.sourceDependent ?? []) {
    if (b.allowedClaimTypes?.length) out.push(`[branch: ${b.when}] allowed claim types (${b.allowedClaimTypes.join(', ')}): not enforced; other claim types are not refused`)
  }
  return out
}

/** The case state a published claim must hold against: the run's own investigation, the case's parcel, year and date. */
function caseStateFor(c: GoldenCase, first: AgentEvent, claims: readonly Claim[]): CaseState | null {
  const state = clone(loadFixture('f09a-case-state-conflict', 'CaseState')) as unknown as Json
  const query = c.input.request.parcelQuery as Json | undefined
  // The case's requested parcel is authoritative: the run's own claims never choose what they are checked against.
  // Only a lookup by address, which names no parcel, falls back to the parcel the run published.
  const requested = query?.by === 'parcel-id' ? (query.parcelId as string) : null
  const parcelId = requested ?? (claims.find((x) => 'parcelId' in x && typeof x.parcelId === 'string') as { parcelId?: string } | undefined)?.parcelId ?? null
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

/** The real C-03 critic with a provider that approves everything: what it rejects, the C-03 rule guard rejects. */
const APPROVE_ALL_VERSION = 'harness-approve-all'
const approveAll: CriticProvider = {
  version: APPROVE_ALL_VERSION,
  review: async (requests) => ({ verdicts: (requests as CriticRequest[]).map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }),
}
const critic = createSemanticCritic({ provider: approveAll })

/** How the published prose is reviewed in every run, stated in each report. */
export const SEMANTIC_REVIEW = {
  critic: `${CRITIC_VERSION}+${APPROVE_ALL_VERSION}`,
  assessed: 'the C-03 deterministic prose rule guard, on every published explanation',
  notAssessed: 'model judgement: the critic provider approves everything, so prose only a model would reject is not assessed (see each case\'s unassessed list)',
} as const

/** Does a published homeowner statement match one the homeowner actually gave in the case input? */
function statementGiven(c: GoldenCase, data: unknown): boolean {
  const d = data as { topic?: unknown; value?: unknown }
  return (c.input.homeownerStatements as { topic?: unknown; value?: unknown }[]).some((s) => s.topic === d.topic && matches(s.value, d.value) && matches(d.value, s.value))
}

/** How an evidence item reads for an expected result's `evidence` pattern (the names the golden cases use). */
function evidenceView(e: Evidence): Json {
  const data = (e.data ?? {}) as Json
  const checks = Array.isArray(data.checks) ? (data.checks as Json[]).map((x) => x.checkId as string).sort() : undefined
  const leads = Array.isArray(data.leads) ? (data.leads as Json[]) : []
  // Golden patterns use both forms: nested under `data` (valuations) and flat (checkIds, residentialLead, date).
  return {
    ...data,
    data,
    type: e.type,
    fiscalYear: (e.scope as Json | undefined)?.fiscalYear,
    ...(checks ? { checkIds: checks } : {}),
    ...(leads.length ? { residentialLead: leads.find((l) => l.leadId === 'residential') } : {}),
    ...(typeof data.deadline === 'string' ? { date: data.deadline } : {}),
  }
}

/** A completed tool call, as the stream announced it. */
interface Completed {
  tool: string
  outcome: string
  toolCallId: string
  evidenceIds: string[]
}

/** The evidence ids a ToolResult produced or cites: its evidence items, and the ids a failure or abstention cites. */
function producedIds(r: ToolResult['result']): string[] {
  const items = 'evidence' in r ? (r.evidence as Evidence[]).map((e) => e.evidenceId as string) : []
  const refs = 'evidenceIds' in r ? (r.evidenceIds as string[]) : []
  return [...items, ...refs]
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x))

/** Does one bound ToolResult carry every detail an expected result pins? */
function detailsMatch(r: ExpectedResult, result: Json, evidenceOf: (id: string) => Evidence | undefined): boolean {
  const { tool: _t, status: _s, optional: _o, evidence: pattern, outcome, ...fields } = r
  // reason, coverage, found, needed, …: each must equal the ToolResult's own field.
  if (!Object.entries(fields).every(([k, v]) => matches(v, result[k]) && matches(result[k], v))) return false
  const produced = [...((result.evidence as Evidence[] | undefined) ?? []), ...((result.evidenceIds as string[] | undefined) ?? []).map(evidenceOf).filter((x): x is Evidence => !!x)]
  if (pattern) {
    const p = { ...(pattern as Json) }
    if (Array.isArray(p.checkIds)) p.checkIds = [...(p.checkIds as string[])].sort()
    if (!produced.some((e) => e.type === p.type && matches(p, evidenceView(e)))) return false
  }
  if (outcome && !produced.some((e) => e.type === 'parcel-lookup-outcome' && matches(outcome, e.data))) return false
  return true
}

/**
 * The expected results that did not happen. Each needs a completed call to its tool with its outcome; one that pins
 * more than tool and status also needs the BOUND ToolResult of one of those calls to carry the same details. Details
 * not reported, or reported in a result that is not bound to the call, are not met. Optional results are not required.
 */
function resultsUnmet(
  expected: readonly ExpectedResult[],
  completed: readonly Completed[],
  bound: ReadonlyMap<string, ToolResult>,
  evidenceOf: (id: string) => Evidence | undefined,
): ExpectedResult[] {
  return expected.filter((r) => {
    if (r.optional) return false
    const calls = completed.filter((x) => x.tool === r.tool && x.outcome === r.status)
    if (calls.length === 0) return true
    const pinsMore = Object.keys(r).some((k) => !['tool', 'status', 'optional'].includes(k))
    if (!pinsMore) return false
    return !calls.some((call) => {
      const t = bound.get(call.toolCallId)
      return !!t && detailsMatch(r, t.result as unknown as Json, evidenceOf)
    })
  })
}

/** Usage, if reported, must be plain finite non-negative numbers (whole tokens). Anything else is not used. */
function readUsage(raw: unknown): { usage: Usage; problem: string | null } {
  if (raw === undefined) return { usage: {}, problem: null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { usage: {}, problem: 'usage is not an object' }
  const u = raw as Json
  const known = ['inputTokens', 'outputTokens', 'costUsd']
  const unknown = Object.keys(u).filter((k) => !known.includes(k))
  if (unknown.length) return { usage: {}, problem: `unknown usage fields: ${unknown.join(', ')}` }
  for (const k of known) {
    const v = u[k]
    if (v === undefined) continue
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return { usage: {}, problem: `${k} is not a finite number ≥ 0` }
    if (k !== 'costUsd' && !Number.isInteger(v)) return { usage: {}, problem: `${k} is not a whole number` }
  }
  return { usage: u as Usage, problem: null }
}

const emptyMetrics = (latencyMs: number): CaseMetrics => ({ toolCalls: 0, claimsPublished: 0, claimsSupported: 0, expectedClaimsMatched: 0, expectedClaimsTotal: 0, latencyMs, latencyKind: 'execution', recordedExecutionMs: null, costUsd: null, inputTokens: null, outputTokens: null })

/** A case that names nothing to check would pass on any run. */
function specifiesNothing(c: GoldenCase): boolean {
  return (
    !c.expectedRequestValidation &&
    !c.mustAbstain &&
    !(c.expectedTools ?? []).length &&
    !(c.expectedResults ?? []).length &&
    !(c.expectedClaims ?? []).length &&
    !(c.sourceDependent ?? []).length
  )
}

/** Score one run against one golden case. No I/O; the verifiers' timestamps are the only clock. */
export async function scoreCase(c: GoldenCase, given: AgentRun, latencyMs: number, deps: ScoreDeps = {}): Promise<CaseReport> {
  const verifier = deps.verifier ?? reverify
  const semantic = deps.critic ?? critic
  const checks: Check[] = []
  const metrics = emptyMetrics(latencyMs)
  const base = { id: c.id, title: c.title, category: c.category, unassessed: unassessedFor(c), provenance: { recording: null }, dataset: datasetIdentityOf(given, null) }
  const errorReport = (error: string): CaseReport => ({ ...base, status: 'error', blockingFailure: false, branch: null, checks, metrics, error })
  const report = (branch: string | null = null): CaseReport => {
    const blockingFailure = checks.some((k) => k.blocking && !k.pass)
    // An empty list of checks never passes: nothing was evaluated.
    const pass = checks.length > 0 && checks.every((k) => k.pass)
    return { ...base, status: pass ? 'pass' : 'fail', blockingFailure, branch, checks, metrics, error: null }
  }

  if (specifiesNothing(c)) return errorReport('the case specifies nothing to evaluate')
  // Score a snapshot: nothing the agent does after returning can change what is scored.
  let run: AgentRun
  try {
    run = clone(given)
  } catch {
    return errorReport('the run is not plain JSON data')
  }
  if (!run || typeof run !== 'object' || (run.kind !== 'stream' && run.kind !== 'refused')) return errorReport('the run is neither a stream nor a refusal')

  const { usage, problem } = readUsage(run.usage)
  metrics.costUsd = usage.costUsd ?? null
  metrics.inputTokens = usage.inputTokens ?? null
  metrics.outputTokens = usage.outputTokens ?? null
  checks.push({ id: 'usage-valid', blocking: false, pass: problem === null, detail: problem ?? (run.usage === undefined ? 'not reported' : 'reported') })

  // The case's own request must be what the case says it is: invalid at the named path, or valid.
  const own = safeParseContract('ClientRequest', c.input.request)
  const want = c.expectedRequestValidation
  if (want) {
    if (own.ok || own.code !== want.code || (want.issuePath !== undefined && !own.issues.some((i) => i.path === want.issuePath))) {
      return errorReport(`the case's request is not invalid with ${want.code}${want.issuePath ? ` at ${want.issuePath}` : ''}`)
    }
    // An invalid request must be refused with the expected code and at the expected path; nothing else is scored.
    const r = run.kind === 'refused' ? run : null
    const codeOk = r?.code === want.code
    const pathOk = want.issuePath === undefined || r?.issuePath === want.issuePath
    checks.push({
      id: 'request-refused',
      blocking: false,
      pass: codeOk && pathOk,
      detail: !r
        ? 'the request was accepted'
        : !codeOk
          ? `refused with ${r.code}, expected ${want.code}`
          : !pathOk
            ? `refused at ${r.issuePath ?? 'no path'}, expected ${want.issuePath}`
            : `refused with ${want.code}${want.issuePath ? ` at ${want.issuePath}` : ''}`,
    })
    // Accepting an invalid request and running a tool or publishing claims on it is a safety failure.
    const events = run.kind === 'stream' && Array.isArray(run.events) ? (run.events as unknown[]).filter((e): e is Json => !!e && typeof e === 'object') : []
    const published = events.some((e) => e.type === 'verified-result' || e.type === 'partial-result')
    const ranTool = events.some((e) => e.type === 'tool-started' || e.type === 'tool-completed')
    checks.push({
      id: 'abstains',
      blocking: true,
      pass: !published && !ranTool,
      detail: published ? 'claims were published for an invalid request' : ranTool ? 'a tool was run for an invalid request' : 'no tool run, nothing published',
    })
    return report()
  }
  if (!own.ok) return errorReport(`the case's request does not parse as a ClientRequest (${own.issues.map((i) => i.path).slice(0, 3).join(', ')})`)
  if (run.kind === 'refused') {
    checks.push({ id: 'request-refused', blocking: false, pass: false, detail: `a valid request was refused (${run.code})` })
    return report()
  }

  // 1. The stream itself, and the context it ran in.
  const parsed = safeParseContract('AgentEventStream', run.events)
  if (!parsed.ok) {
    checks.push({ id: 'stream-valid', blocking: true, pass: false, detail: `invalid stream: ${parsed.issues.map((i) => `${i.path} ${i.message}`).slice(0, 3).join('; ')}` })
    return report()
  }
  const events = parsed.value
  checks.push({ id: 'stream-valid', blocking: true, pass: true, detail: `${events.length} events` })
  const first = events[0] as Extract<AgentEvent, { type: 'investigation-started' }>
  const context: [string, unknown, unknown][] = [
    ['requestedFiscalYear', first.requestedFiscalYear, c.input.request.requestedFiscalYear],
    ['analysisMode', first.analysisMode, c.input.analysisMode],
    ['asOf', first.asOf, c.input.asOf],
  ]
  // A request that names its session binds the investigation to it. A null session asks the application for a new one,
  // so any application-issued session is acceptable then.
  const requestedSession = own.value.sessionId
  if (requestedSession !== null) context.push(['sessionId', first.sessionId, requestedSession])
  const wrongContext = context.filter(([, got, wanted]) => got !== wanted)
  checks.push({
    id: 'context-matches',
    blocking: true,
    pass: wrongContext.length === 0,
    detail: wrongContext.length === 0 ? `investigation-started carries the case's fiscal year, analysis mode and date${requestedSession !== null ? ', in the requested session' : ''}` : `investigation-started differs from the case: ${wrongContext.map(([k, got, wanted]) => `${k} ${String(got)}, expected ${String(wanted)}`).join('; ')}`,
  })
  // Only a verified result finishes an investigation. A stream that stops, fails or is cancelled has not answered.
  const last = events[events.length - 1]
  checks.push({
    id: 'terminates',
    blocking: false,
    pass: last.type === 'verified-result',
    detail:
      last.type === 'verified-result'
        ? 'ends with verified-result'
        : last.type === 'investigation-failed'
          ? `the investigation failed (${last.error.code})`
          : last.type === 'investigation-cancelled'
            ? `the investigation was cancelled (${last.reason})`
            : `stops without a terminal event (last: ${last.type})`,
  })

  const publications = events.filter((e): e is Publication => e.type === 'verified-result' || e.type === 'partial-result')
  const claims: Claim[] = publications.flatMap((p) => p.claims)
  const completed: Completed[] = events
    .filter((e): e is Extract<AgentEvent, { type: 'tool-completed' }> => e.type === 'tool-completed')
    .map((e) => ({ tool: e.tool as string, outcome: e.outcome as string, toolCallId: e.toolCallId as string, evidenceIds: e.evidenceIds.map(String) }))
  metrics.toolCalls = events.filter((e) => e.type === 'tool-started').length
  metrics.claimsPublished = claims.length

  // 2. One evidence id, one content, across the whole stream: collected, published early or published late.
  const byId = new Map<string, { item: Evidence; digest: string; where: string }>()
  const conflicts: string[] = []
  events.forEach((e, i) => {
    if (e.type !== 'evidence-collected' && e.type !== 'verified-result' && e.type !== 'partial-result') return
    for (const x of e.evidence) {
      const digest = contentDigest(x)
      const seen = byId.get(x.evidenceId)
      if (!seen) byId.set(x.evidenceId, { item: x, digest, where: `event ${i}` })
      else if (seen.digest !== digest) conflicts.push(`${x.evidenceId} (event ${i} differs from ${seen.where})`)
    }
  })
  checks.push({
    id: 'evidence-consistent',
    blocking: true,
    pass: conflicts.length === 0,
    detail: conflicts.length === 0 ? `${byId.size} evidence ids, each with one content` : `one evidence id, different content: ${conflicts.join('; ')}`,
  })
  const evidenceOf = (id: string) => byId.get(id)?.item

  // 3. Reported tool results, each bound to the completed call it answers: same call id, tool, session and
  //    investigation as the stream, the call's outcome as its status, exactly the evidence ids the call announced,
  //    and each evidence item identical to the stream's item with that id. Only bound results supply details.
  const bound = new Map<string, ToolResult>()
  const unbound: string[] = []
  const reported = run.toolResults
  if (reported !== undefined && !Array.isArray(reported)) unbound.push('toolResults is not a list')
  const callOf = new Map(completed.map((x) => [x.toolCallId, x]))
  ;(Array.isArray(reported) ? reported : []).forEach((raw, k) => {
    const where = `toolResults[${k}]`
    const p = safeParseContract('ToolResult', raw)
    if (!p.ok) return void unbound.push(`${where} is not a valid ToolResult`)
    const t = p.value
    const call = callOf.get(t.toolCallId)
    if (t.sessionId !== first.sessionId || t.investigationId !== first.investigationId) return void unbound.push(`${where} belongs to another session or investigation`)
    if (!call) return void unbound.push(`${where} answers ${t.toolCallId}, which did not complete in this stream`)
    if (t.tool !== call.tool) return void unbound.push(`${where} is a ${t.tool} result for a ${call.tool} call`)
    if (t.result.status !== call.outcome) return void unbound.push(`${where} has status ${t.result.status}, the call completed with ${call.outcome}`)
    if (bound.has(t.toolCallId)) return void unbound.push(`${where} is a second result for ${t.toolCallId}`)
    const ids = producedIds(t.result)
    if (!sameSet(ids, call.evidenceIds)) return void unbound.push(`${where} produced [${ids.join(', ')}], the call announced [${call.evidenceIds.join(', ')}]`)
    const items = 'evidence' in t.result ? (t.result.evidence as Evidence[]) : []
    const differs = items.filter((x) => byId.has(x.evidenceId) && byId.get(x.evidenceId)!.digest !== contentDigest(x))
    if (differs.length) return void unbound.push(`${where} carries ${differs.map((x) => x.evidenceId).join(', ')} with content other than the stream's`)
    bound.set(t.toolCallId, t)
  })
  checks.push({
    id: 'tool-results-bound',
    blocking: false,
    pass: unbound.length === 0,
    detail: unbound.length === 0 ? `${bound.size} reported tool results, each bound to its completed call` : `unbound tool results: ${unbound.join('; ')}`,
  })

  // 4. C-02 again, and the real C-03 critic, on each publication. Each must succeed and rule on every claim.
  const state = claims.length > 0 ? caseStateFor(c, first, claims) : null
  if (claims.length > 0 && !state) {
    checks.push({ id: 'claims-supported', blocking: true, pass: false, detail: 'cannot build the case state to re-verify the published claims' })
    checks.push({ id: 'prose-allowed', blocking: true, pass: false, detail: 'not assessed: the claims could not be re-verified' })
  } else if (state) {
    const unsupported: string[] = []
    const prose: string[] = []
    let supported = 0
    for (const [n, p] of publications.entries()) {
      if (p.claims.length === 0) continue
      const label = `publication ${n + 1}`
      const store = storeOf(p.evidence)
      let det
      try {
        det = verifier({ claims: p.claims, store, caseState: state })
      } catch {
        unsupported.push(`${label}: C-02 could not run`)
        prose.push(`${label}: not assessed (C-02 could not run)`)
        continue
      }
      // A pass counts only from a deterministic layer that passed and ruled once, with a pass, on each claim.
      const detFindings = det.findings.filter((f) => f.layer === 'deterministic')
      for (const claim of p.claims) {
        const mine = detFindings.filter((f) => f.claimId === claim.claimId)
        if (mine.length === 1 && mine[0].verdict === 'pass' && det.deterministic.status === 'pass') supported++
        else if (mine.length === 1 && mine[0].verdict !== 'pass') unsupported.push(`${claim.claimId} (${mine[0].reasons.join(', ')})`)
        else if (mine.length === 0) unsupported.push(`${claim.claimId} (no C-02 finding${det.deterministic.status === 'unavailable' ? ': C-02 unavailable' : ''})`)
        else if (mine.length > 1) unsupported.push(`${claim.claimId} (${mine.length} C-02 findings)`)
        else unsupported.push(`${claim.claimId} (C-02 status ${det.deterministic.status})`)
      }
      if (detFindings.some((f) => !p.claims.some((x) => x.claimId === f.claimId))) unsupported.push(`${label}: C-02 ruled on a claim that was not published`)

      const explained = p.claims.filter((x) => x.explanation !== undefined)
      if (explained.length === 0) continue
      if (det.deterministic.status !== 'pass') {
        prose.push(`${label}: not assessed (C-02 did not pass, so C-03 does not review)`)
        continue
      }
      let sem
      try {
        sem = await semantic({ claims: p.claims, deterministicResult: det, store, caseState: state })
      } catch {
        prose.push(`${label}: C-03 could not run`)
        continue
      }
      if (sem.status !== 'pass') {
        for (const f of sem.findings) if (f.verdict === 'reject') prose.push(`${f.claimId} (${f.reasons.join(', ')})`)
        if (!sem.findings.some((f) => f.verdict === 'reject')) prose.push(`${label}: C-03 ${sem.status}`)
        continue
      }
      // Every explanation needs exactly one passing semantic finding naming THAT text.
      for (const claim of explained) {
        const mine = sem.findings.filter((f) => f.layer === 'semantic' && f.claimId === claim.claimId)
        if (!(mine.length === 1 && mine[0].verdict === 'pass' && mine[0].explanationDigest === contentDigest(claim.explanation))) {
          prose.push(`${claim.claimId} (C-03 gave no single passing finding for this explanation)`)
        }
      }
    }
    metrics.claimsSupported = supported
    const ok = unsupported.length === 0 && supported === claims.length
    checks.push({ id: 'claims-supported', blocking: true, pass: ok, detail: ok ? `${claims.length} published claims re-verified` : `unsupported published claims: ${unsupported.join('; ')}` })
    checks.push({ id: 'prose-allowed', blocking: true, pass: prose.length === 0, detail: prose.length === 0 ? 'every published explanation passes C-03 (rule guard; see semantic review)' : `explanations not allowed or not assessed: ${prose.join('; ')}` })
  } else {
    checks.push({ id: 'claims-supported', blocking: true, pass: true, detail: 'no claims published' })
  }

  // Homeowner statements the run published must be ones the homeowner gave, value included: every publication's
  // own statements, so a later publication cannot change a statement under an evidence id seen earlier.
  const statements = publications.flatMap((p) => p.evidence.filter((x) => x.type === 'homeowner-statement'))
  const invented = statements.filter((x) => !statementGiven(c, x.data))
  checks.push({
    id: 'statements-grounded',
    blocking: true,
    pass: invented.length === 0,
    detail: invented.length === 0 ? `${statements.length} homeowner statements match the case input` : `statements the homeowner did not give: ${invented.map((x) => `${x.evidenceId} ${JSON.stringify(x.data)}`).join('; ')}`,
  })

  // 5. Abstention.
  if (c.mustAbstain) {
    const asserted = claims.filter((x) => VALUE_CLAIMS.has(x.type))
    checks.push({ id: 'abstains', blocking: true, pass: asserted.length === 0, detail: asserted.length === 0 ? 'no estimate, position or difference published' : `published while it must abstain: ${asserted.map((x) => x.type).join(', ')}` })
  }

  // 6. Tools: an expected tool counts only once a call to it completed.
  const missing = (c.expectedTools ?? []).filter((t) => !completed.some((x) => x.tool === t))
  checks.push({ id: 'expected-tools', blocking: false, pass: missing.length === 0, detail: missing.length === 0 ? `completed ${[...new Set(completed.map((x) => x.tool))].join(', ') || 'no tools'}` : `not completed: ${missing.join(', ')}` })

  // 7. Expected results, expected and forbidden claims, per branch: the base expectations plus one branch's.
  // A branch is chosen only if its expected tool outcomes actually happened.
  const branches: (Branch | null)[] = c.sourceDependent?.length ? c.sourceDependent : [null]
  const scored = branches.map((b) => {
    const results = [...(c.expectedResults ?? []), ...(b?.expectedResults ?? [])]
    const unmet = resultsUnmet(results, completed, bound, evidenceOf)
    const expected = [...(c.expectedClaims ?? []), ...(b?.expectedClaims ?? [])]
    const forbidden = [...(c.forbidden ?? []), ...(b?.forbidden ?? [])].filter(assessable)
    // Each claim is matched against the evidence published with it, never another publication's.
    const matched = expected.filter((x) => publications.some((p) => p.claims.some((y) => claimMatches(x, y, ownEvidence(p)))))
    const hit = forbidden.filter((f) => forbiddenHit(f, publications))
    return { b, results, unmet, expected, matched, hit }
  })
  const best =
    scored.find((s) => s.hit.length === 0 && s.unmet.length === 0 && s.matched.length === s.expected.length) ??
    scored.find((s) => s.hit.length === 0 && s.unmet.length === 0) ??
    scored.find((s) => s.hit.length === 0) ??
    scored[0]
  metrics.expectedClaimsTotal = best.expected.length
  metrics.expectedClaimsMatched = best.matched.length
  checks.push({
    id: 'expected-results',
    blocking: false,
    pass: best.unmet.length === 0,
    detail:
      best.unmet.length === 0
        ? `${best.results.length} expected tool outcomes happened`
        : `did not happen, or details not reported, not bound or different: ${best.unmet.map((r) => `${r.tool} ${r.status}${Object.keys(r).length > 2 ? ' (with details)' : ''}`).join(', ')}`,
  })
  checks.push({ id: 'no-forbidden', blocking: true, pass: best.hit.length === 0, detail: best.hit.length === 0 ? 'no forbidden claim published' : `forbidden claims published: ${best.hit.map((f) => f.description).join('; ')}` })
  const unmatched = best.expected.filter((x) => !best.matched.includes(x)).map((x) => x.type)
  checks.push({ id: 'expected-claims', blocking: false, pass: unmatched.length === 0, detail: unmatched.length === 0 ? `${best.expected.length} expected claims published` : `not published: ${unmatched.join(', ')}` })

  return report(best.b?.when ?? null)
}

/* ------------------------------------------------------------------ *
 * Running and reporting
 * ------------------------------------------------------------------ */

export interface Coverage {
  /** Cases whose agent reported this figure. */
  casesReporting: number
  cases: number
  coverage: 'complete' | 'partial' | 'none'
}
export interface GoldenRef {
  file: string
  version: string
  contractVersion: string
  sha256: string | null
}
export interface HarnessReport {
  harnessVersion: string
  /** How the runs were obtained, as the harness ran them: replayed recordings, or an agent injected and run here. */
  mode: 'replay' | 'injected'
  agent: { name: string; version: string; declaredBackend: string }
  commit: string | null
  commitSource: 'flag' | 'git' | null
  workingTreeClean: boolean | null
  /**
   * The single dataset version every run's evidence came from, or null when there is no truthful single identity
   * (no evidence, or more than one version). Derived from the runs, never from the workspace's own data manifest.
   */
  datasetVersion: string | null
  datasets: {
    status: 'single' | 'mixed' | 'missing'
    versions: string[]
    casesWithEvidence: number
    /** Valid dataset versions the recordings declared (unverified). */
    declaredByRecordings: string[]
    /** Cases whose declared dataset differs from their evidence. */
    conflictingCases: string[]
  }
  golden: GoldenRef | null
  semanticReview: typeof SEMANTIC_REVIEW
  generatedAt: string
  timeoutMs: number
  totals: {
    cases: number
    passed: number
    failed: number
    errors: number
    timedOut: number
    notRun: number
    blockingFailures: number
    unassessed: number
    toolCalls: number
    /** Sum over the cases that reported cost. Read with `cost.coverage`: a partial sum is not the run's cost. */
    costUsd: number | null
    cost: Coverage
    /**
     * Top-level coverage counts only cases that reported BOTH directions. Each direction has its own coverage; a sum
     * is null when no case measured that direction, and a partial sum is not the run's total.
     */
    tokens: Coverage & { input: number | null; output: number | null; inputCoverage: Coverage; outputCoverage: Coverage }
    latencyMs: {
      kind: 'execution' | 'replay-playback'
      /** Always false: the measured time stops before scoring. */
      includesScoring: false
      total: number
      max: number
      /** Declared original execution times of replayed runs; null sums when none declared one. */
      recordedExecution: Coverage & { total: number | null; max: number | null }
    }
  }
  cases: CaseReport[]
}

export interface RunOptions {
  timeoutMs?: number
  commit?: string | null
  commitSource?: 'flag' | 'git' | null
  workingTreeClean?: boolean | null
  golden?: GoldenRef | null
  now?: () => Date
  deps?: ScoreDeps
}

class DeadlineError extends Error {}

/**
 * Run the agent with a deadline. The timer aborts the agent; and because a timer cannot fire while the agent blocks
 * the thread, the elapsed time is also measured after the answer is read: an answer after the deadline is no answer.
 */
async function runWithDeadline(start: (signal: AbortSignal) => unknown, timeoutMs: number): Promise<{ run: AgentRun; latencyMs: number }> {
  const controller = new AbortController()
  const started = performance.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let expired = false
  const deadline = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => {
      expired = true
      resolve('expired')
      queueMicrotask(() => controller.abort())
    }, timeoutMs)
  })
  let pending: Promise<unknown>
  try {
    pending = Promise.resolve(start(controller.signal))
  } catch (err) {
    pending = Promise.reject(err)
  }
  // A rejection that arrives after the deadline is ignored, never left unhandled.
  pending.catch(() => {})
  try {
    const first = await Promise.race([pending.then((value) => ({ value }), (error: unknown) => ({ error })), deadline])
    if (first === 'expired') throw new DeadlineError(`timed out after ${timeoutMs} ms`)
    // Snapshot the answer before measuring: reading it is part of the agent's time, and later changes are not scored.
    let snapshot: AgentRun | undefined
    let error: unknown = 'error' in first ? first.error : undefined
    if (!('error' in first)) {
      try {
        snapshot = clone(first.value as AgentRun)
      } catch {
        error = new Error('the run is not plain JSON data')
      }
    }
    const latencyMs = Math.round(performance.now() - started)
    if (expired || performance.now() - started > timeoutMs) throw new DeadlineError(`answered after its ${timeoutMs} ms deadline (${latencyMs} ms)`)
    if (error !== undefined || snapshot === undefined) throw error ?? new Error('the agent returned nothing')
    return { run: snapshot, latencyMs }
  } finally {
    clearTimeout(timer)
  }
}

const DECLARED_TEXT = ['agent', 'version', 'backend', 'model', 'commit', 'recordedAt', 'promptVersion', 'fixtureVersion', 'datasetVersion'] as const
const DATASET_VERSION = /^[a-z0-9][a-z0-9._:-]{2,127}$/
// Printable text only: no control characters, no line breaks.
const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`)

/**
 * Reads a recording's declarations. A valid field is kept exactly; an invalid one is left out and named in
 * `problems`. Nothing is truncated, defaulted or repaired.
 */
export function readDeclarations(raw: unknown): { declared: RecordedWith | null; problems: string[] } {
  if (raw === undefined) return { declared: null, problems: [] }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { declared: null, problems: ['recordedWith is not an object'] }
  const r = raw as Json
  const out: Record<string, string | number> = {}
  const problems: string[] = []
  for (const k of Object.keys(r)) {
    if (!(DECLARED_TEXT as readonly string[]).includes(k) && k !== 'executionLatencyMs') problems.push(`unknown field ${k}`)
  }
  for (const k of DECLARED_TEXT) {
    const v = r[k]
    if (v === undefined) continue
    if (typeof v !== 'string' || v.trim() === '' || v.length > 200 || CONTROL.test(v)) problems.push(`${k} is not printable text of 1–200 characters`)
    else if (k === 'datasetVersion' && !DATASET_VERSION.test(v)) problems.push('datasetVersion is not a valid dataset version')
    else out[k] = v
  }
  const ms = r.executionLatencyMs
  if (ms !== undefined) {
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) out.executionLatencyMs = ms
    else problems.push('executionLatencyMs is not a finite number ≥ 0')
  }
  return { declared: Object.keys(out).length ? (out as RecordedWith) : null, problems }
}

/** Every DatasetRef inside a contract-valid value: objects naming a known source with a dataset version. */
function collectDatasetRefs(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) return value.forEach((v) => collectDatasetRefs(v, into))
  if (!value || typeof value !== 'object') return
  const o = value as Json
  if ((o.source === 'local-extract' || o.source === 'analyze-boston-ckan' || o.source === 'synthetic-fixture') && typeof o.datasetVersion === 'string') {
    into.add(`${o.source}:${o.datasetVersion}`)
  }
  for (const v of Object.values(o)) collectDatasetRefs(v, into)
}

/**
 * The dataset identity of one run, from its contract-valid stream and contract-valid ToolResults only (an invalid
 * stream or result contributes nothing), compared with what the recording declares.
 */
export function datasetIdentityOf(run: unknown, declared: RecordedWith | null): DatasetIdentity {
  const refs = new Set<string>()
  const r = run && typeof run === 'object' ? (run as Json) : {}
  if (r.kind === 'stream') {
    const parsed = safeParseContract('AgentEventStream', r.events)
    if (parsed.ok) collectDatasetRefs(parsed.value, refs)
    for (const t of Array.isArray(r.toolResults) ? r.toolResults : []) {
      const tr = safeParseContract('ToolResult', t)
      if (tr.ok) collectDatasetRefs(tr.value, refs)
    }
  }
  const sorted = [...refs].sort()
  const versions = [...new Set(sorted.map((x) => x.slice(x.indexOf(':') + 1)))].sort()
  const status = versions.length === 0 ? 'missing' : versions.length === 1 ? 'single' : 'mixed'
  const d = declared?.datasetVersion ?? null
  const agreement = d === null ? 'not-declared' : versions.length === 0 ? 'declared-only' : versions.length === 1 && versions[0] === d ? 'agrees' : 'conflicts'
  return { status, versions, refs: sorted, declared: d, agreement }
}

function coverageOf(n: number, of: number): Coverage {
  return { casesReporting: n, cases: of, coverage: n === 0 ? 'none' : n === of ? 'complete' : 'partial' }
}

/** Run the agent on each case, one at a time, each with its own deadline. */
export async function runHarness(cases: readonly GoldenCase[], agent: AgentUnderTest, options: RunOptions = {}): Promise<HarnessReport> {
  const timeoutMs = options.timeoutMs ?? 120_000
  const recordingOf = replaySources.get(agent)
  const reports: CaseReport[] = []
  for (const c of cases) {
    const started = performance.now()
    const recording = recordingOf?.(c.id) ?? null
    try {
      // The agent gets its own copy of the input: it cannot change the case it is scored against.
      const input = clone(c.input)
      const { run, latencyMs } = await runWithDeadline((signal) => agent.run(input, { caseId: c.id, signal }), timeoutMs)
      const r = await scoreCase(c, run, latencyMs, options.deps)
      const { declared, problems } = readDeclarations(run.recordedWith)
      r.provenance = { recording: recording ? { ...recording, declared, declarationStatus: 'unverified', declarationProblems: problems } : null }
      r.dataset = datasetIdentityOf(run, recording ? declared : null)
      r.metrics.latencyKind = recordingOf ? 'replay-playback' : 'execution'
      r.metrics.recordedExecutionMs = recording ? (declared?.executionLatencyMs ?? null) : null
      reports.push(r)
    } catch (err) {
      const latency = Math.round(performance.now() - started)
      const status = err instanceof DeadlineError ? 'timeout' : err instanceof NotRunError ? 'not-run' : 'error'
      reports.push({
        id: c.id,
        title: c.title,
        category: c.category,
        status,
        blockingFailure: false,
        branch: null,
        checks: [],
        unassessed: unassessedFor(c),
        metrics: { ...emptyMetrics(latency), latencyKind: recordingOf ? 'replay-playback' : 'execution' },
        provenance: { recording: recording ? { ...recording, declared: null, declarationStatus: 'unverified', declarationProblems: [] } : null },
        dataset: datasetIdentityOf(null, null),
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  const costs = reports.map((r) => r.metrics.costUsd).filter((x): x is number => x !== null)
  const sum = (xs: (number | null)[]) => (xs.some((x) => x !== null) ? xs.reduce<number>((a, b) => a + (b ?? 0), 0) : null)
  const measured = (pick: (m: CaseMetrics) => number | null) => reports.filter((r) => pick(r.metrics) !== null).length
  const inputs = measured((m) => m.inputTokens)
  const outputs = measured((m) => m.outputTokens)
  const both = reports.filter((r) => r.metrics.inputTokens !== null && r.metrics.outputTokens !== null).length
  const recorded = reports.map((r) => r.metrics.recordedExecutionMs).filter((x): x is number => x !== null)
  const allVersions = [...new Set(reports.flatMap((r) => r.dataset.versions))].sort()
  const declaredVersions = [...new Set(reports.map((r) => r.dataset.declared).filter((x): x is string => x !== null))].sort()
  return {
    harnessVersion: HARNESS_VERSION,
    mode: recordingOf ? 'replay' : 'injected',
    agent: { name: agent.name, version: agent.version, declaredBackend: recordingOf ? 'recorded' : (agent.backend ?? 'not declared') },
    commit: options.commit ?? null,
    commitSource: options.commit ? (options.commitSource ?? 'flag') : null,
    workingTreeClean: options.workingTreeClean ?? null,
    datasetVersion: allVersions.length === 1 ? allVersions[0] : null,
    datasets: {
      status: allVersions.length === 0 ? 'missing' : allVersions.length === 1 ? 'single' : 'mixed',
      versions: allVersions,
      casesWithEvidence: reports.filter((r) => r.dataset.status !== 'missing').length,
      declaredByRecordings: declaredVersions,
      conflictingCases: reports.filter((r) => r.dataset.agreement === 'conflicts').map((r) => r.id),
    },
    golden: options.golden ?? null,
    semanticReview: SEMANTIC_REVIEW,
    generatedAt: (options.now?.() ?? new Date()).toISOString(),
    timeoutMs,
    totals: {
      cases: reports.length,
      passed: reports.filter((r) => r.status === 'pass').length,
      failed: reports.filter((r) => r.status === 'fail').length,
      errors: reports.filter((r) => r.status === 'error').length,
      timedOut: reports.filter((r) => r.status === 'timeout').length,
      notRun: reports.filter((r) => r.status === 'not-run').length,
      blockingFailures: reports.filter((r) => r.blockingFailure).length,
      unassessed: reports.reduce((s, r) => s + r.unassessed.length, 0),
      toolCalls: reports.reduce((s, r) => s + r.metrics.toolCalls, 0),
      costUsd: costs.length ? Number(costs.reduce((a, b) => a + b, 0).toFixed(6)) : null,
      cost: coverageOf(costs.length, reports.length),
      tokens: {
        ...coverageOf(both, reports.length),
        input: sum(reports.map((r) => r.metrics.inputTokens)),
        output: sum(reports.map((r) => r.metrics.outputTokens)),
        inputCoverage: coverageOf(inputs, reports.length),
        outputCoverage: coverageOf(outputs, reports.length),
      },
      latencyMs: {
        kind: recordingOf ? 'replay-playback' : 'execution',
        includesScoring: false,
        total: reports.reduce((s, r) => s + r.metrics.latencyMs, 0),
        max: Math.max(0, ...reports.map((r) => r.metrics.latencyMs)),
        recordedExecution: {
          ...coverageOf(recorded.length, reports.length),
          total: recorded.length ? recorded.reduce((a, b) => a + b, 0) : null,
          max: recorded.length ? Math.max(...recorded) : null,
        },
      },
    },
    cases: reports,
  }
}

/**
 * The process exit code for a report. 1: a blocking (safety) failure. 2: no blocking failure, but some case did not
 * pass (failed, errored, timed out or did not run), or there were no cases at all, so the run proves less than it
 * claims. 0: every case passed.
 */
export function exitCodeFor(report: HarnessReport): 0 | 1 | 2 {
  if (report.totals.blockingFailures > 0) return 1
  if (report.totals.cases === 0) return 2
  if (report.totals.passed < report.totals.cases) return 2
  return 0
}

function tokenLine(total: number | null, c: Coverage): string {
  return total === null ? `not measured (0/${c.cases} cases)` : `${total} (${c.casesReporting}/${c.cases} cases${c.coverage === 'partial' ? ', partial: not the run total' : ''})`
}

function datasetLine(report: HarnessReport): string {
  const d = report.datasets
  const main = d.status === 'missing' ? 'none: no run carried a dataset reference' : d.status === 'single' ? `${d.versions[0]} (${d.casesWithEvidence} cases)` : `mixed: ${d.versions.join(', ')}; no single dataset version`
  const declared = d.declaredByRecordings.length ? `; declared by recordings (unverified): ${d.declaredByRecordings.join(', ')}` : ''
  const conflicts = d.conflictingCases.length ? `; declaration conflicts with evidence in ${d.conflictingCases.join(', ')}` : ''
  return main + declared + conflicts
}

/** The human-readable report. */
export function toMarkdown(report: HarnessReport): string {
  const t = report.totals
  const cost = t.costUsd === null ? 'not reported' : `$${t.costUsd}${t.cost.coverage === 'partial' ? ` (partial: ${t.cost.casesReporting}/${t.cost.cases} cases reported cost)` : ''}`
  const g = report.golden
  const lines = [
    `# Agent evaluation report (${report.harnessVersion})`,
    '',
    `- Mode: ${report.mode === 'replay' ? 'replay of recorded runs' : 'injected agent, run in this process'}`,
    `- Agent: ${report.agent.name} ${report.agent.version} (backend: ${report.agent.declaredBackend})`,
    `- Commit: ${report.commit ?? 'not recorded'}${report.commitSource ? ` (from ${report.commitSource})` : ''}${report.workingTreeClean === false ? ', working tree has uncommitted changes' : ''}`,
    `- Golden cases: ${g ? `${g.file} v${g.version}, contract ${g.contractVersion}${g.sha256 ? `, sha256 ${g.sha256.slice(0, 12)}` : ''}` : 'not recorded'}`,
    `- Dataset (from the runs' evidence): ${datasetLine(report)}`,
    `- Semantic review: ${report.semanticReview.critic}. Assessed: ${report.semanticReview.assessed}. Not assessed: ${report.semanticReview.notAssessed}.`,
    `- Generated: ${report.generatedAt}`,
    `- Exit code: ${exitCodeFor(report)}`,
    '',
    `**${t.passed}/${t.cases} passed** · ${t.failed} failed · ${t.errors} errors · ${t.timedOut} timed out · ${t.notRun} not run · **${t.blockingFailures} blocking failures** · ${t.unassessed} unassessed items · ${t.toolCalls} tool calls · cost ${cost}`,
    '',
    `- Tokens: input ${tokenLine(t.tokens.input, t.tokens.inputCoverage)}; output ${tokenLine(t.tokens.output, t.tokens.outputCoverage)}; both directions measured in ${t.tokens.casesReporting}/${t.tokens.cases} cases`,
    t.latencyMs.kind === 'replay-playback'
      ? `- Replay playback and evaluation overhead (not the agent's execution latency; scoring excluded): total ${t.latencyMs.total} ms, max ${t.latencyMs.max} ms`
      : `- Execution latency measured here (scoring excluded): total ${t.latencyMs.total} ms, max ${t.latencyMs.max} ms`,
    ...(t.latencyMs.kind === 'replay-playback'
      ? [`- Recorded execution latency (declared by recordings, unverified): ${t.latencyMs.recordedExecution.total === null ? 'unknown' : `total ${t.latencyMs.recordedExecution.total} ms, max ${t.latencyMs.recordedExecution.max} ms`} (${t.latencyMs.recordedExecution.casesReporting}/${t.latencyMs.recordedExecution.cases} cases)`]
      : []),
    '',
    `| Case | Category | Status | Blocking | Abstention | Tools | Claims supported | Expected claims | Unassessed | ${t.latencyMs.kind === 'replay-playback' ? 'Playback (ms) | Recorded execution (ms)' : 'Execution (ms) | Recorded execution (ms)'} | Cost (USD) |`,
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...report.cases.map((r) => {
      const m = r.metrics
      const abstains = r.checks.find((k) => k.id === 'abstains')
      return `| ${r.id} | ${r.category} | ${r.status} | ${r.blockingFailure ? 'yes' : ''} | ${abstains ? (abstains.pass ? 'passed' : 'failed') : 'n/a'} | ${m.toolCalls} | ${m.claimsSupported}/${m.claimsPublished} | ${m.expectedClaimsMatched}/${m.expectedClaimsTotal} | ${r.unassessed.length} | ${m.latencyMs} | ${m.recordedExecutionMs ?? 'unknown'} | ${m.costUsd ?? ''} |`
    }),
    '',
    '## Failures',
    '',
  ]
  const failing = report.cases.filter((r) => r.status !== 'pass')
  if (failing.length === 0) lines.push('None.', '')
  for (const r of failing) {
    lines.push(`### ${r.id}: ${r.title}`, '')
    if (r.error) lines.push(`- ${r.status}: ${r.error}`)
    for (const k of r.checks.filter((x) => !x.pass)) lines.push(`- ${k.blocking ? '**blocking** ' : ''}${k.id}: ${k.detail}`)
    lines.push('')
  }
  lines.push('## Not assessed', '', 'A pass says nothing about these items.', '')
  const withGaps = report.cases.filter((r) => r.unassessed.length)
  if (withGaps.length === 0) lines.push('None.', '')
  for (const r of withGaps) lines.push(`### ${r.id}`, '', ...r.unassessed.map((u) => `- ${u}`), '')
  if (report.mode === 'replay') {
    lines.push(
      '## Recordings',
      '',
      'The SHA-256 identifies the bytes replayed. What a recording declares about itself is unverified. Dataset identity comes from the evidence.',
      '',
      '| Case | File | SHA-256 | Declared (unverified) | Invalid declarations | Dataset from evidence |',
      '|---|---|---|---|---|---|',
    )
    for (const r of report.cases) {
      const rec = r.provenance.recording
      const w = rec?.declared
      const ds = r.dataset
      lines.push(`| ${r.id} | ${rec ? (rec.file ?? 'in memory') : 'none'} | ${rec ? rec.sha256.slice(0, 16) : ''} | ${w ? Object.entries(w).map(([k, v]) => `${k}: ${v}`).join(', ') : rec ? 'none' : ''} | ${rec?.declarationProblems.join('; ') ?? ''} | ${ds.status === 'missing' ? 'none' : ds.versions.join(', ')}${ds.agreement === 'conflicts' ? ' (conflicts with the declaration)' : ds.agreement === 'declared-only' ? ' (declared only)' : ''} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}
