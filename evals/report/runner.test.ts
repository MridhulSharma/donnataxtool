/**
 * C-08: the runner, with a fake world (git, files, clock, child processes) so each failure mode the review lists can
 * be produced exactly: a failed child that leaves a valid-looking report, a killed child, a spawn error, a timeout, a
 * stale report for the same commit from another invocation, HEAD moving and the tree changing during collection.
 */
import { describe, expect, it } from 'vitest'
import type { SuiteId } from './collect'
import { childEnv, cleanFrom, GOLDEN_FILE, readCatalogue, REGISTER_FILE, runEvaluation, type RunnerDeps, type SpawnResult } from './runner'
import { FULL_BROWSER, FULL_UNIT, harness, playwright, SHA, vitest } from './testkit'

const REGISTER_TEXT = JSON.stringify({
  defects: [{ id: 'D-07-2', severity: 'moderate', status: 'open', area: 'router', owner: 'Mridhul', summary: 'skip link routes', foundBy: 'C-07' }],
  limitations: ['assisted mode is tested against the mock backend'],
})
const CATALOGUE_TEXT = JSON.stringify({ version: '0.2.5', cases: [{ id: 'GC-01' }, { id: 'GC-02' }] })

type Child = (artifact: string, world: World) => SpawnResult
interface World {
  files: Map<string, { text: string; mtime: number }>
  clock: number
  heads: string[]
  porcelains: string[]
  logs: string[]
  children: Partial<Record<SuiteId, Child>>
  spawned: { command: string; args: string[]; env: Record<string, string>; timeoutMs: number }[]
}

const ok = (text: unknown): Child => (artifact, w) => {
  w.clock += 1000
  w.files.set(artifact, { text: JSON.stringify(text), mtime: w.clock })
  return { status: exitFor(text), signal: null, error: null, timedOut: false, output: '' }
}
function exitFor(text: unknown): number {
  const t = text as { numFailedTests?: number; totals?: { blockingFailures: number; passed: number; cases: number }; stats?: { unexpected: number } }
  if (t.totals) return t.totals.blockingFailures > 0 ? 1 : t.totals.passed === t.totals.cases ? 0 : 2
  if (t.stats) return t.stats.unexpected > 0 ? 1 : 0
  return t.numFailedTests ? 1 : 0
}

function world(over: Partial<World> = {}): World {
  const w: World = {
    files: new Map([
      [GOLDEN_FILE, { text: CATALOGUE_TEXT, mtime: 0 }],
      [REGISTER_FILE, { text: REGISTER_TEXT, mtime: 0 }],
      ['evals/harness/run.ts', { text: '', mtime: 0 }],
      ['evals/harness/integrated-agent.ts', { text: '', mtime: 0 }],
      ['playwright.config.ts', { text: '', mtime: 0 }],
    ]),
    clock: Date.parse('2026-12-04T12:00:00Z'),
    heads: [SHA, SHA],
    porcelains: ['', ''],
    logs: [],
    children: {},
    spawned: [],
    ...over,
  }
  return w
}

function deps(w: World): RunnerDeps {
  let headReads = 0
  let statusReads = 0
  return {
    spawn(command, args, options) {
      w.spawned.push({ command, args, ...options })
      const id: SuiteId = args[0] === 'vitest' ? 'unit' : args[0] === 'vite-node' ? 'agent-harness' : 'browser'
      const artifact = id === 'unit' ? args.find((a) => a.startsWith('--outputFile='))!.slice('--outputFile='.length) : id === 'browser' ? options.env.PLAYWRIGHT_JSON_OUTPUT_NAME : `${args[args.indexOf('--out') + 1]}/report.json`
      return (w.children[id] ?? defaults[id])(artifact, w)
    },
    git(args) {
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return w.heads[Math.min(headReads++, w.heads.length - 1)]
      if (args[0] === 'rev-parse') return 'candidate'
      return w.porcelains[Math.min(statusReads++, w.porcelains.length - 1)]
    },
    exists: (p) => w.files.has(p),
    mtimeMs: (p) => w.files.get(p)?.mtime ?? null,
    readText: (p) => w.files.get(p)?.text ?? null,
    writeText: (p, t) => void w.files.set(p, { text: t, mtime: w.clock }),
    mkdirp: () => {},
    nowMs: () => w.clock,
    newInvocationId: () => 'inv-test-0001',
    sha256: (t) => (t === CATALOGUE_TEXT ? 'c'.repeat(64) : 'e'.repeat(64)),
    log: (l) => void w.logs.push(l),
    cwd: () => '/repo',
  }
}

