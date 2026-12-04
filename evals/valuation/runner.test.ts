import { afterEach, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseConfig } from './config'
import { parseArgs, runCli, assessmentLock, verifyLock } from './run'
import { digest, bytesDigest, loadBenchmarkReader } from './data'
import { baselineMethods, unavailableDiagnostics } from './methods'
import { runBenchmark, toMarkdown } from './benchmark'
import { syntheticScenario, SYNTHETIC_CONFIG } from './synthetic'
import { demoPayloads } from '../../server/demo/dataset'
import { recomputeIdentity, type PayloadReader } from '../../server/registry/dataset'

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
async function temporary() { const d = await mkdtemp(join(tmpdir(), 'donna-valuation-test-')); dirs.push(d); return d }
it('validates chronological development/final configuration and normalizes identity', () => {
  const c = parseConfig(SYNTHETIC_CONFIG)
  expect(c.propertyClasses).toEqual(['CD', 'R1'])
  expect(digest(c)).toBe(digest(parseConfig({ ...SYNTHETIC_CONFIG, propertyClasses: ['CD', 'R1'] })))
  for (const patch of [{ assessmentYears: [2024] }, { developmentYears: [2026] }, { assessmentYears: [] }, { developmentYears: [2024, 2024] }, { bootstrap: { repetitions: -1, seed: 1 } }, { unknown: true }]) expect(() => parseConfig({ ...SYNTHETIC_CONFIG, ...patch })).toThrow()
})
it('requires explicit data source, phase, config and final lock; rejects ambiguous CLI inputs', () => {
  const base = ['--synthetic', '--config', 'c.json', '--phase', 'development']
  expect(parseArgs(base).synthetic).toBe(true)
  for (const args of [[], [...base, '--data', 'data'], [...base, '--wat'], [...base, '--out'], [...base, '--config', 'x'], ['--synthetic', '--config', 'c', '--phase', 'assessment']]) expect(() => parseArgs(args)).toThrow()
})
it('assessment lock fails for changed config, dataset, parameters or implementation', () => {
  const inputs = { config: SYNTHETIC_CONFIG, dataset: syntheticScenario().info, methods: baselineMethods().map(({ id, parameters }) => ({ id, parameters })), sources: { 'valuation.ts': 'hash' } }
  const lock = assessmentLock(digest(inputs)); expect(() => verifyLock(lock, digest(inputs))).not.toThrow()
  for (const change of [{ ...inputs, sources: {} }, { ...inputs, methods: [] }, { ...inputs, config: { ...SYNTHETIC_CONFIG, assessmentYears: [2026] } }, { ...inputs, dataset: { ...inputs.dataset, datasetSha256: 'changed' } }]) expect(() => verifyLock(lock, digest(change))).toThrow('does not match')
})
it('runner writes complete synthetic development and locked assessment provenance without reusing output', async () => {
  const d = await temporary(), config = join(d, 'config.json'); await writeFile(config, JSON.stringify(SYNTHETIC_CONFIG))
  const dev = join(d, 'dev'), final = join(d, 'final'), common = ['--synthetic', '--config', config]
  await runCli([...common, '--phase', 'development', '--out', dev])
  const result = await runCli([...common, '--phase', 'assessment', '--lock', join(dev, 'assessment-lock.json'), '--out', final])
  const json = JSON.parse(await readFile(join(final, 'report.json'), 'utf8'))
  expect(json.candidate.sha).toMatch(/^[0-9a-f]{40}$/); expect(typeof json.candidate.workingTreeClean).toBe('boolean')
  expect(json.dataset.kind).toBe('synthetic'); expect(json.sourceHashes['src/lib/valuation.ts']).toMatch(/^[a-f0-9]{64}$/)
  expect(json.configSha256).toBe(digest(parseConfig(SYNTHETIC_CONFIG))); if (!('methods' in result)) throw new Error('Expected evaluation report')
  expect(result.methods[0].summary.estimated).toBe(2)
  expect(await readFile(join(final, 'report.md'), 'utf8')).toContain(json.candidate.sha)
  await expect(runCli([...common, '--phase', 'development', '--out', dev])).rejects.toThrow()
})
it('method errors and malformed estimates remain explicit, never measured zero errors', () => {
  const methods = [
    { id: 'broken', description: 'throws', parameters: {}, estimate: () => { throw new Error('fixture-error') } },
    { id: 'invalid', description: 'NaN', parameters: {}, estimate: () => ({ ...unavailableDiagnostics(), status: 'estimated' as const, estimate: NaN, range: null }) },
  ]
  const r = runBenchmark(syntheticScenario(), SYNTHETIC_CONFIG, methods, 'assessment')
  for (const m of r.methods) { expect(m.errors).toHaveLength(3); expect(m.summary.accuracy.maeDollars).toBeNull(); expect(m.summary.abstentionReasons['method-error']).toBe(3) }
  expect(toMarkdown(r)).toContain('unknown')
})
it('rejects method duplicate IDs and non-JSON parameter provenance', () => {
  const methods = baselineMethods()
  expect(() => runBenchmark(syntheticScenario(), SYNTHETIC_CONFIG, [methods[0], methods[0]], 'development')).toThrow('duplicate')
  expect(() => runBenchmark(syntheticScenario(), SYNTHETIC_CONFIG, [{ ...methods[0], parameters: { bad: Infinity } }], 'development')).toThrow('finite plain JSON')
})
it('empty evaluation phase emits honest unavailable metrics and stable config', () => {
  const config = { ...SYNTHETIC_CONFIG, developmentYears: [2001] }, r = runBenchmark(syntheticScenario(), config, baselineMethods(), 'development')
  expect(r.selection.targets).toHaveLength(0); expect(r.methods[0].summary.coverageRate).toBeNull(); expect(r.methods[0].summary.accuracy.maeDollars).toBeNull()
  expect(r.config).toEqual(parseConfig(config)); expect(r.splits[0].cutoff).toBe('2001-01-01')
})

