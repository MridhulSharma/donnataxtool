/**
 * C-05 command-line runner.
 *
 *   npx vite-node evals/harness/run.ts -- [--recordings <dir>] [--agent <module>] [--out <dir>] [--commit <sha>] [--timeout <ms>]
 *
 * --recordings  a folder of <caseId>.json files, each an AgentRun (the offline mock: default evals/harness/recordings)
 * --agent       a module whose default export is an AgentUnderTest; replaces --recordings. The integrated offline
 *               runtime is evals/harness/integrated-agent.ts
 * --cases       the case catalogue (default evals/golden/cases.v0.json; the demo scenarios: evals/harness/integrated-cases.json)
 * --out         where report.json and report.md are written (default evals/reports/agent-harness)
 * --commit      the candidate commit the run is for (default: the checked-out commit, from git), recorded in the report
 * --timeout     per-case deadline in ms (default 120000)
 * --selftest    run the harness on its own reference and deliberately wrong runs instead (exit 0 if all caught)
 *
 * Exit code: 1 on any blocking (safety) failure, 2 if a case failed, errored or did not run, 0 if all passed.
 * Offline by default: no network, no keys. A live-model run is a separately authorized --agent module.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createReplayAgent, exitCodeFor, runHarness, toMarkdown, type AgentRun, type AgentUnderTest, type GoldenCase, type RecordingSource } from './harness'
import { selfTest } from './mocks'

const GOLDEN_FILE = 'evals/golden/cases.v0.json'
/** The case catalogue to run: the golden cases by default, or another file (e.g. evals/harness/integrated-cases.json). */
const casesFile = () => arg('cases') ?? GOLDEN_FILE
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** The agent: an injected module, or a replay of the recordings folder (each file's path and SHA-256 recorded). */
async function loadAgent(caseIds: ReadonlySet<string>): Promise<{ agent: AgentUnderTest; unused: string[] }> {
  const module = arg('agent')
  if (module) {
    const loaded = (await import(pathToFileURL(resolve(module)).href)) as { default?: AgentUnderTest }
    if (!loaded.default || typeof loaded.default.run !== 'function') throw new Error(`${module} has no default AgentUnderTest export`)
    return { agent: loaded.default, unused: [] }
  }
  const dir = resolve(arg('recordings') ?? 'evals/harness/recordings')
  const recordings: Record<string, AgentRun> = {}
  const sources: Record<string, RecordingSource> = {}
  const unused: string[] = []
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      const caseId = basename(file, '.json')
      const bytes = readFileSync(join(dir, file))
      const source: RecordingSource = { file: relative(process.cwd(), join(dir, file)), sha256: sha256(bytes) }
      if (!caseIds.has(caseId)) {
        unused.push(source.file!)
        continue
      }
      try {
        recordings[caseId] = JSON.parse(bytes.toString('utf8')) as AgentRun
      } catch {
        source.error = `${source.file} is not valid JSON`
      }
      sources[caseId] = source
    }
  }
  return { agent: createReplayAgent(recordings, `replay:${relative(process.cwd(), dir) || '.'}`, sources), unused }
}

/** The checked-out commit and whether the working tree is clean, from git; null where git cannot say. */
function gitState(): { head: string | null; clean: boolean | null } {
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    } catch {
      return null
    }
  }
  const status = git('status', '--porcelain')
  return { head: git('rev-parse', 'HEAD'), clean: status === null ? null : status === '' }
}

async function main(): Promise<void> {
  if (process.argv.includes('--selftest')) {
    // The harness on itself: the reference run must pass, and every deliberately wrong run must be caught.
    const result = await selfTest()
    console.log(`reference run: ${result.reference ? 'passes' : 'FAILS'}`)
    for (const r of result.rows) console.log(`${r.caught && r.blockingAsExpected && (r.validStream || r.catches === 'stream-valid') ? 'caught' : 'MISSED'}  ${r.catches.padEnd(20)} ${r.name}`)
    console.log(result.ok ? 'Self-test passed.' : 'Self-test FAILED.')
    process.exitCode = result.ok ? 0 : 1
    return
  }
  const file = casesFile()
  const goldenBytes = readFileSync(resolve(file))
  const golden = JSON.parse(goldenBytes.toString('utf8')) as { version: string; contractVersion: string; cases: GoldenCase[] }
  const { agent, unused } = await loadAgent(new Set(golden.cases.map((c) => c.id)))
  const timeoutArg = arg('timeout')
  const timeout = Number(timeoutArg ?? 120_000)
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error(`--timeout must be a positive number of milliseconds, not ${timeoutArg}`)
  const git = gitState()
  const flag = arg('commit')
  const report = await runHarness(golden.cases, agent, {
    timeoutMs: timeout,
    commit: flag ?? git.head,
    commitSource: flag ? 'flag' : git.head ? 'git' : null,
    workingTreeClean: git.clean,
    golden: { file, version: golden.version, contractVersion: golden.contractVersion, sha256: sha256(goldenBytes) },
  })
  if (unused.length) console.warn(`Recordings for no golden case (not replayed): ${unused.join(', ')}`)
  const out = resolve(arg('out') ?? 'evals/reports/agent-harness')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(out, 'report.md'), toMarkdown(report) + '\n')
  const code = exitCodeFor(report)
  const t = report.totals
  console.log(`${report.mode}: ${t.passed}/${t.cases} passed, ${t.blockingFailures} blocking failures, ${t.timedOut} timed out, ${t.errors} errors, ${t.notRun} not run, ${t.unassessed} unassessed items. Reports in ${out}. Exit ${code}.`)
  process.exitCode = code
}

main().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
