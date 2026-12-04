/**
 * C-08: the integration report. Pure functions: suite results in, one report out.
 *
 * Inputs, each optional, each produced on the candidate commit by run.ts:
 *   - vitest JSON (unit, contract, verifier, golden, C-05 self-tests, C-06 adversarial)
 *   - the C-05 agent-harness report.json
 *   - the C-07 Playwright JSON
 * plus the known-defect register (defects.json).
 *
 * Every suite is tagged with how its results were obtained:
 *   offline     no agent and no backend: unit, contract and verifier tests, and evaluation logic on fixtures
 *   mock        an agent or backend was involved, but it was a mock or a recording of one
 *   integrated  the real agent (A-06/A-07) or the real backend (B-06) was involved
 * Only a source that says so is integrated: the harness when its agent declares the backend "live", and Playwright when
 * its metadata says `backend: live`. Anything that does not say is mock, never integrated.
 *
 * The verdict for demo approval is "approved" only with no blockers and nothing incomplete. A suite that could not be
 * traced to the candidate commit, a failure, an open critical defect, or the absence of integrated results each block.
 */

export type Mode = 'offline' | 'mock' | 'integrated'
export type SuiteId = 'unit' | 'agent-harness' | 'browser'

export interface Candidate {
  sha: string | null
  branch: string | null
  workingTreeClean: boolean | null
}

export interface TestItem {
  name: string
  file: string
  detail?: string
}

export interface SuiteResult {
  id: SuiteId
  title: string
  mode: Mode
  /** The commit the results are for, as the producing run recorded it; null when it did not record one. */
  sha: string | null
  totals: { tests: number; passed: number; failed: number; pending: number; expectedFailures: number }
  /** Unexpected failures: these block. */
  failures: TestItem[]
  /** todo, fixme and skipped: shown, never counted as passing. */
  pending: TestItem[]
  /** Tests that pin a known defect and fail as expected. */
  expectedFailures: TestItem[]
  /** Suite-specific figures (the harness's cost, latency and coverage). */
  metrics: Record<string, string | number | null>
  /** Anything the producing run left unassessed or could not measure. */
  notes: string[]
  /** Group counts by area, for the inventory table. */
  areas: { area: string; tests: number; passed: number; failed: number; pending: number }[]
}

export type Severity = 'critical' | 'serious' | 'moderate' | 'minor'
export interface Defect {
  id: string
  severity: Severity
  status: 'open' | 'fixed' | 'accepted'
  area: string
  owner: string
  summary: string
  foundBy: string
}

export interface IntegrationReport {
  reportVersion: string
  generatedAt: string
  candidate: Candidate
  suites: SuiteResult[]
  missingSuites: SuiteId[]
  defects: Defect[]
  limitations: string[]
  blockers: string[]
  incomplete: string[]
  verdict: 'approved' | 'blocked' | 'incomplete'
}