function syntheticReader(): { reader: PayloadReader; files: Map<string, Uint8Array> } {
  const p = demoPayloads(), encode = (x: unknown) => new TextEncoder().encode(JSON.stringify(x))
  const files = new Map<string, Uint8Array>([['parcels.json', encode(p.parcels)], ['sales.json', encode(p.sales)], ['details.json', encode(p.details)]])
  const counts = [p.parcels.parcels.length, p.sales.sales.length, Object.keys(p.details).length]
  const manifest = { manifestVersion: 1, source: { sha256: 'a'.repeat(64) }, extraction: { rulesVersion: 1 }, coverage: { fiscalYear: 2027, valuationDate: '2026-01-01', zips: ['00000'] },
    artifacts: [...files].map(([name, bytes], i) => ({ name, bytes: bytes.length, sha256: bytesDigest(bytes), records: counts[i] })), run: { extractedOn: '2026-12-03' }, identity: {}, datasetVersion: '' }
  const identity = recomputeIdentity(manifest); manifest.identity = identity; manifest.datasetVersion = identity.datasetVersion
  files.set('manifest.json', encode(manifest))
  return { reader: { read: async name => files.get(name)! }, files }
}
it('artifact adapter uses existing loader verification and retains the exact manifest identity', async () => {
  const f = syntheticReader(), data = await loadBenchmarkReader(f.reader)
  expect(data.info.manifestSha256).toBe(bytesDigest(f.files.get('manifest.json')!)); expect(data.info.characteristicsObservedOn).toBeNull()
  expect(data.info.sourceSha256).toBe('a'.repeat(64)); expect(data.info.extractionRulesVersion).toBe(1)
  expect(data.info.extractionDate).toBe('2026-12-03'); expect(data.properties.length).toBeGreaterThan(0)
})
it('artifact adapter refuses tampering instead of producing a benchmark on unverified bytes', async () => {
  const f = syntheticReader(); f.files.set('sales.json', new TextEncoder().encode('{}'))
  await expect(loadBenchmarkReader(f.reader)).rejects.toThrow('artifact-digest')
})

it('loads a candidate adapter and refuses assessment after its source changes', async () => {
  const d = await temporary(), config = join(d, 'config.json'), module = join(d, 'candidate.mjs'), dev = join(d, 'dev')
  await writeFile(config, JSON.stringify(SYNTHETIC_CONFIG))
  const body = `export const methods=[{id:'candidate-fixture',description:'Fictional constant adapter',parameters:{value:100},estimate(){return ${JSON.stringify({ ...unavailableDiagnostics(), status: 'estimated', estimate: 100, range: null })}}}];`
  await writeFile(module, body)
  const common = ['--synthetic', '--config', config, '--methods', module]
  await runCli([...common, '--phase', 'development', '--out', dev])
  const report = JSON.parse(await readFile(join(dev, 'report.json'), 'utf8'))
  expect(report.methods[0].id).toBe('candidate-fixture')
  expect(report.sourceHashes['external-method-module']).toBe(bytesDigest(body))
  await writeFile(module, body + '\n// changed implementation identity\n')
  await expect(runCli([...common, '--phase', 'assessment', '--lock', join(dev, 'assessment-lock.json'), '--out', join(d, 'final')])).rejects.toThrow('does not match')
})
