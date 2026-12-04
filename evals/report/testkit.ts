/**
 * C-08 test kit: suite outputs in the real formats (vitest JSON, the C-05 harness report, Playwright JSON), built small
 * and internally consistent, so each test changes exactly one thing.
 */
import type { Catalogue, Execution, RegisterLoad, SuiteId, SuiteRun } from './collect'

export const SHA = '0123456789abcdef0123456789abcdef01234567'
export const OTHER = 'fedcba9876543210fedcba9876543210fedcba98'
export const START = Date.parse('2026-12-04T12:00:00Z')
export const INVOCATION = '20261204T120000-abcd1234'

export const EXEC: Record<string, Execution> = {
  none: { application: 'none', modelTransport: 'none', how: 'vitest run' },
  replay: { application: 'replay', modelTransport: 'none', how: 'harness --recordings' },
  composed: { application: 'composed-runtime', modelTransport: 'offline-mock', how: 'harness --agent evals/harness/integrated-agent.ts' },
  mockBackend: { application: 'mocked-backend', modelTransport: 'none', how: 'playwright test (B-02 mock backend)' },
  composedBrowser: { application: 'composed-runtime', modelTransport: 'offline-mock', how: 'playwright test (composed runtime)' },
}

/** What the runner saw for a child that finished normally and wrote a fresh result. */
export function runOf(id: SuiteId, execution: Execution | null, over: Partial<SuiteRun> = {}): SuiteRun {
  return {
    id,
    invocationId: INVOCATION,
    execution,
    sha: SHA,
    startedAtMs: START,
    durationMs: 1000,
    exitCode: 0,
    signal: null,
    spawnError: null,
    timedOut: false,
    artifact: { path: `out/${INVOCATION}/${id}.json`, existedBefore: false, exists: true, modifiedAtMs: START + 900 },
    ...over,
  }
}

type Status = 'passed' | 'failed' | 'pending' | 'skipped' | 'todo'
/** A vitest JSON result with consistent aggregates: files map to assertion statuses. */
export function vitest(files: Record<string, Status[]>, over: Record<string, unknown> = {}) {
  const testResults = Object.entries(files).map(([name, statuses]) => ({
    name: `/repo/${name}`,
    status: statuses.includes('failed') ? 'failed' : 'passed',
    assertionResults: statuses.map((status, i) => ({ fullName: `${name} test ${i}`, title: `test ${i}`, status, failureMessages: status === 'failed' ? ['AssertionError: expected 1 to be 2\n  at line'] : [] })),
  }))
  const all = Object.values(files).flat()
  const n = (s: Status) => all.filter((x) => x === s).length
  return {
    numTotalTests: all.length,
    numPassedTests: n('passed'),
    numFailedTests: n('failed'),
    numPendingTests: n('pending') + n('skipped'),
    numTodoTests: n('todo'),
    success: n('failed') === 0,
    startTime: START + 10,
    testResults,
    ...over,
  }
}

/** Every unit area the report requires, each with executed tests. */
export const FULL_UNIT: Record<string, Status[]> = {
  'shared/tests/contracts.test.ts': ['passed', 'passed'],
  'server/verification/deterministic.test.ts': ['passed'],
  'server/registry/registry.test.ts': ['passed'],
  'server/integration/runtime.test.ts': ['passed'],
  'evals/golden/golden.test.ts': ['passed'],
  'evals/harness/harness.test.ts': ['passed'],
  'evals/adversarial/adversarial.test.ts': ['passed', 'passed'],
  'evals/adversarial/runtime-limits.test.ts': ['passed'],
}