export const REPORT_VERSION = 'c08-0.1.0'
export const REQUIRED_SUITES: readonly SuiteId[] = ['unit', 'agent-harness', 'browser']

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Area of a test file, by the folder it lives in. */
export function areaOf(file: string): string {
  const f = file.replace(/\\/g, '/')
  const rules: [RegExp, string][] = [
    [/\/evals\/adversarial\//, 'C-06 adversarial'],
    [/\/evals\/harness\//, 'C-05 harness self-tests'],
    [/\/evals\/golden\//, 'Golden cases'],
    [/\/evals\/report\//, 'C-08 report'],
    [/\/server\/verification\//, 'Verifiers (C-02, C-03)'],
    [/\/server\/registry\//, 'Tool registry (A-05)'],
    [/\/server\//, 'Server'],
    [/\/shared\//, 'Shared contracts'],
    [/\/scripts\//, 'Data scripts'],
    [/\/src\/agent-ui\//, 'Assisted-mode UI'],
    [/\/src\//, 'Manual tool'],
    [/\/e2e\/assist/, 'Browser: assisted mode'],
    [/\/e2e\/manual/, 'Browser: manual tool'],
  ]
  return rules.find(([re]) => re.test('/' + f))?.[1] ?? 'Other'
}

function tally(items: { area: string; status: 'passed' | 'failed' | 'pending' | 'expected-failure' }[]) {
  const by = new Map<string, { area: string; tests: number; passed: number; failed: number; pending: number }>()
  for (const i of items) {
    const a = by.get(i.area) ?? { area: i.area, tests: 0, passed: 0, failed: 0, pending: 0 }
    a.tests++
    if (i.status === 'passed' || i.status === 'expected-failure') a.passed++
    else if (i.status === 'failed') a.failed++
    else a.pending++
    by.set(i.area, a)
  }
  return [...by.values()].sort((x, y) => x.area.localeCompare(y.area))
}

/** Terminal colour codes, as Playwright puts them in error messages. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const firstLine = (s: string) => s.split('\n').find((l) => l.trim() !== '')?.trim().slice(0, 300) ?? ''

/** vitest `--reporter=json`. Offline: these tests run no agent and no backend. */
export function fromVitest(json: unknown, sha: string | null): SuiteResult {
  const root = isObj(json) ? json : {}
  const items: { area: string; status: 'passed' | 'failed' | 'pending'; item: TestItem }[] = []
  for (const file of arr(root.testResults)) {
    if (!isObj(file)) continue
    const path = str(file.name)
    const assertions = arr(file.assertionResults)
    // A file that failed to load has no assertions: that is a failure of the whole file, not zero tests.
    if (assertions.length === 0 && str(file.status) === 'failed') {
      items.push({ area: areaOf(path), status: 'failed', item: { name: '(file failed to load)', file: path, detail: firstLine(str(file.message)) } })
    }
    for (const a of assertions) {
      if (!isObj(a)) continue
      const s = str(a.status)
      const status = s === 'passed' ? 'passed' : s === 'failed' ? 'failed' : 'pending'
      items.push({ area: areaOf(path), status, item: { name: str(a.fullName) || str(a.title), file: path, ...(status === 'failed' ? { detail: firstLine(arr(a.failureMessages).map(str).join('\n')) } : {}) } })
    }
  }
  const failures = items.filter((i) => i.status === 'failed').map((i) => i.item)
  const pending = items.filter((i) => i.status === 'pending').map((i) => i.item)
  return {
    id: 'unit',
    title: 'Unit, contract, verifier and evaluation tests (vitest)',
    mode: 'offline',
    sha,
    totals: { tests: items.length, passed: items.length - failures.length - pending.length, failed: failures.length, pending: pending.length, expectedFailures: 0 },
    failures,
    pending,
    expectedFailures: [],
    metrics: {},
    notes: items.length === 0 ? ['vitest reported no tests'] : [],
    areas: tally(items),
  }
}

/** The C-05 harness report.json. Integrated only when its agent declares the backend "live". */
export function fromHarness(json: unknown): SuiteResult {
  const r = isObj(json) ? json : {}
  const t = isObj(r.totals) ? r.totals : {}
  const agent = isObj(r.agent) ? r.agent : {}
  const backend = str(agent.declaredBackend)
  const mode: Mode = backend === 'live' ? 'integrated' : 'mock'
  const cases = arr(r.cases).filter(isObj)
  const failures: TestItem[] = []
  const pending: TestItem[] = []
  const items: { area: string; status: 'passed' | 'failed' | 'pending' }[] = []
  for (const c of cases) {
    const name = `${str(c.id)} ${str(c.title)}`.trim()
    const status = str(c.status)
    const area = `Golden: ${str(c.category) || 'uncategorised'}`
    if (status === 'pass') items.push({ area, status: 'passed' })
    else if (status === 'not-run') {
      pending.push({ name, file: 'agent-harness', detail: 'not run (no recording or agent)' })
      items.push({ area, status: 'pending' })
    } else {
      const failed = arr(c.checks).filter(isObj).filter((k) => k.pass === false).map((k) => `${str(k.id)}: ${str(k.detail)}`)
      failures.push({ name, file: 'agent-harness', detail: [status, ...failed].join('; ').slice(0, 300) })
      items.push({ area, status: 'failed' })
    }
  }
  const cost = isObj(t.cost) ? t.cost : {}
  const latency = isObj(t.latencyMs) ? t.latencyMs : {}
  const notes: string[] = []
  if (num(t.unassessed) > 0) notes.push(`${num(t.unassessed)} golden item(s) unassessed by the harness (semantic checks), so a pass says nothing about them`)
  if (str(cost.coverage) !== 'complete') notes.push(`cost coverage ${str(cost.coverage) || 'unknown'}: ${num(cost.casesReporting)} of ${num(cost.cases)} cases reported cost`)
  if (r.workingTreeClean === false) notes.push('the harness ran on a working tree with uncommitted changes')
  return {
    id: 'agent-harness',
    title: `Agent harness (C-05), ${str(r.mode) || 'unknown mode'}, agent "${str(agent.name)}" declaring backend "${backend || 'not stated'}"`,
    mode,
    sha: typeof r.commit === 'string' ? r.commit : null,
    totals: { tests: cases.length, passed: items.filter((i) => i.status === 'passed').length, failed: failures.length, pending: pending.length, expectedFailures: 0 },
    failures,
    pending,
    expectedFailures: [],
    metrics: {
      blockingFailures: num(t.blockingFailures),
      timedOut: num(t.timedOut),
      errors: num(t.errors),
      toolCalls: num(t.toolCalls),
      costUsd: typeof t.costUsd === 'number' ? t.costUsd : null,
      costCoverage: str(cost.coverage) || null,
      latencyTotalMs: num(latency.total),
      latencyMaxMs: num(latency.max),
      harnessVersion: str(r.harnessVersion) || null,
      golden: isObj(r.golden) ? `${str(r.golden.file)} v${str(r.golden.version)}` : null,
    },
    notes,
    areas: tally(items),
  }
}

/** Playwright `--reporter=json`. Integrated only when the run's metadata says `backend: live`. */
export function fromPlaywright(json: unknown, sha: string | null): SuiteResult {
  const r = isObj(json) ? json : {}
  const config = isObj(r.config) ? r.config : {}
  const metadata = isObj(config.metadata) ? config.metadata : {}
  const declared = str(metadata.backend)
  const mode: Mode = declared === 'live' ? 'integrated' : 'mock'
  const failures: TestItem[] = []
  const pending: TestItem[] = []
  const expectedFailures: TestItem[] = []
  const items: { area: string; status: 'passed' | 'failed' | 'pending' | 'expected-failure' }[] = []
  const walk = (suite: Json, path: string[]) => {
    for (const spec of arr(suite.specs).filter(isObj)) {
      const file = str(spec.file)
      for (const t of arr(spec.tests).filter(isObj)) {
        const name = [...path, str(spec.title)].filter(Boolean).join(' › ')
        const status = str(t.status) // expected | unexpected | flaky | skipped
        const area = areaOf('/e2e/' + file)
        const results = arr(t.results).filter(isObj)
        const last = results[results.length - 1]
        const error = last && isObj(last.error) ? firstLine(str(last.error.message).replace(ANSI, '')) : ''
        if (status === 'skipped') {
          pending.push({ name, file })
          items.push({ area, status: 'pending' })
        } else if (status === 'expected' && str(t.expectedStatus) === 'failed') {
          const note = arr(t.annotations).filter(isObj).map((a) => str(a.description)).find(Boolean)
          expectedFailures.push({ name, file, ...(note ? { detail: note } : {}) })
          items.push({ area, status: 'expected-failure' })
        } else if (status === 'expected') items.push({ area, status: 'passed' })
        else {
          failures.push({ name, file, detail: status === 'flaky' ? 'flaky: passed only on retry' : error })
          items.push({ area, status: 'failed' })
        }
      }
    }
    for (const child of arr(suite.suites).filter(isObj)) {
      const title = str(child.title)
      walk(child, title && !title.endsWith('.ts') ? [...path, title] : path)
    }
  }
  for (const s of arr(r.suites).filter(isObj)) walk(s, [])
  const stats = isObj(r.stats) ? r.stats : {}
  return {
    id: 'browser',
    title: `Browser regression (C-07), backend ${declared ? `"${declared}"` : 'not recorded (assumed mock)'}`,
    mode,
    sha,
    totals: { tests: items.length, passed: items.filter((i) => i.status === 'passed').length, failed: failures.length, pending: pending.length, expectedFailures: expectedFailures.length },
    failures,
    pending,
    expectedFailures,
    metrics: { durationMs: Math.round(num(stats.duration)), flaky: num(stats.flaky) },
    notes: declared ? [] : ['the browser run did not record its backend; treated as mock'],
    areas: tally(items),
  }
}

/** The known-defect register. Invalid entries are dropped and reported, never silently trusted. */
export function parseDefects(json: unknown): { defects: Defect[]; problems: string[] } {
  const defects: Defect[] = []
  const problems: string[] = []
  const SEV = ['critical', 'serious', 'moderate', 'minor']
  const STATUS = ['open', 'fixed', 'accepted']
  arr(isObj(json) ? json.defects : json).forEach((d, i) => {
    if (isObj(d) && str(d.id) && SEV.includes(str(d.severity)) && STATUS.includes(str(d.status)) && str(d.summary)) {
      defects.push({ id: str(d.id), severity: str(d.severity) as Severity, status: str(d.status) as Defect['status'], area: str(d.area), owner: str(d.owner), summary: str(d.summary), foundBy: str(d.foundBy) })
    } else problems.push(`defect register entry ${i} is invalid`)
  })
  return { defects, problems }
}

export interface BuildInput {
  candidate: Candidate
  suites: SuiteResult[]
  defects?: unknown
  limitations?: string[]
  now?: () => Date
}

/** One report from the suites, with blockers and the verdict. */
export function buildReport({ candidate, suites, defects, limitations = [], now = () => new Date() }: BuildInput): IntegrationReport {
  const blockers: string[] = []
  const incomplete: string[] = []
  const { defects: register, problems } = parseDefects(defects ?? [])

  if (!candidate.sha) blockers.push('the candidate commit is unknown')
  if (candidate.workingTreeClean === false) blockers.push('the candidate working tree has uncommitted changes: results are not traceable to a commit')
  if (candidate.workingTreeClean === null) incomplete.push('could not tell whether the candidate working tree was clean')

  const missingSuites = REQUIRED_SUITES.filter((id) => !suites.some((s) => s.id === id))
  for (const id of missingSuites) incomplete.push(`no results for the ${id} suite`)

  for (const s of suites) {
    if (!s.sha) incomplete.push(`${s.id}: results do not record the commit they ran on`)
    else if (candidate.sha && !sameCommit(s.sha, candidate.sha)) blockers.push(`${s.id}: results are for ${s.sha.slice(0, 12)}, not the candidate ${candidate.sha.slice(0, 12)}`)
    if (s.failures.length > 0) blockers.push(`${s.id}: ${s.failures.length} failing test(s)`)
    if (s.totals.tests === 0) incomplete.push(`${s.id}: no tests were run`)
    if (s.id === 'agent-harness') {
      if (num(s.metrics.blockingFailures) > 0) blockers.push(`agent-harness: ${s.metrics.blockingFailures} blocking failure(s)`)
      if (s.pending.length > 0) incomplete.push(`agent-harness: ${s.pending.length} golden case(s) not run`)
    }
  }

  for (const d of register.filter((x) => x.status === 'open' && x.severity === 'critical')) blockers.push(`open critical defect ${d.id}: ${d.summary}`)
  incomplete.push(...problems)

  const integrated = (id: SuiteId) => suites.some((s) => s.id === id && s.mode === 'integrated')
  for (const id of ['agent-harness', 'browser'] as const) {
    if (suites.some((s) => s.id === id) && !integrated(id)) blockers.push(`${id}: only ${suites.find((s) => s.id === id)!.mode} results; demo approval needs integrated results`)
  }

  const verdict = blockers.length > 0 ? 'blocked' : incomplete.length > 0 ? 'incomplete' : 'approved'
  return {
    reportVersion: REPORT_VERSION,
    generatedAt: now().toISOString(),
    candidate,
    suites,
    missingSuites,
    defects: register,
    limitations,
    blockers,
    incomplete,
    verdict,
  }
}

/** A short SHA and a full SHA name the same commit when one is a prefix of the other (at least 7 characters). */
export function sameCommit(a: string, b: string): boolean {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  return Math.min(x.length, y.length) >= 7 && (x.startsWith(y) || y.startsWith(x))
}

/** Safe inside a Markdown table cell: no column breaks, no line breaks, no raw HTML. */
const cell = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|').replace(/\n/g, ' ')

/** The human-readable report. */
export function toMarkdown(r: IntegrationReport): string {
  const L: string[] = []
  const sha = r.candidate.sha ?? 'unknown'
  const verdictLine = { approved: 'APPROVED for demo', blocked: 'BLOCKED: not approved for demo', incomplete: 'INCOMPLETE: not approved for demo' }[r.verdict]
  L.push(`# Integration report: \`${sha.slice(0, 12)}\``, '')
  L.push(`**${verdictLine}.**`, '')
  L.push('| | |', '| --- | --- |')
  L.push(`| Candidate | \`${sha}\`${r.candidate.branch ? ` (${r.candidate.branch})` : ''} |`)
  L.push(`| Working tree | ${r.candidate.workingTreeClean === true ? 'clean' : r.candidate.workingTreeClean === false ? '**uncommitted changes**' : 'unknown'} |`)
  L.push(`| Generated | ${r.generatedAt} |`)
  L.push(`| Report version | ${r.reportVersion} |`, '')

  L.push('## Release blockers', '')
  L.push(...(r.blockers.length ? r.blockers.map((b) => `- ${b}`) : ['None.']), '')
  if (r.incomplete.length) L.push('## Incomplete evidence', '', ...r.incomplete.map((b) => `- ${b}`), '')

  L.push('## Test inventory', '')
  L.push('Mode: **offline** = no agent or backend; **mock** = a mock or recorded agent/backend; **integrated** = the real A-06/A-07 agent or B-06 backend.', '')
  L.push('| Suite | Mode | Commit | Tests | Passed | Failed | Pending | Expected failures |', '| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const s of r.suites) {
    L.push(`| ${cell(s.title)} | **${s.mode}** | ${s.sha ? `\`${s.sha.slice(0, 12)}\`` : 'not recorded'} | ${s.totals.tests} | ${s.totals.passed} | ${s.totals.failed} | ${s.totals.pending} | ${s.totals.expectedFailures} |`)
  }
  for (const id of r.missingSuites) L.push(`| ${id} | — | — | not run | | | | |`)
  L.push('')
  for (const s of r.suites) {
    L.push(`<details><summary>${cell(s.title)}: by area</summary>`, '', '| Area | Tests | Passed | Failed | Pending |', '| --- | --- | --- | --- | --- |')
    for (const a of s.areas) L.push(`| ${cell(a.area)} | ${a.tests} | ${a.passed} | ${a.failed} | ${a.pending} |`)
    L.push('', '</details>', '')
  }

  L.push('## Failures', '')
  const failing = r.suites.flatMap((s) => s.failures.map((f) => ({ s, f })))
  L.push(...(failing.length ? failing.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? `: ${cell(f.detail)}` : ''}`) : ['None.']), '')

  L.push('## Known defects', '')
  if (r.defects.length) {
    L.push('| Id | Severity | Status | Area | Owner | Defect | Pinned by |', '| --- | --- | --- | --- | --- | --- | --- |')
    for (const d of r.defects) L.push(`| ${d.id} | ${d.severity} | ${d.status} | ${cell(d.area)} | ${cell(d.owner)} | ${cell(d.summary)} | ${cell(d.foundBy)} |`)
  } else L.push('None recorded.')
  const pinned = r.suites.flatMap((s) => s.expectedFailures.map((f) => ({ s, f })))
  if (pinned.length) L.push('', 'Tests that fail as expected while a defect is open:', '', ...pinned.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? ` (${cell(f.detail)})` : ''}`))
  L.push('')

  L.push('## Pending tests', '')
  const pend = r.suites.flatMap((s) => s.pending.map((f) => ({ s, f })))
  L.push(...(pend.length ? pend.map(({ s, f }) => `- **${s.id}** ${cell(f.name)}${f.detail ? `: ${cell(f.detail)}` : ''}`) : ['None.']), '')

  L.push('## Cost and latency', '')
  const h = r.suites.find((s) => s.id === 'agent-harness')
  if (h) {
    const m = h.metrics
    L.push(`- Mode: **${h.mode}**${h.mode !== 'integrated' ? ' (these figures are not the real agent\'s)' : ''}`)
    L.push(`- Cost: ${m.costUsd === null ? 'not measured' : `$${Number(m.costUsd).toFixed(4)}`} (coverage: ${m.costCoverage ?? 'unknown'})`)
    L.push(`- Latency: total ${m.latencyTotalMs} ms, slowest case ${m.latencyMaxMs} ms`)
    L.push(`- Tool calls: ${m.toolCalls}; timed out: ${m.timedOut}; errors: ${m.errors}`)
  } else L.push('Not measured: no agent-harness results.')
  const b = r.suites.find((s) => s.id === 'browser')
  if (b) L.push(`- Browser suite duration: ${Math.round(num(b.metrics.durationMs) / 1000)} s`)
  L.push('')

  L.push('## Limitations', '')
  const notes = [...r.limitations, ...r.suites.flatMap((s) => s.notes.map((n) => `${s.id}: ${n}`))]
  L.push(...(notes.length ? notes.map((n) => `- ${n}`) : ['None recorded.']), '')
  return L.join('\n')
}
