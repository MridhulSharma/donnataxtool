/**
 * C-08: run the suites on the checked-out commit and write the integration report.
 *
 *   npm run eval:report -- [--out <dir>] [--skip-browser] [--skip-harness] [--harness-agent <module>]
 *
 * --out             where the report goes (default evals/reports/integration-<short sha>)
 * --skip-browser    do not run the Playwright suite (it is then reported as missing)
 * --skip-harness    do not run the C-05 harness (it is then reported as missing)
 * --harness-agent   passed to the harness as --agent: the A-07 adapter for an integrated run
 *
 * Each suite runs only if it exists on this commit (the harness and the browser suite arrive with C-05 and C-07).
 * The commit and whether the working tree is clean are read before anything runs, and recorded in every result this
 * script produces, so a result can always be traced to the commit it is for.
 *
 * Writes report.json, report.md and logs/ (the raw output of each suite). Exit 0 approved, 1 blocked, 2 incomplete.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildReport, fromHarness, fromPlaywright, fromVitest, toMarkdown, type SuiteResult } from './collect'

const argv = process.argv.slice(2)
const flag = (name: string) => argv.includes(`--${name}`)
function arg(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

function git(...args: string[]): string | null {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

const sha = git('rev-parse', 'HEAD')
const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
const porcelain = git('status', '--porcelain')
/** The report's own output (an earlier run's folder) is not a change to the candidate. */
const changes = porcelain === null ? null : porcelain.split('\n').filter((l) => l.trim() !== '' && !/^.. "?evals\/reports\/integration-/.test(l))
const workingTreeClean = changes === null ? null : changes.length === 0

const out = resolve(arg('out') ?? `evals/reports/integration-${(sha ?? 'unknown').slice(0, 7)}`)
const logs = join(out, 'logs')
mkdirSync(logs, { recursive: true })

/** Runs one suite, keeps its console output in logs/, and never stops the report on a failing suite. */
function run(name: string, cmd: string, args: string[], env: Record<string, string> = {}): void {
  console.log(`\n== ${name}: ${cmd} ${args.join(' ')}`)
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024 })
  writeFileSync(join(logs, `${name}.txt`), `$ ${cmd} ${args.join(' ')}\nexit ${r.status}\n\n${r.stdout ?? ''}\n${r.stderr ?? ''}`)
  console.log(`   exit ${r.status}; console output in ${join(logs, `${name}.txt`)}`)
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

const suites: SuiteResult[] = []

const vitestJson = join(logs, 'vitest.json')
run('vitest', 'npx', ['vitest', 'run', '--reporter=json', `--outputFile=${vitestJson}`])
const vitest = readJson(vitestJson)
if (vitest) suites.push(fromVitest(vitest, sha))

if (!flag('skip-harness') && existsSync('evals/harness/run.ts')) {
  const harnessOut = join(out, 'agent-harness')
  const agent = arg('harness-agent')
  run('agent-harness', 'npx', ['vite-node', 'evals/harness/run.ts', '--', '--out', harnessOut, ...(sha ? ['--commit', sha] : []), ...(agent ? ['--agent', agent] : [])])
  const harness = readJson(join(harnessOut, 'report.json'))
  if (harness) suites.push(fromHarness(harness))
}

if (!flag('skip-browser') && existsSync('playwright.config.ts')) {
  const pwJson = join(logs, 'playwright.json')
  run('browser', 'npx', ['playwright', 'test', '--reporter=json'], { PLAYWRIGHT_JSON_OUTPUT_NAME: pwJson })
  const pw = readJson(pwJson)
  if (pw) suites.push(fromPlaywright(pw, sha))
}

const register = readJson('evals/report/register.json') as { defects?: unknown; limitations?: unknown } | null
const limitations = Array.isArray(register?.limitations) ? register.limitations.filter((l): l is string => typeof l === 'string') : []
const report = buildReport({ candidate: { sha, branch, workingTreeClean }, suites, defects: register ?? [], limitations })

writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
writeFileSync(join(out, 'report.md'), toMarkdown(report) + '\n')
const code = report.verdict === 'approved' ? 0 : report.verdict === 'blocked' ? 1 : 2
console.log(`\n${report.verdict.toUpperCase()}: ${report.blockers.length} blocker(s), ${report.incomplete.length} incomplete. Report in ${out}. Exit ${code}.`)
process.exit(code)
