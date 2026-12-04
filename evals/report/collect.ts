/**
 * C-08: the integration report. Pure functions: what the runner observed and what each suite wrote, in; one report out.
 *
 * Fail closed. Nothing here approves on missing, stale, malformed, contradictory or merely declared evidence:
 *   - a suite result is used only if the runner saw its process finish normally, with an exit code that fits the
 *     result, and the result file is fresh for this invocation (runner.ts establishes that);
 *   - aggregate counts are reconciled with the individual results; any contradiction blocks;
 *   - required evaluation areas must actually have run: unit and contract tests, verifiers, the runtime, adversarial
 *     tests including the runtime-limit enforcement, the golden catalogue case by case, and the browser suite;
 *   - "integrated" comes only from how the RUNNER ran a suite (runner-controlled execution provenance), never from
 *     what a report says about itself (`declaredBackend`, Playwright metadata);
 *   - the defect register must load and validate; every expected failure must point at an open registered defect.
 *
 * Two properties of execution are kept apart:
 *   application     none (no agent or backend) | replay (recorded output, not executed) | mocked-backend (a
 *                   synthetic transport stands in for the backend) | composed-runtime (the actual merged application)
 *   modelTransport  none | offline-mock | live
 * A suite is integrated when its application is the composed runtime, whatever the model transport; the report always
 * says which transport it was.
 */

export const REPORT_VERSION = 'c08-0.2.0'

export type Application = 'none' | 'replay' | 'mocked-backend' | 'composed-runtime'
export type ModelTransport = 'none' | 'offline-mock' | 'live'
export type Mode = 'offline' | 'mock' | 'integrated'
export type SuiteId = 'unit' | 'agent-harness' | 'browser'

/** How the runner ran a suite. Set by the runner from its own command line; never read from a suite's output. */
export interface Execution {
  application: Application
  modelTransport: ModelTransport
  /** What the runner invoked, for the record. */
  how: string
}

export const modeOf = (e: Execution): Mode => (e.application === 'composed-runtime' ? 'integrated' : e.application === 'none' ? 'offline' : 'mock')

/** What the runner observed about one child process and its result file. */
export interface SuiteRun {
  id: SuiteId
  invocationId: string
  execution: Execution | null
  /** The candidate commit HEAD pointed at when the child started. */
  sha: string | null
  startedAtMs: number
  durationMs: number
  exitCode: number | null
  signal: string | null
  spawnError: string | null
  timedOut: boolean
  artifact: { path: string; existedBefore: boolean; exists: boolean; modifiedAtMs: number | null } | null
}

export interface TestItem {
  name: string
  file: string
  detail?: string
}

export interface Area {
  area: string
  tests: number
  passed: number
  failed: number
  pending: number
  expectedFailures: number
}

export interface SuiteResult {
  id: SuiteId
  title: string
  execution: Execution | null
  mode: Mode | null
  sha: string | null
  /** False when the result cannot support approval at all (see `problems`). */
  trusted: boolean
  /** Why the result cannot be trusted: subprocess, freshness, malformed or contradictory evidence. Each blocks. */
  problems: string[]
  totals: { tests: number; passed: number; failed: number; pending: number; expectedFailures: number }
  failures: TestItem[]
  pending: TestItem[]
  expectedFailures: TestItem[]
  areas: Area[]
  metrics: Record<string, string | number | boolean | null>
  /** Not blocking, not passing: unmeasured, unassessed or partial. */
  notes: string[]
}

export type Severity = 'critical' | 'serious' | 'moderate' | 'minor'
export type DefectStatus = 'open' | 'fixed' | 'accepted'
export interface Defect {
  id: string
  severity: Severity
  status: DefectStatus
  area: string
  owner: string
  summary: string
  foundBy: string
}

/** The register as loaded: what was read, and what was wrong with it. */
export type RegisterLoad = { ok: true; defects: Defect[]; limitations: string[]; problems: string[] } | { ok: false; reason: string }

/** The golden catalogue the harness must cover, as pinned in the repository. */
export interface Catalogue {
  file: string
  sha256: string
  version: string
  cases: { id: string; branches: string[] }[]
}

export interface Candidate {
  shaBefore: string | null
  shaAfter: string | null
  branch: string | null
  cleanBefore: boolean | null
  cleanAfter: boolean | null
}

export interface IntegrationReport {
  reportVersion: string
  invocationId: string
  generatedAt: string
  candidate: Candidate
  suites: SuiteResult[]
  missingSuites: SuiteId[]
  coverage: { requirement: string; met: boolean; detail: string }[]
  defects: Defect[]
  limitations: string[]
  blockers: string[]
  incomplete: string[]
  verdict: 'approved' | 'blocked' | 'incomplete'
}