export interface HarnessCase {
  id: string
  status?: 'pass' | 'fail' | 'error' | 'timeout' | 'not-run'
  branch?: string | null
  unassessed?: string[]
  checks?: { id: string; blocking: boolean; pass: boolean; detail?: string }[]
  recording?: Record<string, unknown> | null
}
/** A C-05 harness report whose totals agree with its cases. */
export function harness(cases: HarnessCase[], over: Record<string, unknown> = {}, totalsOver: Record<string, unknown> = {}) {
  const built = cases.map((c) => {
    const status = c.status ?? 'pass'
    const checks = c.checks ?? (status === 'pass' ? [{ id: 'stream-valid', blocking: true, pass: true, detail: '' }] : status === 'fail' ? [{ id: 'expected-claims', blocking: false, pass: false, detail: 'missing a claim' }] : [])
    return {
      id: c.id,
      title: `case ${c.id}`,
      category: 'above-range',
      status,
      blockingFailure: checks.some((k) => k.blocking && !k.pass),
      branch: c.branch ?? null,
      checks,
      unassessed: c.unassessed ?? [],
      metrics: { toolCalls: 2, latencyMs: 40, costUsd: 0.01, inputTokens: 100, outputTokens: 20 },
      provenance: { recording: c.recording ?? null },
      error: null,
    }
  })
  const count = (s: string) => built.filter((c) => c.status === s).length
  return {
    harnessVersion: 'c05-0.3.0',
    mode: 'injected',
    agent: { name: 'integrated-offline-runtime', version: 'c05-integrated-0.1.0', declaredBackend: 'mock' },
    commit: SHA,
    generatedAt: new Date(START + 500).toISOString(),
    datasetVersion: 'synthetic.demo.fy2027.v1',
    datasets: { status: 'single', versions: ['synthetic.demo.fy2027.v1'], casesWithEvidence: built.length, declaredByRecordings: [], conflictingCases: [] },
    golden: { file: 'evals/golden/cases.v0.json', version: '0.2.5', contractVersion: '0.2', sha256: 'c'.repeat(64) },
    totals: {
      cases: built.length,
      passed: count('pass'),
      failed: count('fail'),
      errors: count('error'),
      timedOut: count('timeout'),
      notRun: count('not-run'),
      blockingFailures: built.filter((c) => c.blockingFailure).length,
      unassessed: built.reduce((s, c) => s + c.unassessed.length, 0),
      toolCalls: built.length * 2,
      costUsd: 0.01 * built.length,
      cost: { casesReporting: built.length, cases: built.length, coverage: 'complete' },
      tokens: { casesReporting: built.length, cases: built.length, coverage: 'complete', input: 100 * built.length, output: 20 * built.length, inputCoverage: { coverage: 'complete' }, outputCoverage: { coverage: 'complete' } },
      latencyMs: { kind: 'execution', includesScoring: false, total: 40 * built.length, max: 40, recordedExecution: { casesReporting: 0, cases: built.length, coverage: 'none', total: null, max: null } },
      ...totalsOver,
    },
    cases: built,
    ...over,
  }
}

/** The pinned catalogue the harness report above ran (sha256 'c' × 64). */
export function catalogue(ids: string[], branches: Record<string, string[]> = {}): Catalogue {
  return { file: 'evals/golden/cases.v0.json', sha256: 'c'.repeat(64), version: '0.2.5', cases: ids.map((id) => ({ id, branches: branches[id] ?? [] })) }
}

type PwTest = { title: string; file?: string; status?: 'expected' | 'unexpected' | 'flaky' | 'skipped'; expectedStatus?: 'passed' | 'failed' | 'skipped'; results?: string[]; note?: string }
/** A Playwright JSON result whose stats agree with its tests. */
export function playwright(tests: PwTest[], over: Record<string, unknown> = {}) {
  const specs = tests.map((t) => {
    const status = t.status ?? 'expected'
    const expectedStatus = t.expectedStatus ?? (status === 'skipped' ? 'skipped' : 'passed')
    const results = (t.results ?? (status === 'skipped' ? [] : status === 'flaky' ? ['failed', 'passed'] : status === 'unexpected' ? ['failed'] : [expectedStatus === 'failed' ? 'failed' : 'passed'])).map((s) => ({ status: s, ...(s === 'failed' ? { error: { message: 'expect(locator).toBeVisible() failed\nmore' } } : {}) }))
    return { title: t.title, file: t.file ?? 'assist.spec.ts', tests: [{ status, expectedStatus, annotations: t.note ? [{ type: 'fail', description: t.note }] : [], results }] }
  })
  const n = (s: string) => specs.filter((x) => x.tests[0].status === s).length
  return {
    config: { metadata: {} },
    errors: [],
    stats: { startTime: new Date(START + 20).toISOString(), duration: 90_000, expected: n('expected'), unexpected: n('unexpected'), flaky: n('flaky'), skipped: n('skipped') },
    suites: [{ title: 'browser', specs }],
    ...over,
  }
}

export const FULL_BROWSER: PwTest[] = [
  { title: 'assisted: the form is labelled', file: 'assist.spec.ts' },
  { title: 'manual: calendar export', file: 'manual.spec.ts' },
]

export const REGISTER: RegisterLoad = {
  ok: true,
  defects: [{ id: 'D-07-2', severity: 'moderate', status: 'open', area: 'router', owner: 'Mridhul', summary: 'skip link routes', foundBy: 'C-07' }],
  limitations: ['assisted mode is tested against the mock backend'],
  problems: [],
}
