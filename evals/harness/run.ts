/**
 * C-05 command-line runner.
 *
 *   npx vite-node evals/harness/run.ts -- [--recordings <dir>] [--agent <module>] [--out <dir>] [--commit <sha>] [--timeout <ms>]
 *
 * --recordings  a folder of <caseId>.json files, each an AgentRun (the offline mock: default evals/harness/recordings)
 * --agent       a module whose default export is an AgentUnderTest (A-07 plugs in here); replaces --recordings
 * --out         where report.json and report.md are written (default evals/reports/agent-harness)
 * --commit      the candidate commit the run is for, recorded in the report
 * --selftest    run the harness on its own reference and deliberately wrong runs instead (exit 0 if all caught)
 *
 * Exit code: 1 on any blocking (safety) failure, 2 if a case failed, errored or did not run, 0 if all passed.
 * Offline by default: no network, no keys. A live-model run is a separately authorized --agent module.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import manifest from '../../src/data/manifest.json'
import golden from '../golden/cases.v0.json'
import { createReplayAgent, exitCodeFor, runHarness, toMarkdown, type AgentRun, type AgentUnderTest, type GoldenCase } from './harness'
import { selfTest } from './mocks'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function loadAgent(): Promise<AgentUnderTest> {
  const module = arg('agent')
  if (module) {
    const loaded = (await import(pathToFileURL(resolve(module)).href)) as { default?: AgentUnderTest }
    if (!loaded.default || typeof loaded.default.run !== 'function') throw new Error(`${module} has no default AgentUnderTest export`)
    return loaded.default
  }
  const dir = resolve(arg('recordings') ?? 'evals/harness/recordings')
  const recordings: Record<string, AgentRun> = {}
  if (existsSync(dir)) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
      recordings[basename(file, '.json')] = JSON.parse(readFileSync(join(dir, file), 'utf8')) as AgentRun
    }
  }
  return createReplayAgent(recordings, `replay:${dir}`)
}

async function main(): Promise<void> {
  if (process.argv.includes('--selftest')) {
    // The harness on itself: the reference run must pass, and every deliberately wrong run must be caught.
    const result = await selfTest()
    console.log(`reference run: ${result.reference ? 'passes' : 'FAILS'}`)
    for (const r of result.rows) console.log(`${r.caught && r.blockingAsExpected ? 'caught' : 'MISSED'}  ${r.catches.padEnd(20)} ${r.name}`)
    console.log(result.ok ? 'Self-test passed.' : 'Self-test FAILED.')
    process.exitCode = result.ok ? 0 : 1
    return
  }
  const agent = await loadAgent()
  const timeout = Number(arg('timeout') ?? 120_000)
  const report = await runHarness(golden.cases as unknown as GoldenCase[], agent, {
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 120_000,
    commit: arg('commit') ?? null,
    datasetVersion: manifest.datasetVersion,
  })
  const out = resolve(arg('out') ?? 'evals/reports/agent-harness')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(out, 'report.md'), toMarkdown(report) + '\n')
  const code = exitCodeFor(report)
  const t = report.totals
  console.log(`${t.passed}/${t.cases} passed, ${t.blockingFailures} blocking failures, ${t.notRun} not run. Reports in ${out}. Exit ${code}.`)
  process.exitCode = code
}

main().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
