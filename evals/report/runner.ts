/**
 * C-08: runs the suites on the checked-out commit and builds the report. Every dependency on the outside world (child
 * processes, git, files, the clock) is injected, so each failure mode is tested (runner.test.ts) and run.ts is a thin
 * command line around it.
 *
 * Fail closed:
 *   - HEAD and working-tree cleanliness are read before anything runs and again after everything has run;
 *   - each suite writes into a fresh folder named for this invocation; a result file that already existed, was not
 *     written, or is older than the child process is not used;
 *   - each child has a deadline; a child that is killed, times out, cannot start or ends with an exit code that does not
 *     fit its result makes that suite untrusted;
 *   - execution provenance (what ran: replay, mocked backend or the composed runtime) is set here, from the command the
 *     runner chose, never read from a suite's output.
 */
import {
  buildReport,
  fromHarness,
  fromPlaywright,
  fromVitest,
  loadRegister,
  toMarkdown,
  type Catalogue,
  type Execution,
  type IntegrationReport,
  type SuiteId,
  type SuiteResult,
  type SuiteRun,
} from './collect'

export interface SpawnResult {
  status: number | null
  signal: string | null
  /** The child could not be started (e.g. ENOENT). */
  error: string | null
  timedOut: boolean
  output: string
}

export interface RunnerDeps {
  spawn(command: string, args: string[], options: { env: Record<string, string>; timeoutMs: number }): SpawnResult
  git(args: string[]): string | null
  exists(path: string): boolean
  mtimeMs(path: string): number | null
  readText(path: string): string | null
  writeText(path: string, text: string): void
  mkdirp(path: string): void
  nowMs(): number
  newInvocationId(): string
  sha256(text: string): string
  log(line: string): void
  /** The repository root, to make reported paths relative. */
  cwd(): string
}

export type HarnessMode = 'integrated' | 'replay' | 'skip'

export interface RunnerOptions {
  /** Report folder; default evals/reports/integration-<short sha>. */
  out?: string
  /** integrated: the composed runtime (needs evals/harness/integrated-agent.ts); replay: recordings. Default integrated. */
  harness?: HarnessMode
  browser?: 'mock' | 'skip'
  timeoutsMs?: Partial<Record<SuiteId, number>>
}

export const GOLDEN_FILE = 'evals/golden/cases.v0.json'
export const REGISTER_FILE = 'evals/report/register.json'
export const REPORT_ROOT = 'evals/reports/'
const DEFAULT_TIMEOUTS: Record<SuiteId, number> = { unit: 15 * 60_000, 'agent-harness': 15 * 60_000, browser: 20 * 60_000 }

/**
 * A child's environment: the parent's, without NODE_ENV (the runner itself runs under vite-node, which sets it; vitest
 * must set its own `test`, or the runtime's test-only guards refuse), plus the runner's own variables.
 */
export function childEnv(parent: Readonly<Record<string, string | undefined>>, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(parent)) if (v !== undefined && k !== 'NODE_ENV') env[k] = v
  return { ...env, ...extra }
}