/* ------------------------------------------------------------------ *
 * Small, strict readers
 * ------------------------------------------------------------------ */

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
/** Terminal colour codes, as Playwright puts them in error messages. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const firstLine = (s: string) => s.replace(ANSI, '').split('\n').find((l) => l.trim() !== '')?.trim().slice(0, 300) ?? ''

/** Area of a test file, by the folder it lives in. */
export function areaOf(file: string): string {
  const f = '/' + file.replace(/\\/g, '/')
  const rules: [RegExp, string][] = [
    [/\/evals\/adversarial\/runtime-limits\./, 'C-06 runtime-limit enforcement'],
    [/\/evals\/adversarial\//, 'C-06 adversarial'],
    [/\/evals\/harness\//, 'C-05 harness'],
    [/\/evals\/golden\//, 'Golden cases'],
    [/\/evals\/report\//, 'C-08 report'],
    [/\/server\/verification\//, 'Verifiers (C-02, C-03)'],
    [/\/server\/(registry|demo)\//, 'Tool registry (A-05)'],
    [/\/server\/(investigation|provider|publication|integration|http)\//, 'Agent runtime (A-06–A-08)'],
    [/\/server\//, 'Server'],
    [/\/shared\//, 'Shared contracts'],
    [/\/scripts\//, 'Data scripts'],
    [/\/src\/agent-ui\//, 'Assisted-mode UI'],
    [/\/src\//, 'Manual tool'],
    [/\/e2e\/assist/, 'Browser: assisted mode'],
    [/\/e2e\/manual/, 'Browser: manual tool'],
  ]
  return rules.find(([re]) => re.test(f))?.[1] ?? 'Other'
}

type Outcome = 'passed' | 'failed' | 'pending' | 'expected-failure'
function tally(items: { area: string; outcome: Outcome }[]): Area[] {
  const by = new Map<string, Area>()
  for (const i of items) {
    const a = by.get(i.area) ?? { area: i.area, tests: 0, passed: 0, failed: 0, pending: 0, expectedFailures: 0 }
    a.tests++
    if (i.outcome === 'passed') a.passed++
    else if (i.outcome === 'failed') a.failed++
    else if (i.outcome === 'expected-failure') a.expectedFailures++
    else a.pending++
    by.set(i.area, a)
  }
  return [...by.values()].sort((x, y) => x.area.localeCompare(y.area))
}

function emptyResult(run: SuiteRun, title: string): SuiteResult {
  return {
    id: run.id,
    title,
    execution: run.execution,
    mode: run.execution ? modeOf(run.execution) : null,
    sha: run.sha,
    trusted: false,
    problems: [],
    totals: { tests: 0, passed: 0, failed: 0, pending: 0, expectedFailures: 0 },
    failures: [],
    pending: [],
    expectedFailures: [],
    areas: [],
    metrics: {},
    notes: [],
  }
}

export const MTIME_TOLERANCE_MS = 2000

/** What the runner saw, checked before any result is read. Each problem makes the suite untrusted. */
export function processProblems(run: SuiteRun): string[] {
  const p: string[] = []
  if (run.spawnError) p.push(`could not be started: ${run.spawnError}`)
  if (run.timedOut) p.push('did not finish before its deadline and was terminated')
  if (run.signal) p.push(`was killed by ${run.signal}`)
  if (run.exitCode === null && !run.spawnError && !run.timedOut && !run.signal) p.push('ended without an exit code')
  if (!run.execution) p.push('has no runner-recorded execution provenance')
  if (!run.artifact) p.push('has no result file')
  else {
    if (run.artifact.existedBefore) p.push('its result file existed before this invocation started (stale)')
    if (!run.artifact.exists) p.push('wrote no result file')
    // A 2 s tolerance for coarse file-system clocks; the fresh per-invocation folder is the primary guarantee.
    else if (run.artifact.modifiedAtMs === null || run.artifact.modifiedAtMs < run.startedAtMs - MTIME_TOLERANCE_MS) p.push('its result file predates this invocation (stale)')
  }
  return p
}

/* ------------------------------------------------------------------ *
 * vitest
 * ------------------------------------------------------------------ */

const VITEST_STATUS = new Set(['passed', 'failed', 'pending', 'skipped', 'todo', 'disabled'])
const LOAD_FAILURE = '(file failed to load)'

/** vitest `--reporter=json`, reconciled: aggregate counts against every assertion, file status against its tests. */
export function fromVitest(json: unknown, run: SuiteRun, root = ''): SuiteResult {
  const r = emptyResult(run, 'Unit, contract, verifier, golden, harness and adversarial tests (vitest)')
  r.problems.push(...processProblems(run))
  if (!isObj(json) || !Array.isArray(json.testResults)) {
    r.problems.push('the vitest result is malformed (no testResults list)')
    return r
  }
  const items: { area: string; outcome: Outcome }[] = []
  let malformed = 0
  for (const file of json.testResults) {
    if (!isObj(file) || typeof file.name !== 'string' || !Array.isArray(file.assertionResults)) {
      malformed++
      continue
    }
    // Repo-relative: a report must not carry anyone's local folder.
    const path = root && file.name.startsWith(`${root}/`) ? file.name.slice(root.length + 1) : file.name
    const area = areaOf(path)
    let fileFailed = false
    if (file.assertionResults.length === 0 && str(file.status) === 'failed') {
      fileFailed = true
      r.failures.push({ name: LOAD_FAILURE, file: path, detail: firstLine(str(file.message)) })
      items.push({ area, outcome: 'failed' })
    }
    for (const a of file.assertionResults) {
      if (!isObj(a) || !VITEST_STATUS.has(str(a.status))) {
        malformed++
        continue
      }
      const s = str(a.status)
      const name = str(a.fullName) || str(a.title)
      if (s === 'passed') items.push({ area, outcome: 'passed' })
      else if (s === 'failed') {
        fileFailed = true
        r.failures.push({ name, file: path, detail: firstLine((Array.isArray(a.failureMessages) ? a.failureMessages : []).map(str).join('\n')) })
        items.push({ area, outcome: 'failed' })
      } else {
        r.pending.push({ name, file: path, detail: s })
        items.push({ area, outcome: 'pending' })
      }
    }
    if (str(file.status) === 'passed' && fileFailed) r.problems.push(`contradictory: ${path} is reported passed but has failures`)
    if (str(file.status) === 'failed' && !fileFailed) r.problems.push(`contradictory: ${path} is reported failed but none of its tests failed`)
  }
  if (malformed) r.problems.push(`${malformed} malformed vitest entr${malformed === 1 ? 'y' : 'ies'}`)
  const count = (o: Outcome) => items.filter((i) => i.outcome === o).length
  const loadFailures = r.failures.filter((f) => f.name === LOAD_FAILURE).length
  r.totals = { tests: items.length, passed: count('passed'), failed: count('failed'), pending: count('pending'), expectedFailures: 0 }
  // Reconcile vitest's own aggregates with the individual results.
  const agg: [string, unknown, number][] = [
    ['numTotalTests', json.numTotalTests, items.length - loadFailures],
    ['numPassedTests', json.numPassedTests, count('passed')],
    ['numFailedTests', json.numFailedTests, r.failures.length - loadFailures],
  ]
  for (const [k, v, want] of agg) {
    if (!isCount(v)) r.problems.push(`the vitest result is malformed (${k} is not a count)`)
    else if (v !== want) r.problems.push(`contradictory: vitest reports ${k} ${v}, the individual results give ${want}`)
  }
  if (isCount(json.numPendingTests) && isCount(json.numTodoTests) && json.numPendingTests + json.numTodoTests !== count('pending')) {
    r.problems.push(`contradictory: vitest reports ${json.numPendingTests + json.numTodoTests} pending or todo, the individual results give ${count('pending')}`)
  }
  if (typeof json.success === 'boolean' && json.success !== (r.failures.length === 0)) r.problems.push(`contradictory: vitest reports success ${json.success} with ${r.failures.length} failure(s)`)
  if (isNum(json.startTime) && json.startTime < run.startedAtMs) r.problems.push('the vitest result started before this invocation (stale)')
  // Exit code: 0 exactly when nothing failed.
  if (run.exitCode !== null && run.exitCode !== (r.failures.length === 0 ? 0 : 1)) r.problems.push(`exit code ${run.exitCode} does not fit ${r.failures.length} failure(s)`)
  r.areas = tally(items)
  r.trusted = r.problems.length === 0
  return r
}

/* ------------------------------------------------------------------ *
 * The C-05 agent harness
 * ------------------------------------------------------------------ */

const CASE_STATUS = new Set(['pass', 'fail', 'error', 'timeout', 'not-run'])

/**
 * The C-05 harness report.json, reconciled with its own cases and checked against the pinned catalogue. Its mode is the
 * runner's; what the report declares about its backend is recorded as a declaration only.
 */
export function fromHarness(json: unknown, run: SuiteRun, catalogue: Catalogue | null): SuiteResult {
  const r = emptyResult(run, 'Agent harness (C-05)')
  r.problems.push(...processProblems(run))
  if (!isObj(json) || !isObj(json.totals) || !Array.isArray(json.cases)) {
    r.problems.push('the harness report is malformed (no totals or cases)')
    return r
  }
  const t = json.totals
  const agent = isObj(json.agent) ? json.agent : {}
  r.title = `Agent harness (C-05): ${str(json.mode) || 'unknown'} run of "${str(agent.name) || 'unnamed'}"`
  r.sha = typeof json.commit === 'string' ? json.commit : null
  const items: { area: string; outcome: Outcome }[] = []
  const seen = new Set<string>()
  let malformed = 0
  for (const c of json.cases) {
    if (!isObj(c) || typeof c.id !== 'string' || !CASE_STATUS.has(str(c.status)) || !Array.isArray(c.checks)) {
      malformed++
      continue
    }
    if (seen.has(c.id)) r.problems.push(`contradictory: golden case ${c.id} is reported twice`)
    seen.add(c.id)
    const name = `${c.id} ${str(c.title)}`.trim()
    const area = `Golden: ${str(c.category) || 'uncategorised'}`
    const failed = c.checks.filter((k): k is Json => isObj(k) && k.pass === false)
    const blockingFailed = failed.some((k) => k.blocking === true)
    if (c.status === 'pass') {
      if (failed.length) r.problems.push(`contradictory: ${c.id} is reported passing with failed checks (${failed.map((k) => str(k.id)).join(', ')})`)
      if (c.checks.length === 0) r.problems.push(`contradictory: ${c.id} is reported passing with no checks`)
      if (c.blockingFailure === true) r.problems.push(`contradictory: ${c.id} is reported passing with a blocking failure`)
      items.push({ area, outcome: 'passed' })
    } else if (c.status === 'not-run') {
      r.pending.push({ name, file: 'agent-harness', detail: 'not run' })
      items.push({ area, outcome: 'pending' })
    } else {
      if (c.status === 'fail' && failed.length === 0) r.problems.push(`contradictory: ${c.id} is reported failing with no failed check`)
      if (c.status === 'fail' && (c.blockingFailure === true) !== blockingFailed) r.problems.push(`contradictory: ${c.id}'s blocking flag does not match its checks`)
      r.failures.push({ name, file: 'agent-harness', detail: [str(c.status), ...failed.map((k) => `${str(k.id)}: ${str(k.detail)}`), str(c.error)].filter(Boolean).join('; ').slice(0, 300) })
      items.push({ area, outcome: 'failed' })
    }
  }
  if (malformed) r.problems.push(`${malformed} malformed harness case entr${malformed === 1 ? 'y' : 'ies'}`)
  const cases = json.cases.filter(isObj)
  const statusCount = (s: string) => cases.filter((c) => c.status === s).length
  const agg: [string, unknown, number][] = [
    ['cases', t.cases, cases.length],
    ['passed', t.passed, statusCount('pass')],
    ['failed', t.failed, statusCount('fail')],
    ['errors', t.errors, statusCount('error')],
    ['timedOut', t.timedOut, statusCount('timeout')],
    ['notRun', t.notRun, statusCount('not-run')],
    ['blockingFailures', t.blockingFailures, cases.filter((c) => c.blockingFailure === true).length],
  ]
  for (const [k, v, want] of agg) {
    if (!isCount(v)) r.problems.push(`the harness report is malformed (totals.${k} is not a count)`)
    else if (v !== want) r.problems.push(`contradictory: the harness reports ${k} ${v}, its cases give ${want}`)
  }
  // Exit code: the harness's own rule (0 all pass, 1 any blocking failure, 2 otherwise).
  const blocking = cases.some((c) => c.blockingFailure === true)
  const allPass = cases.length > 0 && cases.every((c) => c.status === 'pass')
  const wantExit = blocking ? 1 : allPass ? 0 : 2
  if (run.exitCode !== null && run.exitCode !== wantExit) r.problems.push(`exit code ${run.exitCode} does not fit the report (expected ${wantExit})`)
  // Bound to this invocation's commit and time.
  if (run.sha && r.sha && !sameCommit(r.sha, run.sha)) r.problems.push(`the report is for ${r.sha.slice(0, 12)}, not ${run.sha.slice(0, 12)}`)
  const generated = Date.parse(str(json.generatedAt))
  if (Number.isNaN(generated)) r.problems.push('the harness report has no valid generatedAt')
  else if (generated < run.startedAtMs) r.problems.push('the harness report was generated before this invocation (stale)')
  // Execution provenance is the runner's. A report that contradicts it is not evidence of anything.
  const mode = str(json.mode)
  if (run.execution) {
    if (run.execution.application === 'replay' && mode !== 'replay') r.problems.push(`the runner replayed recordings, but the report says ${mode || 'nothing'}`)
    if (run.execution.application === 'composed-runtime' && (mode !== 'injected' || str(agent.name) !== 'integrated-offline-runtime')) r.problems.push('the runner ran the composed runtime, but the report is not an injected run of it')
  }
  if (catalogue) {
    r.metrics.catalogue = `${catalogue.file} v${catalogue.version}`
    const golden = isObj(json.golden) ? json.golden : {}
    if (str(golden.sha256) !== catalogue.sha256) r.problems.push(`the report ran another catalogue than the pinned ${catalogue.file} (sha256 ${str(golden.sha256).slice(0, 12) || 'none'})`)
  }
  // Measurements, as the harness measured them; unknown stays unknown.
  const cost = isObj(t.cost) ? t.cost : {}
  const tokens = isObj(t.tokens) ? t.tokens : {}
  const latency = isObj(t.latencyMs) ? t.latencyMs : {}
  const dir = (k: string) => (isObj(tokens[k]) ? str((tokens[k] as Json).coverage) || null : null)
  const ran = statusCount('not-run') < cases.length
  r.metrics = {
    ...r.metrics,
    harnessVersion: str(json.harnessVersion) || null,
    reportMode: mode || null,
    declaredBackend: str(agent.declaredBackend) || null,
    blockingFailures: isCount(t.blockingFailures) ? t.blockingFailures : null,
    timedOut: isCount(t.timedOut) ? t.timedOut : null,
    errors: isCount(t.errors) ? t.errors : null,
    toolCalls: isCount(t.toolCalls) ? t.toolCalls : null,
    unassessed: isCount(t.unassessed) ? t.unassessed : null,
    costUsd: isNum(t.costUsd) && t.costUsd >= 0 ? t.costUsd : null,
    costCoverage: str(cost.coverage) || null,
    inputTokens: isCount(tokens.input) ? tokens.input : null,
    outputTokens: isCount(tokens.output) ? tokens.output : null,
    inputTokenCoverage: dir('inputCoverage'),
    outputTokenCoverage: dir('outputCoverage'),
    latencyKind: str(latency.kind) || null,
    latencyTotalMs: ran && isNum(latency.total) ? latency.total : null,
    latencyMaxMs: ran && isNum(latency.max) ? latency.max : null,
    recordedExecutionMs: isObj(latency.recordedExecution) && isNum(latency.recordedExecution.total) ? latency.recordedExecution.total : null,
    datasetVersion: typeof json.datasetVersion === 'string' ? json.datasetVersion : null,
    datasetStatus: isObj(json.datasets) ? str(json.datasets.status) || null : null,
  }
  // Recording provenance, preserved as reported (declarations stay unverified).
  const recordings = cases.flatMap((c) => {
    const rec = isObj(c.provenance) && isObj(c.provenance.recording) ? c.provenance.recording : null
    if (!rec) return []
    const declared = isObj(rec.declared) ? rec.declared : isObj(rec.recordedWith) ? rec.recordedWith : {}
    const keep = ['model', 'promptVersion', 'fixtureVersion', 'datasetVersion'].filter((k) => typeof declared[k] === 'string').map((k) => `${k} ${str(declared[k])}`)
    return [`${str(c.id)}: sha256 ${str(rec.sha256).slice(0, 16)}${keep.length ? `, declared (unverified) ${keep.join(', ')}` : ''}`]
  })
  if (recordings.length) r.metrics.recordings = recordings.join(' | ')
  const unassessed = isCount(t.unassessed) ? t.unassessed : 0
  if (unassessed > 0) r.notes.push(`${unassessed} golden item(s) were not assessed (semantic checks with a mocked critic, or unsupported qualifiers): not passing`)
  if (str(cost.coverage) !== 'complete') r.notes.push(`cost ${str(cost.coverage) || 'unknown'} coverage: ${isCount(cost.casesReporting) ? cost.casesReporting : '?'} of ${isCount(cost.cases) ? cost.cases : '?'} cases measured`)
  if (str(latency.kind) === 'replay-playback') r.notes.push('latency is replay playback and evaluation overhead, not execution latency')
  if (mode === 'replay') r.notes.push('a replay of recorded output is not an execution of the application')
  r.areas = tally(items)
  r.totals = { tests: items.length, passed: items.filter((i) => i.outcome === 'passed').length, failed: r.failures.length, pending: r.pending.length, expectedFailures: 0 }
  r.trusted = r.problems.length === 0
  return r
}

/* ------------------------------------------------------------------ *
 * Playwright
 * ------------------------------------------------------------------ */

const PW_TEST_STATUS = new Set(['expected', 'unexpected', 'flaky', 'skipped'])
const PW_RESULT_STATUS = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted'])

/** Playwright `--reporter=json`, reconciled: global errors, every attempt, retries and the stats against the tests. */
export function fromPlaywright(json: unknown, run: SuiteRun): SuiteResult {
  const r = emptyResult(run, 'Browser regression (C-07, Playwright)')
  r.problems.push(...processProblems(run))
  if (!isObj(json) || !Array.isArray(json.suites) || !isObj(json.stats)) {
    r.problems.push('the Playwright result is malformed (no suites or stats)')
    return r
  }
  const globalErrors = Array.isArray(json.errors) ? json.errors : []
  if (globalErrors.length > 0) r.problems.push(`Playwright reported ${globalErrors.length} global error(s): ${firstLine(str(isObj(globalErrors[0]) ? globalErrors[0].message : ''))}`)
  const items: { area: string; outcome: Outcome; status: string }[] = []
  let malformed = 0
  const walk = (suite: Json, path: string[]) => {
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      if (!isObj(spec) || !Array.isArray(spec.tests)) {
        malformed++
        continue
      }
      const file = str(spec.file)
      for (const t of spec.tests) {
        const name = [...path, str(spec.title)].filter(Boolean).join(' › ')
        if (!isObj(t) || !PW_TEST_STATUS.has(str(t.status)) || !Array.isArray(t.results)) {
          malformed++
          continue
        }
        const status = str(t.status)
        const area = areaOf('/e2e/' + file)
        const results = t.results.filter(isObj)
        const statuses = results.map((x) => str(x.status))
        if (results.length !== t.results.length || statuses.some((s) => !PW_RESULT_STATUS.has(s))) {
          r.problems.push(`malformed attempts for "${name}"`)
          continue
        }
        const last = statuses.at(-1)
        const lastResult = results.at(-1)
        const error = lastResult && isObj(lastResult.error) ? firstLine(str(lastResult.error.message)) : ''
        const expectFail = str(t.expectedStatus) === 'failed'
        if (status === 'skipped') {
          if (statuses.some((s) => s !== 'skipped')) r.problems.push(`contradictory: "${name}" is skipped but has attempts that ran`)
          r.pending.push({ name, file })
          items.push({ area, outcome: 'pending', status })
          continue
        }
        if (results.length === 0) {
          r.problems.push(`"${name}" is reported ${status} with no attempts`)
          continue
        }
        if (status === 'expected') {
          if (results.length > 1) r.problems.push(`contradictory: "${name}" is expected but needed ${results.length} attempts (that is flaky)`)
          if (expectFail ? last !== 'failed' : last !== 'passed') r.problems.push(`contradictory: "${name}" is expected but its attempt ${last}`)
          if (expectFail) {
            const description = (Array.isArray(t.annotations) ? t.annotations : []).filter(isObj).map((a) => str(a.description)).find(Boolean)
            r.expectedFailures.push({ name, file, ...(description ? { detail: description } : {}) })
            items.push({ area, outcome: 'expected-failure', status })
          } else items.push({ area, outcome: 'passed', status })
        } else if (status === 'flaky') {
          if (results.length < 2 || last !== 'passed' || !statuses.slice(0, -1).some((s) => s !== 'passed')) r.problems.push(`contradictory: "${name}" is reported flaky without a failed attempt and a later pass`)
          r.failures.push({ name, file, detail: 'flaky: passed only on retry' })
          items.push({ area, outcome: 'failed', status })
        } else {
          if (last === 'passed' && !expectFail) r.problems.push(`contradictory: "${name}" is unexpected but its last attempt passed`)
          r.failures.push({ name, file, detail: error || last })
          items.push({ area, outcome: 'failed', status })
        }
      }
    }
    for (const child of Array.isArray(suite.suites) ? suite.suites : []) {
      if (!isObj(child)) {
        malformed++
        continue
      }
      const title = str(child.title)
      walk(child, title && !title.endsWith('.ts') ? [...path, title] : path)
    }
  }
  for (const s of json.suites) if (isObj(s)) walk(s, [])
  if (malformed) r.problems.push(`${malformed} malformed Playwright entr${malformed === 1 ? 'y' : 'ies'}`)
  const stats = json.stats
  const byStatus = (s: string) => items.filter((i) => i.status === s).length
  for (const [k, want] of [['expected', byStatus('expected')], ['unexpected', byStatus('unexpected')], ['flaky', byStatus('flaky')], ['skipped', byStatus('skipped')]] as const) {
    if (!isCount(stats[k])) r.problems.push(`the Playwright result is malformed (stats.${k} is not a count)`)
    else if (stats[k] !== want) r.problems.push(`contradictory: Playwright reports ${k} ${String(stats[k])}, its tests give ${want}`)
  }
  const started = Date.parse(str(stats.startTime))
  if (!Number.isNaN(started) && started < run.startedAtMs) r.problems.push('the Playwright result started before this invocation (stale)')
  if (run.exitCode !== null && run.exitCode !== (byStatus('unexpected') > 0 || globalErrors.length > 0 ? 1 : 0)) r.problems.push(`exit code ${run.exitCode} does not fit the result`)
  r.metrics = { durationMs: isNum(stats.duration) ? Math.round(stats.duration) : null }
  r.areas = tally(items)
  r.totals = { tests: items.length, passed: items.filter((i) => i.outcome === 'passed').length, failed: r.failures.length, pending: r.pending.length, expectedFailures: r.expectedFailures.length }
  r.trusted = r.problems.length === 0
  return r
}

/* ------------------------------------------------------------------ *
 * The defect register
 * ------------------------------------------------------------------ */

const SEVERITIES: readonly Severity[] = ['critical', 'serious', 'moderate', 'minor']
const STATUSES: readonly DefectStatus[] = ['open', 'fixed', 'accepted']
const DEFECT_ID = /^D-[0-9A-Z][0-9A-Z-]{0,30}$/

/** Validates a parsed register. Every problem is kept; nothing is silently dropped. */
export function parseRegister(raw: unknown): RegisterLoad {
  if (!isObj(raw)) return { ok: false, reason: 'the defect register is not a JSON object' }
  if (!Array.isArray(raw.defects)) return { ok: false, reason: 'the defect register has no defects list' }
  if (!Array.isArray(raw.limitations) || raw.limitations.some((l) => typeof l !== 'string' || l.trim() === '')) return { ok: false, reason: 'the defect register has no valid limitations list' }
  const defects: Defect[] = []
  const problems: string[] = []
  const ids = new Set<string>()
  raw.defects.forEach((d, i) => {
    const where = isObj(d) && typeof d.id === 'string' ? d.id : `entry ${i}`
    if (!isObj(d)) return void problems.push(`defect ${where} is not an object`)
    const bad: string[] = []
    if (typeof d.id !== 'string' || !DEFECT_ID.test(d.id)) bad.push('id')
    if (!SEVERITIES.includes(d.severity as Severity)) bad.push('severity')
    if (!STATUSES.includes(d.status as DefectStatus)) bad.push('status')
    for (const k of ['area', 'owner', 'summary', 'foundBy']) if (typeof d[k] !== 'string' || (d[k] as string).trim() === '') bad.push(k)
    if (bad.length) return void problems.push(`defect ${where} is malformed (${bad.join(', ')})`)
    if (ids.has(d.id as string)) return void problems.push(`defect ${where} is registered twice`)
    ids.add(d.id as string)
    defects.push({ id: str(d.id), severity: d.severity as Severity, status: d.status as DefectStatus, area: str(d.area), owner: str(d.owner), summary: str(d.summary), foundBy: str(d.foundBy) })
  })
  return { ok: true, defects, limitations: raw.limitations as string[], problems }
}

/** Reads the register text; missing or unreadable is reported, never treated as an empty register. */
export function loadRegister(text: string | null): RegisterLoad {
  if (text === null) return { ok: false, reason: 'the defect register is missing or unreadable' }
  try {
    return parseRegister(JSON.parse(text))
  } catch {
    return { ok: false, reason: 'the defect register is not valid JSON' }
  }
}

/* ------------------------------------------------------------------ *
 * Coverage requirements
 * ------------------------------------------------------------------ */

/** Unit areas that must have executed tests (not only pending ones). */
export const REQUIRED_UNIT_AREAS = [
  'Shared contracts',
  'Verifiers (C-02, C-03)',
  'Tool registry (A-05)',
  'Agent runtime (A-06–A-08)',
  'Golden cases',
  'C-05 harness',
  'C-06 adversarial',
  'C-06 runtime-limit enforcement',
] as const
export const REQUIRED_BROWSER_AREAS = ['Browser: assisted mode', 'Browser: manual tool'] as const
export const REQUIRED_SUITES: readonly SuiteId[] = ['unit', 'agent-harness', 'browser']

function coverageOf(suites: SuiteResult[], catalogue: Catalogue | null, harnessJson: unknown): IntegrationReport['coverage'] {
  const out: IntegrationReport['coverage'] = []
  const unit = suites.find((s) => s.id === 'unit')
  for (const area of REQUIRED_UNIT_AREAS) {
    const a = unit?.areas.find((x) => x.area === area)
    const ran = a ? a.passed + a.failed : 0
    out.push({ requirement: `unit: ${area}`, met: ran > 0, detail: a ? `${ran} executed, ${a.pending} pending` : 'no tests' })
  }
  const browser = suites.find((s) => s.id === 'browser')
  for (const area of REQUIRED_BROWSER_AREAS) {
    const a = browser?.areas.find((x) => x.area === area)
    const ran = a ? a.passed + a.failed + a.expectedFailures : 0
    out.push({ requirement: `browser: ${area}`, met: ran > 0, detail: a ? `${ran} executed, ${a.pending} pending` : 'no tests' })
  }
  // The golden catalogue: every pinned case, passed, on a branch the catalogue allows, with nothing left unassessed.
  const harness = suites.find((s) => s.id === 'agent-harness')
  if (!catalogue) {
    out.push({ requirement: 'golden: the pinned catalogue', met: false, detail: 'the catalogue could not be read' })
    return out
  }
  const cases = harness && isObj(harnessJson) && Array.isArray(harnessJson.cases) ? harnessJson.cases.filter(isObj) : []
  const byId = new Map(cases.map((c) => [str(c.id), c]))
  const missing = catalogue.cases.filter((c) => !byId.has(c.id)).map((c) => c.id)
  const extra = cases.map((c) => str(c.id)).filter((id) => !catalogue.cases.some((c) => c.id === id))
  const notPassed = catalogue.cases.filter((c) => byId.has(c.id) && byId.get(c.id)!.status !== 'pass').map((c) => c.id)
  const wrongBranch = catalogue.cases.filter((c) => c.branches.length > 0 && byId.get(c.id)?.status === 'pass' && !c.branches.includes(str(byId.get(c.id)!.branch))).map((c) => c.id)
  const unassessed = cases.filter((c) => Array.isArray(c.unassessed) && c.unassessed.length > 0).map((c) => str(c.id))
  const all = missing.length === 0 && extra.length === 0 && cases.length > 0
  out.push({ requirement: `golden: all ${catalogue.cases.length} cases of ${catalogue.file} v${catalogue.version} evaluated`, met: all, detail: all ? `${catalogue.cases.length} evaluated` : `missing ${missing.join(', ') || 'none'}; not in the catalogue ${extra.join(', ') || 'none'}` })
  out.push({ requirement: 'golden: every case passed', met: all && notPassed.length === 0, detail: !all ? 'not all evaluated' : notPassed.length ? `not passed: ${notPassed.join(', ')}` : 'all passed' })
  out.push({ requirement: 'golden: every passing case on a branch the catalogue allows', met: all && wrongBranch.length === 0, detail: wrongBranch.length ? `no allowed branch recorded: ${wrongBranch.join(', ')}` : all ? 'as the catalogue allows' : 'not all evaluated' })
  out.push({ requirement: 'golden: every check assessed', met: all && unassessed.length === 0, detail: unassessed.length ? `items not assessed in ${unassessed.length} case(s): ${unassessed.join(', ')}` : all ? 'nothing left unassessed' : 'not all evaluated' })
  return out
}

/* ------------------------------------------------------------------ *
 * The report
 * ------------------------------------------------------------------ */

export interface BuildInput {
  invocationId: string
  candidate: Candidate
  suites: SuiteResult[]
  /** The harness report as read, for case-by-case coverage. */
  harnessJson?: unknown
  catalogue: Catalogue | null
  register: RegisterLoad
  now?: () => Date
}

/** A short SHA and a full SHA name the same commit when one is a prefix of the other (at least 7 characters). */
export function sameCommit(a: string, b: string): boolean {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  return Math.min(x.length, y.length) >= 7 && (x.startsWith(y) || y.startsWith(x))
}

const DEFECT_REF = /D-[0-9A-Z][0-9A-Z-]*[0-9A-Z]/g

export function buildReport({ invocationId, candidate, suites, harnessJson, catalogue, register, now = () => new Date() }: BuildInput): IntegrationReport {
  const blockers: string[] = []
  const incomplete: string[] = []
  const c = candidate

  // The candidate, before and after: one commit, clean throughout.
  if (!c.shaBefore) blockers.push('the candidate commit is unknown')
  else if (!c.shaAfter) blockers.push('HEAD could not be read after the evaluation')
  else if (!sameCommit(c.shaBefore, c.shaAfter)) blockers.push(`HEAD changed during the evaluation (${c.shaBefore.slice(0, 12)} → ${c.shaAfter.slice(0, 12)})`)
  if (c.cleanBefore === false) blockers.push('the working tree had uncommitted changes when the evaluation started')
  if (c.cleanAfter === false) blockers.push('the working tree changed during the evaluation')
  if (c.cleanBefore === null || c.cleanAfter === null) blockers.push('could not tell whether the working tree stayed clean')

  const missingSuites = REQUIRED_SUITES.filter((id) => !suites.some((s) => s.id === id))
  for (const id of missingSuites) blockers.push(`no results for the required ${id} suite`)

  for (const s of suites) {
    for (const p of s.problems) blockers.push(`${s.id}: ${p}`)
    if (!s.sha) blockers.push(`${s.id}: results do not record the commit they ran on`)
    else if (c.shaBefore && !sameCommit(s.sha, c.shaBefore)) blockers.push(`${s.id}: results are for ${s.sha.slice(0, 12)}, not the candidate ${c.shaBefore.slice(0, 12)}`)
    if (s.failures.length > 0) blockers.push(`${s.id}: ${s.failures.length} failing test(s) or case(s)`)
    const executed = s.totals.passed + s.totals.failed + s.totals.expectedFailures
    if (executed === 0) blockers.push(`${s.id}: nothing was executed (${s.totals.pending} pending)`)
    if (s.id === 'agent-harness' && typeof s.metrics.blockingFailures === 'number' && s.metrics.blockingFailures > 0) blockers.push(`agent-harness: ${s.metrics.blockingFailures} blocking failure(s)`)
    for (const n of s.notes) incomplete.push(`${s.id}: ${n}`)
  }

  // Integrated execution, as the runner established it.
  for (const id of ['agent-harness', 'browser'] as const) {
    const s = suites.find((x) => x.id === id)
    if (s && s.mode !== 'integrated') blockers.push(`${id}: ${s.execution ? `${s.execution.application} with ${s.execution.modelTransport} model transport` : 'no execution provenance'}; demo approval needs the composed runtime`)
  }

  // Coverage.
  const coverage = coverageOf(suites, catalogue, harnessJson)
  for (const k of coverage.filter((x) => !x.met)) blockers.push(`coverage not met: ${k.requirement} (${k.detail})`)

  // The register.
  let defects: Defect[] = []
  let limitations: string[] = []
  if (!register.ok) blockers.push(register.reason)
  else {
    defects = register.defects
    limitations = register.limitations
    for (const p of register.problems) blockers.push(`register: ${p}`)
    for (const d of defects.filter((x) => x.status === 'open' && x.severity === 'critical')) blockers.push(`open critical defect ${d.id}: ${d.summary}`)
    // Every expected failure must pin an open, registered defect; a defect marked fixed must not still be pinned.
    for (const s of suites) {
      for (const f of s.expectedFailures) {
        const ids = (f.detail ?? '').match(DEFECT_REF) ?? []
        const known = ids.map((id) => defects.find((d) => d.id === id)).filter((d): d is Defect => !!d)
        if (known.length === 0) blockers.push(`${s.id}: expected failure "${f.name}" does not reference a registered defect`)
        for (const d of known.filter((x) => x.status !== 'open')) blockers.push(`contradictory: ${d.id} is ${d.status}, but "${f.name}" still fails as expected`)
      }
    }
  }

  const verdict = blockers.length > 0 ? 'blocked' : incomplete.length > 0 ? 'incomplete' : 'approved'
  return { reportVersion: REPORT_VERSION, invocationId, generatedAt: now().toISOString(), candidate, suites, missingSuites, coverage, defects, limitations, blockers, incomplete, verdict }
}

/** Safe inside a Markdown table cell: no column breaks, no line breaks, no raw HTML. */
const cell = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|').replace(/\n/g, ' ')
const val = (v: unknown) => (v === null || v === undefined ? 'unknown' : String(v))

/** The human-readable report. */
export function toMarkdown(r: IntegrationReport): string {
  const L: string[] = []
  const sha = r.candidate.shaBefore ?? 'unknown'
  const verdictLine = { approved: 'APPROVED for demo', blocked: 'BLOCKED: not approved for demo', incomplete: 'INCOMPLETE: not approved for demo' }[r.verdict]
  const clean = (v: boolean | null) => (v === true ? 'clean' : v === false ? '**changed**' : 'unknown')
  L.push(`# Integration report: \`${sha.slice(0, 12)}\``, '', `**${verdictLine}.**`, '')
  L.push('| | |', '| --- | --- |')
  L.push(`| Candidate | \`${sha}\`${r.candidate.branch ? ` (${cell(r.candidate.branch)})` : ''} |`)
  L.push(`| HEAD after evaluation | \`${r.candidate.shaAfter ?? 'unknown'}\` |`)
  L.push(`| Working tree | before: ${clean(r.candidate.cleanBefore)}; after: ${clean(r.candidate.cleanAfter)} |`)
  L.push(`| Invocation | \`${r.invocationId}\` |`, `| Generated | ${r.generatedAt} |`, `| Report version | ${r.reportVersion} |`, '')

  L.push('## Release blockers', '', ...(r.blockers.length ? r.blockers.map((b) => `- ${cell(b)}`) : ['None.']), '')
  L.push('## Not passing, not blocking', '', ...(r.incomplete.length ? r.incomplete.map((b) => `- ${cell(b)}`) : ['None.']), '')

  L.push('## Test inventory', '')
  L.push('Execution is what the runner did: **application** none / replay / mocked-backend / composed-runtime, and **model transport** none / offline-mock / live. Only the composed runtime is integrated.', '')
  L.push('| Suite | Application | Model transport | Mode | Trusted | Commit | Tests | Passed | Failed | Pending | Expected failures |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const s of r.suites) {
    L.push(`| ${cell(s.title)} | ${s.execution?.application ?? 'unknown'} | ${s.execution?.modelTransport ?? 'unknown'} | **${s.mode ?? 'unknown'}** | ${s.trusted ? 'yes' : '**no**'} | ${s.sha ? `\`${s.sha.slice(0, 12)}\`` : 'not recorded'} | ${s.totals.tests} | ${s.totals.passed} | ${s.totals.failed} | ${s.totals.pending} | ${s.totals.expectedFailures} |`)
  }
  for (const id of r.missingSuites) L.push(`| ${id} | not run | | | | | | | | | |`)
  L.push('')
  for (const s of r.suites) {
    L.push(`<details><summary>${cell(s.title)}: by area</summary>`, '', '| Area | Tests | Passed | Failed | Pending | Expected failures |', '| --- | --- | --- | --- | --- | --- |')
    for (const a of s.areas) L.push(`| ${cell(a.area)} | ${a.tests} | ${a.passed} | ${a.failed} | ${a.pending} | ${a.expectedFailures} |`)
    L.push('', '</details>', '')
  }

  L.push('## Coverage', '', '| Requirement | Met | Detail |', '| --- | --- | --- |')
  for (const k of r.coverage) L.push(`| ${cell(k.requirement)} | ${k.met ? 'yes' : '**no**'} | ${cell(k.detail)} |`)
  L.push('')

  L.push('## Failures', '')
  const failing = r.suites.flatMap((s) => s.failures.map((f) => ({ s, f })))
  L.push(...(failing.length ? failing.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? `: ${cell(f.detail)}` : ''}`) : ['None.']), '')

  L.push('## Known defects', '')
  if (r.defects.length) {
    L.push('| Id | Severity | Status | Area | Owner | Defect | Pinned by |', '| --- | --- | --- | --- | --- | --- | --- |')
    for (const d of r.defects) L.push(`| ${d.id} | ${d.severity} | ${d.status} | ${cell(d.area)} | ${cell(d.owner)} | ${cell(d.summary)} | ${cell(d.foundBy)} |`)
  } else L.push('None recorded.')
  const pinned = r.suites.flatMap((s) => s.expectedFailures.map((f) => ({ s, f })))
  if (pinned.length) L.push('', 'Expected failures (counted separately, never as passes):', '', ...pinned.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? ` (${cell(f.detail)})` : ''}`))
  L.push('')

  L.push('## Pending tests', '')
  const pend = r.suites.flatMap((s) => s.pending.map((f) => ({ s, f })))
  L.push(...(pend.length ? pend.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? `: ${cell(f.detail)}` : ''}`) : ['None.']), '')

  L.push('## Cost, latency and provenance', '')
  const h = r.suites.find((s) => s.id === 'agent-harness')
  if (h) {
    const m = h.metrics
    L.push(`- Execution: ${h.execution ? `${h.execution.application}, model transport ${h.execution.modelTransport}` : 'unknown'}${h.mode !== 'integrated' ? " (these figures are not the application's)" : ''}`)
    L.push(`- Cost: ${m.costUsd === null || m.costUsd === undefined ? 'not measured' : `$${Number(m.costUsd).toFixed(6)}`} (coverage: ${val(m.costCoverage)})`)
    L.push(`- Tokens: input ${val(m.inputTokens)} (coverage ${val(m.inputTokenCoverage)}), output ${val(m.outputTokens)} (coverage ${val(m.outputTokenCoverage)})`)
    L.push(`- Latency: ${val(m.latencyKind)}; total ${m.latencyTotalMs == null ? 'unknown' : `${m.latencyTotalMs} ms`}, slowest ${m.latencyMaxMs == null ? 'unknown' : `${m.latencyMaxMs} ms`}; recorded execution ${m.recordedExecutionMs == null ? 'unknown' : `${m.recordedExecutionMs} ms`}`)
    L.push(`- Dataset: ${val(m.datasetVersion)} (${val(m.datasetStatus)})`)
    L.push(`- Tool calls: ${val(m.toolCalls)}; timed out: ${val(m.timedOut)}; errors: ${val(m.errors)}; unassessed golden items: ${val(m.unassessed)}`)
    if (m.recordings) L.push(`- Recordings: ${cell(String(m.recordings))}`)
  } else L.push('Not measured: no agent-harness results.')
  const b = r.suites.find((s) => s.id === 'browser')
  if (b) L.push(`- Browser suite duration: ${b.metrics.durationMs == null ? 'unknown' : `${Math.round(Number(b.metrics.durationMs) / 1000)} s`}`)
  L.push('')

  L.push('## Limitations', '', ...(r.limitations.length ? r.limitations.map((n) => `- ${cell(n)}`) : ['None recorded.']), '')
  return L.join('\n')
}
