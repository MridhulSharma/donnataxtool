/** Local analytical artifacts in; reproducible benchmark report out. No network/model client. */
import process from 'node:process'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { relative, resolve, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runBenchmark, methodDescriptors, toMarkdown } from './benchmark'
import { bytesDigest, canonical, digest, loadBenchmarkData, readConfigFile } from './data'
import { parseConfig } from './config'
import { baselineMethods } from './methods'
import { syntheticScenario } from './synthetic'
import type { Method, Phase } from './types'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
interface Options { synthetic: boolean; data?: string; config: string; phase: Phase; out?: string; lock?: string; methods?: string }
export function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>(), flags = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i]
    if (name === '--synthetic') { if (flags.has(name)) throw new Error('Duplicate --synthetic'); flags.add(name); continue }
    if (!['--data', '--config', '--phase', '--out', '--lock', '--methods'].includes(name) || values.has(name) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Invalid argument ${name}`)
    values.set(name, argv[++i])
  }
  const phase = values.get('--phase')
  if ((flags.has('--synthetic') ? 1 : 0) + (values.has('--data') ? 1 : 0) !== 1 || !values.has('--config') || !['development', 'assessment'].includes(phase ?? '')) throw new Error('Required: exactly one of --synthetic / --data DIR, --config FILE, --phase development|assessment')
  if (phase === 'assessment' && !values.has('--lock')) throw new Error('Assessment requires a development --lock FILE')
  if (phase === 'development' && values.has('--lock')) throw new Error('--lock is for assessment only')
  return { synthetic: flags.has('--synthetic'), data: values.get('--data'), config: values.get('--config')!, phase: phase as Phase,
    out: values.get('--out'), lock: values.get('--lock'), methods: values.get('--methods') }
}
function gitState() {
  const git = (...args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', timeout: 10000 }).trim()
  return { sha: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), status: git('status', '--porcelain=v1') }
}
async function implementationHashes(extra?: string) {
  async function walk(dir: string): Promise<string[]> {
    const entries = await readdir(resolve(ROOT, dir), { withFileTypes: true })
    return (await Promise.all(entries.map(e => e.isDirectory() && e.name !== 'results' ? walk(`${dir}/${e.name}`) : e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [`${dir}/${e.name}`] : []))).flat()
  }
  const files = [...await walk('evals/valuation'), 'src/lib/valuation.ts', 'src/lib/stats.ts', 'src/lib/types.ts', 'src/data/index.ts', 'server/registry/dataset.ts', 'server/registry/immutable.ts']
  if (extra) files.push(resolve(extra))
  return Object.fromEntries(await Promise.all([...new Set(files)].sort().map(async p => [isAbsolute(p) ? 'external-method-module' : p, bytesDigest(await readFile(resolve(ROOT, p)))])))
}
export function assessmentLock(signature: string) { return { version: 1, phase: 'development', signature } }
export function verifyLock(lock: unknown, signature: string): void {
  if (canonical(lock) !== canonical(assessmentLock(signature))) throw new Error('Assessment lock does not match the development config, dataset, methods and implementation')
}
export async function runCli(argv: string[]) {
  const options = parseArgs(argv), before = gitState(), config = parseConfig(await readConfigFile(resolve(options.config)))
  const methods: Method[] = options.methods ? (await import(pathToFileURL(resolve(options.methods)).href)).methods : baselineMethods()
  if (!Array.isArray(methods)) throw new Error('Method module must export a methods array')
  const descriptors = methodDescriptors(methods), sources = await implementationHashes(options.methods)
  const data = options.synthetic ? syntheticScenario() : await loadBenchmarkData(resolve(options.data!))
  const signature = digest({ version: 1, config, dataset: data.info, methods: descriptors, sources })
  if (options.phase === 'assessment') verifyLock(await readConfigFile(resolve(options.lock!)), signature)
  const out = resolve(options.out ?? `${ROOT}/evals/valuation/results/${options.phase}-${Date.now()}`)
  const local = relative(ROOT, out)
  if (!local.startsWith('..') && !isAbsolute(local) && !local.startsWith('evals/valuation/results/')) throw new Error('Output must be outside the repository or inside evals/valuation/results/')
  await mkdir(resolve(out, '..'), { recursive: true }); await mkdir(out) // fresh only: never reuse or overwrite prior evidence
  const report = runBenchmark(data, config, methods, options.phase), after = gitState(), afterSources = await implementationHashes(options.methods)
  if (before.sha !== after.sha || before.status !== after.status || canonical(sources) !== canonical(afterSources)) throw new Error('Source or working tree changed during evaluation; report refused')
  const provenance = { candidate: { sha: before.sha, branch: before.branch, workingTreeClean: before.status === '' }, sourceHashes: sources,
    generatedAt: new Date().toISOString(), assessmentLockSignature: signature, methodModule: options.methods ? resolve(options.methods) : 'built-in production adapters' }
  await writeFile(resolve(out, 'report.json'), JSON.stringify({ ...provenance, ...report }, null, 2) + '\n')
  await writeFile(resolve(out, 'report.md'), `Evaluated commit: ${before.sha}; working tree ${before.status === '' ? 'clean' : 'DIRTY (not attributable to commit alone)'}.\n\n` + toMarkdown(report))
  if (report.methods.some(m => m.errors.length)) throw new Error('Method errors recorded; inspect report before interpreting metrics')
  if (options.phase === 'development') await writeFile(resolve(out, 'assessment-lock.json'), JSON.stringify(assessmentLock(signature), null, 2) + '\n')
  console.log(`${options.phase}: ${report.selection.targets.length} eligible targets. Report: ${out}`)
  return report
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : 'Benchmark failed'); process.exitCode = 1 })
}