/** The working tree is clean if nothing but earlier report folders has changed. */
export function cleanFrom(porcelain: string | null): boolean | null {
  if (porcelain === null) return null
  return porcelain.split('\n').filter((l) => l.trim() !== '' && !/^.. "?evals\/reports\/integration-/.test(l)).length === 0
}

/** The pinned golden catalogue: its digest, version, case ids and the branches each case allows. */
export function readCatalogue(text: string | null, sha256: (t: string) => string): Catalogue | null {
  if (text === null) return null
  try {
    const raw = JSON.parse(text) as { version?: unknown; cases?: unknown }
    if (typeof raw.version !== 'string' || !Array.isArray(raw.cases)) return null
    const cases = raw.cases.map((c) => {
      const x = c as { id?: unknown; sourceDependent?: unknown }
      if (typeof x.id !== 'string') throw new Error('case without id')
      const branches = Array.isArray(x.sourceDependent) ? x.sourceDependent.map((b) => String((b as { when?: unknown }).when)) : []
      return { id: x.id, branches }
    })
    return { file: GOLDEN_FILE, sha256: sha256(text), version: raw.version, cases }
  } catch {
    return null
  }
}

export interface RunnerOutcome {
  report: IntegrationReport
  markdown: string
  out: string
  exitCode: 0 | 1 | 2
}

export function runEvaluation(options: RunnerOptions, deps: RunnerDeps): RunnerOutcome {
  const shaBefore = deps.git(['rev-parse', 'HEAD'])
  const branch = deps.git(['rev-parse', '--abbrev-ref', 'HEAD'])
  const cleanBefore = cleanFrom(deps.git(['status', '--porcelain']))
  const invocationId = deps.newInvocationId()
  const out = options.out ?? `${REPORT_ROOT}integration-${(shaBefore ?? 'unknown').slice(0, 7)}`
  const dir = `${out}/${invocationId}`
  deps.mkdirp(dir)
  const timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeoutsMs }

  const suites: SuiteResult[] = []
  let harnessJson: unknown = null
  const catalogueText = deps.readText(GOLDEN_FILE)
  const catalogue = readCatalogue(catalogueText, deps.sha256)

  /** Runs one child and records what happened to it and to its result file. */
  function runSuite(id: SuiteId, execution: Execution, command: string, args: string[], artifact: string, env: Record<string, string> = {}): { run: SuiteRun; json: unknown } {
    const existedBefore = deps.exists(artifact)
    const startedAtMs = deps.nowMs()
    deps.log(`== ${id}: ${command} ${args.join(' ')}`)
    const r = deps.spawn(command, args, { env: { DONNA_EVAL_INVOCATION: invocationId, ...env }, timeoutMs: timeouts[id] })
    const durationMs = deps.nowMs() - startedAtMs
    deps.writeText(`${dir}/${id}.log`, `$ ${command} ${args.join(' ')}\nexit ${r.status} signal ${r.signal} error ${r.error} timedOut ${r.timedOut}\n\n${r.output}`)
    const exists = deps.exists(artifact)
    const text = exists ? deps.readText(artifact) : null
    let json: unknown = null
    if (text !== null) {
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
    }
    deps.log(`   exit ${r.status}${r.signal ? `, killed by ${r.signal}` : ''}${r.timedOut ? ', timed out' : ''}${r.error ? `, could not start: ${r.error}` : ''}`)
    return {
      json,
      run: {
        id,
        invocationId,
        execution,
        sha: shaBefore,
        startedAtMs,
        durationMs,
        exitCode: r.status,
        signal: r.signal,
        spawnError: r.error,
        timedOut: r.timedOut,
        artifact: { path: artifact, existedBefore, exists, modifiedAtMs: exists ? deps.mtimeMs(artifact) : null },
      },
    }
  }

  // Unit, contract, verifier, golden, harness and adversarial tests: no agent, no backend.
  {
    const artifact = `${dir}/vitest.json`
    const { run, json } = runSuite('unit', { application: 'none', modelTransport: 'none', how: 'vitest run' }, 'npx', ['vitest', 'run', '--reporter=json', `--outputFile=${artifact}`], artifact)
    suites.push(fromVitest(json, run, deps.cwd()))
  }

  // The C-05 harness on the golden catalogue: the composed runtime, or a replay of recordings.
  const harnessMode = options.harness ?? 'integrated'
  if (harnessMode !== 'skip' && deps.exists('evals/harness/run.ts')) {
    const integrated = harnessMode === 'integrated'
    if (integrated && !deps.exists('evals/harness/integrated-agent.ts')) {
      deps.log('== agent-harness: the integrated adapter is not on this commit; not run')
    } else {
      const harnessOut = `${dir}/agent-harness`
      const execution: Execution = integrated
        ? { application: 'composed-runtime', modelTransport: 'offline-mock', how: 'harness --agent evals/harness/integrated-agent.ts' }
        : { application: 'replay', modelTransport: 'none', how: 'harness --recordings evals/harness/recordings' }
      const args = ['vite-node', 'evals/harness/run.ts', '--', '--out', harnessOut, ...(shaBefore ? ['--commit', shaBefore] : []), ...(integrated ? ['--agent', 'evals/harness/integrated-agent.ts'] : [])]
      const { run, json } = runSuite('agent-harness', execution, 'npx', args, `${harnessOut}/report.json`)
      harnessJson = json
      suites.push(fromHarness(json, run, catalogue))
    }
  }

  // The C-07 browser suite: the assisted pages against the B-02 synthetic mock backend.
  if ((options.browser ?? 'mock') !== 'skip' && deps.exists('playwright.config.ts')) {
    const artifact = `${dir}/playwright.json`
    const { run, json } = runSuite('browser', { application: 'mocked-backend', modelTransport: 'none', how: 'playwright test (B-02 mock backend)' }, 'npx', ['playwright', 'test', '--reporter=json'], artifact, { PLAYWRIGHT_JSON_OUTPUT_NAME: artifact })
    suites.push(fromPlaywright(json, run))
  }

  const shaAfter = deps.git(['rev-parse', 'HEAD'])
  const cleanAfter = cleanFrom(deps.git(['status', '--porcelain']))
  const register = loadRegister(deps.readText(REGISTER_FILE))
  const report = buildReport({ invocationId, candidate: { shaBefore, shaAfter, branch, cleanBefore, cleanAfter }, suites, harnessJson, catalogue, register, now: () => new Date(deps.nowMs()) })
  const markdown = toMarkdown(report)
  deps.writeText(`${out}/report.json`, JSON.stringify(report, null, 2) + '\n')
  deps.writeText(`${out}/report.md`, markdown + '\n')
  const exitCode = report.verdict === 'approved' ? 0 : report.verdict === 'blocked' ? 1 : 2
  deps.log(`${report.verdict.toUpperCase()}: ${report.blockers.length} blocker(s), ${report.incomplete.length} not passing. Report in ${out}. Exit ${exitCode}.`)
  return { report, markdown, out, exitCode }
}