const defaults: Record<SuiteId, Child> = {
  unit: ok(vitest(FULL_UNIT, { startTime: Date.parse('2026-12-04T12:00:00Z') + 10 })),
  'agent-harness': (artifact, w) => ok(harness([{ id: 'GC-01' }, { id: 'GC-02' }], { generatedAt: new Date(w.clock + 10).toISOString() }))(artifact, w),
  browser: (artifact, w) => ok(playwright(FULL_BROWSER, { stats: { ...playwright(FULL_BROWSER).stats, startTime: new Date(w.clock + 10).toISOString() } }))(artifact, w),
}

const run = (w: World, options: Parameters<typeof runEvaluation>[0] = {}) => runEvaluation({ out: 'evals/reports/integration-0123456', ...options }, deps(w))
const blockers = (o: ReturnType<typeof run>) => o.report.blockers.join('\n')

describe('C08-1 the runner: baseline', () => {
  it('runs vitest, the harness on the composed runtime and the browser suite, with fresh invocation-scoped results', () => {
    const w = world()
    const o = run(w)
    expect(w.spawned.map((s) => s.args[0])).toEqual(['vitest', 'vite-node', 'playwright'])
    expect(w.spawned[1].args).toEqual(expect.arrayContaining(['--agent', 'evals/harness/integrated-agent.ts', '--commit', SHA]))
    expect(w.spawned.every((s) => s.env.DONNA_EVAL_INVOCATION === 'inv-test-0001' && s.timeoutMs > 0)).toBe(true)
    expect(o.report.suites.every((s) => s.trusted)).toBe(true)
    expect(o.report.suites.find((s) => s.id === 'agent-harness')).toMatchObject({ mode: 'integrated', execution: { application: 'composed-runtime', modelTransport: 'offline-mock' } })
    // The browser suite is the mock-backed one: the only thing standing between this run and approval.
    expect(o.report.blockers).toEqual(['browser: mocked-backend with none model transport; demo approval needs the composed runtime'])
    expect(o.exitCode).toBe(1)
    expect(w.files.has('evals/reports/integration-0123456/report.json')).toBe(true)
    expect(w.files.has('evals/reports/integration-0123456/report.md')).toBe(true)
  })

  it('reports repository-relative paths only: no local folder reaches the report', () => {
    const w = world()
    w.children.unit = (artifact, ww) => ok(vitest({ ...FULL_UNIT, 'src/lib/x.test.ts': ['pending'] }, { startTime: ww.clock + 10 }))(artifact, ww)
    const o = run(w)
    expect(o.report.suites[0].pending).toEqual([{ name: 'src/lib/x.test.ts test 0', file: 'src/lib/x.test.ts', detail: 'pending' }])
    expect(JSON.stringify(o.report)).not.toContain('/repo/')
  })

  it('without the integrated adapter on the commit the harness is not run, and the report says the suite is missing', () => {
    const w = world()
    w.files.delete('evals/harness/integrated-agent.ts')
    expect(blockers(run(w))).toContain('no results for the required agent-harness suite')
  })
})

