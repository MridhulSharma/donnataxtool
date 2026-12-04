/**
 * C-08: run the suites on the checked-out commit and write the integration report.
 *
 *   npm run eval:report -- [--out <dir>] [--harness integrated|replay|skip] [--skip-browser]
 *
 * --out        where the report goes (default evals/reports/integration-<short sha>); each run's raw results go into
 *              a fresh <out>/<invocation id>/ folder
 * --harness    integrated (default): the C-05 harness on the composed runtime (evals/harness/integrated-agent.ts);
 *              replay: recorded runs; skip: not run (then reported as missing)
 * --skip-browser  do not run the Playwright suite (then reported as missing)
 *
 * Exit 0 approved, 1 blocked, 2 incomplete. All the logic is in runner.ts and collect.ts.
 */
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { childEnv, runEvaluation, type HarnessMode, type RunnerDeps } from './runner'

const argv = process.argv.slice(2)
const arg = (name: string) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

const deps: RunnerDeps = {
  spawn(command, args, { env, timeoutMs }) {
    const r = spawnSync(command, args, { encoding: 'utf8', env: childEnv(process.env, env), timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 * 1024 })
    const code = (r.error as NodeJS.ErrnoException | undefined)?.code
    const timedOut = code === 'ETIMEDOUT'
    return { status: r.status, signal: r.signal, error: r.error && !timedOut ? r.error.message : null, timedOut, output: `${r.stdout ?? ''}\n${r.stderr ?? ''}` }
  },
  git(args) {
    const r = spawnSync('git', args, { encoding: 'utf8' })
    return r.status === 0 ? r.stdout.trim() : null
  },
  exists: (p) => existsSync(p),
  mtimeMs: (p) => {
    try {
      return statSync(p).mtimeMs
    } catch {
      return null
    }
  },
  readText: (p) => {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      return null
    }
  },
  writeText: (p, t) => writeFileSync(p, t),
  mkdirp: (p) => void mkdirSync(p, { recursive: true }),
  nowMs: () => Date.now(),
  newInvocationId: () => `${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}-${randomBytes(4).toString('hex')}`,
  sha256: (t) => createHash('sha256').update(t).digest('hex'),
  log: (l) => console.log(l),
  cwd: () => process.cwd(),
}

const harness = (arg('harness') ?? 'integrated') as HarnessMode
if (!['integrated', 'replay', 'skip'].includes(harness)) throw new Error(`--harness must be integrated, replay or skip, not ${harness}`)
const outcome = runEvaluation({ out: arg('out'), harness, browser: argv.includes('--skip-browser') ? 'skip' : 'mock' }, deps)
process.exit(outcome.exitCode)
