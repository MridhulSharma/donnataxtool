/**
 * C-08: the report collector. Synthetic suite outputs in the real formats (vitest JSON, the C-05 harness report,
 * Playwright JSON), checked for counting, mode tagging, traceability and the blocker rules.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildReport, fromHarness, fromPlaywright, fromVitest, parseDefects, sameCommit, toMarkdown, type SuiteResult } from './collect'

const SHA = '0123456789abcdef0123456789abcdef01234567'
const OTHER = 'fedcba9876543210fedcba9876543210fedcba98'

const vitestJson = (extra: unknown[] = []) => ({
  numTotalTests: 4,
  testResults: [
    {
      name: '/repo/shared/tests/contracts.test.ts',
      status: 'passed',
      assertionResults: [
        { fullName: 'contracts a valid case parses', status: 'passed', failureMessages: [] },
        { fullName: 'contracts a todo', status: 'todo', failureMessages: [] },
      ],
    },
    {
      name: '/repo/evals/adversarial/adversarial.test.ts',
      status: 'passed',
      assertionResults: [
        { fullName: 'C-06 injection is rejected', status: 'passed', failureMessages: [] },
        { fullName: 'C-06 skipped one', status: 'skipped', failureMessages: [] },
      ],
    },
    ...extra,
  ],
})

const harnessJson = (over: Record<string, unknown> = {}) => ({
  harnessVersion: 'c05-0.2.0',
  mode: 'replay',
  agent: { name: 'replay', version: '1', declaredBackend: 'mock' },
  commit: SHA,
  workingTreeClean: true,
  golden: { file: 'evals/golden/cases.v0.json', version: '0', contractVersion: '0.2', sha256: null },
  totals: {
    cases: 3, passed: 1, failed: 1, errors: 0, timedOut: 0, notRun: 1, blockingFailures: 1, unassessed: 2, toolCalls: 7,
    costUsd: 0.0123, cost: { casesReporting: 1, cases: 3, coverage: 'partial' }, tokens: { casesReporting: 1, cases: 3, coverage: 'partial', input: 10, output: 5 },
    latencyMs: { total: 900, max: 600 },
  },
  cases: [
    { id: 'GC-01', title: 'above range', category: 'valuation', status: 'pass', checks: [] },
    { id: 'GC-02', title: 'wrong parcel', category: 'safety', status: 'fail', checks: [{ id: 'claims-supported', pass: false, detail: 'clm_x unsupported' }, { id: 'terminates', pass: true, detail: '' }] },
    { id: 'GC-03', title: 'no recording', category: 'valuation', status: 'not-run', checks: [] },
  ],
  ...over,
})

const pwJson = (metadata: Record<string, unknown> = {}) => ({
  config: { metadata },
  stats: { duration: 120_000, expected: 3, unexpected: 1, flaky: 1, skipped: 1 },
  suites: [
    {
      title: 'assist.spec.ts',
      file: 'assist.spec.ts',
      specs: [],
      suites: [
        {
          title: 'intake',
          specs: [
            { title: 'the form is labelled', file: 'assist.spec.ts', tests: [{ status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] }] },
            { title: 'skip link keeps you here', file: 'assist.spec.ts', tests: [{ status: 'expected', expectedStatus: 'failed', annotations: [{ type: 'fail', description: 'known defect D-07-2' }], results: [{ status: 'failed' }] }] },
            { title: 'broken', file: 'assist.spec.ts', tests: [{ status: 'unexpected', expectedStatus: 'passed', results: [{ status: 'failed', error: { message: '\u001b[31mexpect(locator).toBeVisible() failed\u001b[39m\nmore' } }] }] },
            { title: 'flaky one', file: 'assist.spec.ts', tests: [{ status: 'flaky', expectedStatus: 'passed', results: [{ status: 'failed' }, { status: 'passed' }] }] },
            { title: 'B-06 live', file: 'assist.spec.ts', tests: [{ status: 'skipped', expectedStatus: 'skipped', annotations: [{ type: 'fixme' }], results: [] }] },
          ],
        },
      ],
    },
    { title: 'manual.spec.ts', file: 'manual.spec.ts', specs: [{ title: 'calendar export', file: 'manual.spec.ts', tests: [{ status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] }] }] },
  ],
})

/** A clean set: every suite integrated, passing, on the candidate. */
function goodSuites(): SuiteResult[] {
  const unit = fromVitest({ testResults: [{ name: '/r/shared/a.test.ts', status: 'passed', assertionResults: [{ fullName: 'a', status: 'passed' }] }] }, SHA)
  const harness = fromHarness(harnessJson({
    agent: { name: 'a07', version: '1', declaredBackend: 'live' },
    totals: { cases: 1, passed: 1, failed: 0, errors: 0, timedOut: 0, notRun: 0, blockingFailures: 0, unassessed: 0, toolCalls: 3, costUsd: 0.01, cost: { casesReporting: 1, cases: 1, coverage: 'complete' }, latencyMs: { total: 10, max: 10 } },
    cases: [{ id: 'GC-01', title: 't', category: 'valuation', status: 'pass', checks: [] }],
  }))
  const browser = fromPlaywright({ config: { metadata: { backend: 'live' } }, suites: [{ title: 'a.spec.ts', specs: [{ title: 'ok', file: 'assist.spec.ts', tests: [{ status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed' }] }] }] }] }, SHA)
  return [unit, harness, browser]
}
const clean = { sha: SHA, branch: 'main', workingTreeClean: true }
const build = (suites = goodSuites(), extra: Partial<Parameters<typeof buildReport>[0]> = {}) =>
  buildReport({ candidate: clean, suites, defects: { defects: [] }, now: () => new Date('2026-12-04T12:00:00Z'), ...extra })

describe('C-08 reading vitest results', () => {
  it('counts passed, failed and pending (todo and skipped), groups by area, and is offline', () => {
    const s = fromVitest(vitestJson([{ name: '/repo/server/verification/x.test.ts', status: 'failed', assertionResults: [{ fullName: 'C-02 breaks', status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2\n  at line'] }] }]), SHA)
    expect(s.mode).toBe('offline')
    expect(s.totals).toEqual({ tests: 5, passed: 2, failed: 1, pending: 2, expectedFailures: 0 })
    expect(s.failures).toEqual([{ name: 'C-02 breaks', file: '/repo/server/verification/x.test.ts', detail: 'AssertionError: expected 1 to be 2' }])
    expect(s.areas.map((a) => a.area)).toEqual(['C-06 adversarial', 'Shared contracts', 'Verifiers (C-02, C-03)'])
  })

  it('a test file that failed to load counts as a failure, not as zero tests', () => {
    const s = fromVitest(vitestJson([{ name: '/repo/evals/report/broken.test.ts', status: 'failed', message: 'SyntaxError: Unexpected token\nstack', assertionResults: [] }]), SHA)
    expect(s.failures).toEqual([{ name: '(file failed to load)', file: '/repo/evals/report/broken.test.ts', detail: 'SyntaxError: Unexpected token' }])
  })
})

describe('C-08 reading the C-05 harness report', () => {
  it('a mock or replay agent is mock; not-run cases are pending; a failure carries its failing checks', () => {
    const s = fromHarness(harnessJson())
    expect(s.mode).toBe('mock')
    expect(s.sha).toBe(SHA)
    expect(s.totals).toEqual({ tests: 3, passed: 1, failed: 1, pending: 1, expectedFailures: 0 })
    expect(s.failures[0]).toEqual({ name: 'GC-02 wrong parcel', file: 'agent-harness', detail: 'fail; claims-supported: clm_x unsupported' })
    expect(s.metrics).toMatchObject({ blockingFailures: 1, costUsd: 0.0123, costCoverage: 'partial', latencyMaxMs: 600, toolCalls: 7 })
    expect(s.notes.join(' ')).toContain('2 golden item(s) unassessed')
    expect(s.notes.join(' ')).toContain('1 of 3 cases reported cost')
  })

  it('only an agent declaring the backend "live" is integrated', () => {
    for (const backend of ['mock', 'replay', 'Live', 'production', '']) expect(fromHarness(harnessJson({ agent: { name: 'x', version: '1', declaredBackend: backend } })).mode).toBe('mock')
    expect(fromHarness(harnessJson({ agent: { name: 'x', version: '1', declaredBackend: 'live' } })).mode).toBe('integrated')
  })
})

describe('C-08 reading Playwright results', () => {
  it('separates passes, expected failures (known defects), unexpected and flaky failures, and pending tests', () => {
    const s = fromPlaywright(pwJson(), SHA)
    expect(s.totals).toEqual({ tests: 6, passed: 2, failed: 2, pending: 1, expectedFailures: 1 })
    expect(s.expectedFailures).toEqual([{ name: 'intake › skip link keeps you here', file: 'assist.spec.ts', detail: 'known defect D-07-2' }])
    expect(s.failures).toEqual([
      { name: 'intake › broken', file: 'assist.spec.ts', detail: 'expect(locator).toBeVisible() failed' },
      { name: 'intake › flaky one', file: 'assist.spec.ts', detail: 'flaky: passed only on retry' },
    ])
    expect(s.pending).toEqual([{ name: 'intake › B-06 live', file: 'assist.spec.ts' }])
    expect(s.areas.map((a) => a.area)).toEqual(['Browser: assisted mode', 'Browser: manual tool'])
  })

  it('is mock unless its metadata says backend "live", and says when the backend was not recorded', () => {
    const unrecorded = fromPlaywright(pwJson(), SHA)
    expect(unrecorded.mode).toBe('mock')
    expect(unrecorded.notes).toEqual(['the browser run did not record its backend; treated as mock'])
    expect(fromPlaywright(pwJson({ backend: 'mock' }), SHA).mode).toBe('mock')
    expect(fromPlaywright(pwJson({ backend: 'live' }), SHA).mode).toBe('integrated')
  })
})

describe('C-08 blockers and the verdict', () => {
  it('every suite integrated, passing, on a clean candidate, with no critical defect: approved', () => {
    const r = build()
    expect(r.blockers).toEqual([])
    expect(r.incomplete).toEqual([])
    expect(r.verdict).toBe('approved')
  })

  const cases: [string, () => ReturnType<typeof build>, string][] = [
    ['an unknown candidate commit', () => build(goodSuites(), { candidate: { ...clean, sha: null } }), 'the candidate commit is unknown'],
    ['uncommitted changes', () => build(goodSuites(), { candidate: { ...clean, workingTreeClean: false } }), 'the candidate working tree has uncommitted changes: results are not traceable to a commit'],
    ['results for another commit', () => build(goodSuites().map((s) => (s.id === 'browser' ? { ...s, sha: OTHER } : s))), 'browser: results are for fedcba987654, not the candidate 0123456789ab'],
    ['a failing test', () => build(goodSuites().map((s) => (s.id === 'unit' ? { ...s, failures: [{ name: 'x', file: 'f' }] } : s))), 'unit: 1 failing test(s)'],
    ['a blocking harness failure', () => build(goodSuites().map((s) => (s.id === 'agent-harness' ? { ...s, metrics: { ...s.metrics, blockingFailures: 2 } } : s))), 'agent-harness: 2 blocking failure(s)'],
    ['an open critical defect', () => build(goodSuites(), { defects: { defects: [{ id: 'D-1', severity: 'critical', status: 'open', summary: 'leaks data' }] } }), 'open critical defect D-1: leaks data'],
    ['mock-only harness results', () => build(goodSuites().map((s) => (s.id === 'agent-harness' ? { ...s, mode: 'mock' as const } : s))), 'agent-harness: only mock results; demo approval needs integrated results'],
    ['mock-only browser results', () => build(goodSuites().map((s) => (s.id === 'browser' ? { ...s, mode: 'mock' as const } : s))), 'browser: only mock results; demo approval needs integrated results'],
  ]
  for (const [what, make, blocker] of cases) {
    it(`${what} blocks`, () => {
      const r = make()
      expect(r.verdict).toBe('blocked')
      expect(r.blockers).toContain(blocker)
    })
  }

  const gaps: [string, () => ReturnType<typeof build>, string][] = [
    ['a missing suite', () => build(goodSuites().filter((s) => s.id !== 'browser')), 'no results for the browser suite'],
    ['an unknown working-tree state', () => build(goodSuites(), { candidate: { ...clean, workingTreeClean: null } }), 'could not tell whether the candidate working tree was clean'],
    ['a suite that does not record its commit', () => build(goodSuites().map((s) => (s.id === 'browser' ? { ...s, sha: null } : s))), 'browser: results do not record the commit they ran on'],
    ['a suite with no tests', () => build(goodSuites().map((s) => (s.id === 'unit' ? { ...s, totals: { ...s.totals, tests: 0 } } : s))), 'unit: no tests were run'],
    ['golden cases not run', () => build(goodSuites().map((s) => (s.id === 'agent-harness' ? { ...s, pending: [{ name: 'GC-03', file: 'agent-harness' }] } : s))), 'agent-harness: 1 golden case(s) not run'],
    ['an invalid defect entry', () => build(goodSuites(), { defects: { defects: [{ id: 'D-9', severity: 'urgent', status: 'open', summary: 's' }] } }), 'defect register entry 0 is invalid'],
  ]
  for (const [what, make, gap] of gaps) {
    it(`${what} is incomplete, never approved`, () => {
      const r = make()
      expect(r.verdict).toBe('incomplete')
      expect(r.incomplete).toContain(gap)
    })
  }

  it('fixed, accepted and non-critical defects are reported but do not block', () => {
    const r = build(goodSuites(), {
      defects: { defects: [
        { id: 'D-1', severity: 'critical', status: 'fixed', summary: 'a' },
        { id: 'D-2', severity: 'critical', status: 'accepted', summary: 'b' },
        { id: 'D-3', severity: 'serious', status: 'open', summary: 'c' },
      ] },
    })
    expect(r.verdict).toBe('approved')
    expect(r.defects.map((d) => d.id)).toEqual(['D-1', 'D-2', 'D-3'])
  })

  it('a short SHA matches its full SHA, but not a different commit or a too-short prefix', () => {
    expect(sameCommit(SHA.slice(0, 7), SHA)).toBe(true)
    expect(sameCommit(SHA, SHA.slice(0, 12).toUpperCase())).toBe(true)
    expect(sameCommit(SHA.slice(0, 6), SHA)).toBe(false)
    expect(sameCommit(OTHER, SHA)).toBe(false)
    expect(build(goodSuites().map((s) => (s.id === 'agent-harness' ? { ...s, sha: SHA.slice(0, 7) } : s))).verdict).toBe('approved')
  })

  it('today\'s situation, mock results only, is blocked for the right reasons', () => {
    const r = build([fromVitest(vitestJson(), SHA), fromHarness(harnessJson()), fromPlaywright(pwJson(), SHA)])
    expect(r.verdict).toBe('blocked')
    expect(r.blockers).toEqual(expect.arrayContaining([
      'agent-harness: only mock results; demo approval needs integrated results',
      'browser: only mock results; demo approval needs integrated results',
    ]))
  })
})

describe('C-08 the report', () => {
  it('the Markdown has the verdict, the candidate, the mode of every suite, failures, defects, pending, cost and limitations', () => {
    const r = build([fromVitest(vitestJson(), SHA), fromHarness(harnessJson())], {
      defects: { defects: [{ id: 'D-07-2', severity: 'moderate', status: 'open', area: 'router', owner: 'Mridhul', summary: 'skip link | routes', foundBy: 'C-07' }] },
      limitations: ['assisted mode uses the mock backend'],
    })
    const md = toMarkdown(r)
    expect(md).toContain('# Integration report: `0123456789ab`')
    expect(md).toContain('**BLOCKED: not approved for demo.**')
    expect(md).toContain(`| Candidate | \`${SHA}\` (main) |`)
    expect(md).toMatch(/\| Unit, contract.* \| \*\*offline\*\* \| `0123456789ab` \| 4 \| 2 \| 0 \| 2 \| 0 \|/)
    expect(md).toMatch(/\| Agent harness \(C-05\).* \| \*\*mock\*\* \|/)
    expect(md).toContain('| browser | — | — | not run | | | | |')
    expect(md).toContain('- **agent-harness** GC-02 wrong parcel: fail; claims-supported: clm_x unsupported')
    expect(md).toContain('| D-07-2 | moderate | open | router | Mridhul | skip link \\| routes | C-07 |')
    expect(md).toContain('- **unit** contracts a todo')
    expect(md).toContain("(these figures are not the real agent's)")
    expect(md).toContain('- Cost: $0.0123 (coverage: partial)')
    expect(md).toContain('- assisted mode uses the mock backend')
    expect(md).toContain('- agent-harness: cost coverage partial: 1 of 3 cases reported cost')
  })

  it('markup in a defect or test name is shown as text, not rendered as HTML', () => {
    const md = toMarkdown(build(goodSuites(), { defects: { defects: [{ id: 'D-1', severity: 'serious', status: 'open', summary: '<ol role="log"> holds <li> items & more' }] } }))
    expect(md).toContain('&lt;ol role="log"&gt; holds &lt;li&gt; items &amp; more')
    expect(md).not.toContain('<ol role')
  })

  it('an approved report says so, with no blockers', () => {
    const md = toMarkdown(build())
    expect(md).toContain('**APPROVED for demo.**')
    expect(md).toContain('## Release blockers\n\nNone.')
  })

  it('the committed register is valid: every defect parses, and limitations are plain strings', () => {
    const register = JSON.parse(readFileSync(new URL('./register.json', import.meta.url), 'utf8')) as { defects: unknown; limitations: unknown[] }
    const { defects, problems } = parseDefects(register)
    expect(problems).toEqual([])
    expect(defects.map((d) => d.id)).toEqual(['D-07-1', 'D-07-2', 'D-07-3', 'D-07-4'])
    expect(register.limitations.length).toBeGreaterThan(0)
    expect(register.limitations.every((l) => typeof l === 'string')).toBe(true)
  })
})
