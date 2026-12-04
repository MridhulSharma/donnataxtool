/** Local-only runner. Assessment attempts are journaled before validation/evaluation. */
import process from 'node:process'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { relative, resolve, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runBenchmark, methodDescriptors, toMarkdown, classYearInventory } from './benchmark'
import { canonical, digest, loadBenchmarkData, readConfigFile } from './data'
import { parseConfig } from './config'
import { baselineMethods } from './methods'
import { syntheticScenario } from './synthetic'
import { sourceSnapshot, sameSnapshot } from './identity'
import { remodelSensitivityMethods } from './sensitivity'
import { selectTargets, validDay } from './split'
import { BENCHMARK_GENERATION } from './generation'
import type { Method, Phase, DatasetInfo, BenchmarkConfig } from './types'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
interface Options { synthetic: boolean; data?: string; config: string; phase: Phase; out?: string; lock?: string; methods?: string; describeCoverage: boolean; auditLog?: string }
export function parseArgs(argv: string[]): Options {
  const values = new Map<string, string>(), flags = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i]
    if (['--synthetic', '--describe-coverage'].includes(name)) { if (flags.has(name)) throw new Error(`Duplicate ${name}`); flags.add(name); continue }
    if (!['--data', '--config', '--phase', '--out', '--lock', '--methods', '--audit-log'].includes(name) || values.has(name) || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Invalid argument ${name}`)
    values.set(name, argv[++i])
  }
  const phase = values.get('--phase')
  if ((flags.has('--synthetic') ? 1 : 0) + (values.has('--data') ? 1 : 0) !== 1 || !values.has('--config') || !['development', 'assessment'].includes(phase ?? '')) throw new Error('Required: exactly one of --synthetic / --data DIR, --config FILE, --phase development|assessment')
  if (phase === 'assessment' && !values.has('--lock')) throw new Error('Assessment requires a development --lock FILE')
  if (phase === 'development' && values.has('--lock')) throw new Error('--lock is for assessment only')
  if (phase === 'assessment' && flags.has('--describe-coverage')) throw new Error('Describe coverage without assessment: use --phase development')
  return { synthetic: flags.has('--synthetic'), data: values.get('--data'), config: values.get('--config')!, phase: phase as Phase,
    out: values.get('--out'), lock: values.get('--lock'), methods: values.get('--methods'), describeCoverage: flags.has('--describe-coverage'), auditLog: values.get('--audit-log') }
}
function gitState() {
  const git = (...args: string[]) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', timeout: 10000 }).trim()
  return { sha: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), status: git('status', '--porcelain=v1') }
}
function safeOutput(path: string) {
  const local = relative(ROOT, path)
  if (!local.startsWith('..') && !isAbsolute(local) && !local.startsWith('evals/valuation/results/')) throw new Error('Output must be outside the repository or inside evals/valuation/results/')
}
export function evaluationIdentity(config: BenchmarkConfig, dataset: DatasetInfo, methods: ReturnType<typeof methodDescriptors>, sources: Awaited<ReturnType<typeof sourceSnapshot>>) {
  const identities = { codeSha256: sources.codeSha256, dependencySha256: sources.dependencySha256, datasetSha256: digest(dataset), configSha256: digest(config), methodsSha256: digest(methods) }
  return { identities, signature: digest({ generation: BENCHMARK_GENERATION, config, dataset, methods, sources }) }
}
export function assessmentLock(signature: string, identities?: ReturnType<typeof evaluationIdentity>['identities']) {
  return { version: 1, phase: 'development', generation: BENCHMARK_GENERATION, signature, ...(identities ? { identities } : {}) }
}
export function verifyLock(lock: unknown, signature: string, identities?: ReturnType<typeof evaluationIdentity>['identities']): void {
  if (canonical(lock) !== canonical(assessmentLock(signature, identities))) throw new Error('Assessment lock does not match the development config, dataset, methods and implementation/generation')
}
interface Journal { invocationId: string; path: string; write(event: string, data: Record<string, unknown>): Promise<void> }
async function journal(argv: string[]): Promise<Journal> {
  const i = argv.indexOf('--audit-log'), path = resolve(i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : `${ROOT}/evals/valuation/results/assessment-invocations.jsonl`)
  safeOutput(path); await mkdir(resolve(path, '..'), { recursive: true })
  const invocationId = randomUUID()
  return { invocationId, path, write: (event, data) => appendFile(path, JSON.stringify({ invocationId, at: new Date().toISOString(), event, generation: BENCHMARK_GENERATION, ...data }) + '\n') }
}
export async function runCli(argv: string[]) {
  const requestedAssessment = argv.some((a, i) => a === '--phase' && argv[i + 1] === 'assessment')
  const audit = requestedAssessment ? await journal(argv) : null
  await audit?.write('started', { argv })
  try {
    const result = await executeCli(parseArgs(argv), audit)
    await audit?.write('completed', { eligibleTargets: result.selection.targets.length })
    return result
  } catch (error) {
    await audit?.write('failed', { message: error instanceof Error ? error.message : 'Benchmark failed' })
    throw error
  }
}
async function executeCli(options: Options, audit: Journal | null) {
  const before = gitState(), config = parseConfig(await readConfigFile(resolve(options.config)))
  await audit?.write('configuration', { candidate: before.sha, config, methodModule: options.methods ?? 'built-in' })
  const sources = await sourceSnapshot(ROOT, options.methods)
  const data = options.synthetic ? syntheticScenario() : await loadBenchmarkData(resolve(options.data!))
  if (options.describeCoverage) {
    const years = [...new Set([...config.developmentYears, ...config.assessmentYears])].sort(), selection = selectTargets(data, config, years)
    const availableYears = [...new Set([...data.salesByPid.values()].flatMap(rows => rows.filter(s => validDay(s.date)).map(s => Number(s.date.slice(0, 4)))))].sort()
    const available = selectTargets(data, config, availableYears)
    const coverage = { benchmarkVersion: BENCHMARK_GENERATION, descriptiveOnly: true, candidate: before.sha, dataset: data.info, config, sourceHashes: sources.hashes,
      classYearInventory: classYearInventory(selection.targets), availableClassYearInventory: classYearInventory(available.targets), rawTransactions: selection.rawTransactions, exclusions: selection.exclusions, screeningReasons: selection.screeningReasons,
      note: 'Counts only; no estimator, accuracy metrics or lock. Date span does not establish complete reporting. Proposed periods require human approval.' }
    const out = resolve(options.out ?? `${ROOT}/evals/valuation/results/coverage-${Date.now()}`); safeOutput(out)
    if (!sameSnapshot(sources, await sourceSnapshot(ROOT, options.methods)) || canonical(before) !== canonical(gitState())) throw new Error('Source changed during coverage inspection')
    await mkdir(resolve(out, '..'), { recursive: true }); await mkdir(out); await writeFile(resolve(out, 'coverage.json'), JSON.stringify(coverage, null, 2) + '\n')
    console.log(`Descriptive coverage only: ${out}`)
    return { selection, ...coverage }
  }
  let methods: Method[] = options.methods ? (await import(pathToFileURL(resolve(options.methods)).href)).methods : baselineMethods()
  if (!Array.isArray(methods)) throw new Error('Method module must export a methods array')
  if (config.remodelSensitivity) methods = remodelSensitivityMethods(methods)
  const descriptors = methodDescriptors(methods), identity = evaluationIdentity(config, data.info, descriptors, sources)
  await audit?.write('prepared', { candidate: before.sha, workingTreeClean: before.status === '', config, methods: descriptors, dataset: data.info, ...identity })
  if (options.phase === 'assessment') verifyLock(await readConfigFile(resolve(options.lock!)), identity.signature, identity.identities)
  const out = resolve(options.out ?? `${ROOT}/evals/valuation/results/${options.phase}-${Date.now()}`); safeOutput(out)
  await mkdir(resolve(out, '..'), { recursive: true }); await mkdir(out)
  const report = runBenchmark(data, config, methods, options.phase), after = gitState()
  if (canonical(before) !== canonical(after) || !sameSnapshot(sources, await sourceSnapshot(ROOT, options.methods))) throw new Error('Source or working tree changed during evaluation; report refused')
  const provenance = { candidate: { sha: before.sha, branch: before.branch, workingTreeClean: before.status === '' }, sourceHashes: sources.hashes, sourceCoverage: sources.coverage, runtime: sources.runtime,
    generatedAt: new Date().toISOString(), assessmentLockSignature: identity.signature, identities: identity.identities,
    assessmentInvocation: audit ? { invocationId: audit.invocationId, journal: audit.path } : null, methodModule: options.methods ? resolve(options.methods) : 'built-in production adapters' }
  await writeFile(resolve(out, 'report.json'), JSON.stringify({ ...provenance, ...report }, null, 2) + '\n')
  await writeFile(resolve(out, 'report.md'), `Evaluated commit: ${before.sha}; working tree ${before.status === '' ? 'clean' : 'DIRTY (not attributable to commit alone)'}.\n\n` + toMarkdown(report))
  if (report.methods.some(m => m.errors.length)) throw new Error('Method errors recorded; inspect report before interpreting metrics')
  if (options.phase === 'development') await writeFile(resolve(out, 'assessment-lock.json'), JSON.stringify(assessmentLock(identity.signature, identity.identities), null, 2) + '\n')
  await audit?.write('report-written', { out, ...identity })
  console.log(`${options.phase}: ${report.selection.targets.length} eligible targets. Report: ${out}`)
  return report
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : 'Benchmark failed'); process.exitCode = 1 })
}