describe('C08-1 the runner fails closed on what happened to the child', () => {
  it('a failed child that leaves a valid-looking report from earlier is not trusted', () => {
    const w = world()
    const stale = `evals/reports/integration-0123456/inv-test-0001/agent-harness/report.json`
    w.files.set(stale, { text: JSON.stringify(harness([{ id: 'GC-01' }, { id: 'GC-02' }])), mtime: w.clock - 60_000 })
    w.children['agent-harness'] = () => ({ status: 1, signal: null, error: null, timedOut: false, output: 'boom' })
    const o = run(w)
    expect(o.report.suites.find((s) => s.id === 'agent-harness')!.trusted).toBe(false)
    expect(blockers(o)).toContain('agent-harness: its result file existed before this invocation started (stale)')
    expect(blockers(o)).toContain('agent-harness: its result file predates this invocation (stale)')
    expect(blockers(o)).toContain('agent-harness: exit code 1 does not fit the report (expected 0)')
  })

  it('a killed child is not trusted', () => {
    const w = world()
    w.children.unit = (artifact, ww) => ({ ...ok(vitest(FULL_UNIT, { startTime: ww.clock + 10 }))(artifact, ww), status: null, signal: 'SIGKILL' })
    expect(blockers(run(w))).toContain('unit: was killed by SIGKILL')
  })

  it('a child that cannot be started is not trusted', () => {
    const w = world()
    w.children.browser = () => ({ status: null, signal: null, error: 'spawn npx ENOENT', timedOut: false, output: '' })
    const b = blockers(run(w))
    expect(b).toContain('browser: could not be started: spawn npx ENOENT')
    expect(b).toContain('browser: wrote no result file')
  })

  it('a child past its deadline is terminated and not trusted', () => {
    const w = world()
    w.children['agent-harness'] = () => ({ status: null, signal: 'SIGKILL', error: null, timedOut: true, output: '' })
    const o = run(w, { timeoutsMs: { 'agent-harness': 1234 } })
    expect(w.spawned[1].timeoutMs).toBe(1234)
    expect(blockers(o)).toContain('agent-harness: did not finish before its deadline and was terminated')
  })

  it('a stale report for the same commit from another invocation is not used', () => {
    const w = world()
    // A child that exits 0 without writing, leaving an earlier run's report (same SHA) in place.
    const path = 'evals/reports/integration-0123456/inv-test-0001/agent-harness/report.json'
    w.files.set(path, { text: JSON.stringify(harness([{ id: 'GC-01' }, { id: 'GC-02' }], { generatedAt: '2026-12-03T09:00:00Z' })), mtime: Date.parse('2026-12-03T09:00:00Z') })
    w.children['agent-harness'] = () => ({ status: 0, signal: null, error: null, timedOut: false, output: '' })
    const b = blockers(run(w))
    expect(b).toContain('agent-harness: its result file existed before this invocation started (stale)')
    expect(b).toContain('agent-harness: the harness report was generated before this invocation (stale)')
  })

  it('a result that is not JSON is malformed', () => {
    const w = world()
    w.children.unit = (artifact, ww) => {
      ww.files.set(artifact, { text: '{ not json', mtime: ww.clock + 1 })
      return { status: 0, signal: null, error: null, timedOut: false, output: '' }
    }
    expect(blockers(run(w))).toContain('unit: the vitest result is malformed (no testResults list)')
  })
})

describe('C08-1 the children\'s environment', () => {
  it('drops the runner\'s NODE_ENV so vitest sets its own, and adds the runner\'s variables', () => {
    expect(childEnv({ NODE_ENV: 'development', PATH: '/bin', EMPTY: undefined }, { DONNA_EVAL_INVOCATION: 'inv' })).toEqual({ PATH: '/bin', DONNA_EVAL_INVOCATION: 'inv' })
  })
})

describe('C08-1 the runner fails closed on the candidate', () => {
  it('HEAD changing during collection blocks', () => {
    const w = world({ heads: [SHA, 'fedcba9876543210fedcba9876543210fedcba98'] })
    expect(blockers(run(w))).toContain('HEAD changed during the evaluation (0123456789ab → fedcba987654)')
  })

  it('the working tree becoming dirty during collection blocks', () => {
    const w = world({ porcelains: ['', ' M src/App.tsx'] })
    expect(blockers(run(w))).toContain('the working tree changed during the evaluation')
  })

  it('a dirty tree at the start blocks, but earlier report folders do not count as changes', () => {
    expect(blockers(run(world({ porcelains: ['?? notes.txt', '?? notes.txt'] })))).toContain('the working tree had uncommitted changes when the evaluation started')
    expect(cleanFrom('?? evals/reports/integration-0123456/\n')).toBe(true)
    expect(cleanFrom('?? evals/reports/other/\n')).toBe(false)
    expect(cleanFrom(null)).toBeNull()
  })

  it('a missing register or catalogue is never treated as empty', () => {
    const w = world()
    w.files.delete(REGISTER_FILE)
    w.files.delete(GOLDEN_FILE)
    const b = blockers(run(w))
    expect(b).toContain('the defect register is missing or unreadable')
    expect(b).toContain('coverage not met: golden: the pinned catalogue (the catalogue could not be read)')
    expect(readCatalogue('not json', () => 'x')).toBeNull()
    expect(readCatalogue(JSON.stringify({ version: '1', cases: [{ title: 'no id' }] }), () => 'x')).toBeNull()
  })
})
