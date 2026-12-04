import { afterEach, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sourceSnapshot } from './identity'
import { assessmentLock, evaluationIdentity, runCli, verifyLock } from './run'
import { parseConfig } from './config'
import { baselineMethods } from './methods'
import { methodDescriptors } from './benchmark'
import { fixtureId, syntheticScenario, syntheticSale, SYNTHETIC_CONFIG } from './synthetic'
import { selectTargets } from './split'

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
async function temp() { const d = await mkdtemp(join(tmpdir(), 'valuation-hardening-')); dirs.push(d); return d }
async function put(root: string, file: string, text: string) { const p = join(root, file); await mkdir(join(p, '..'), { recursive: true }); await writeFile(p, text) }
async function project() {
  const d = await temp(); execFileSync('git', ['init', '-q', d])
  const paths = ['src/lib/salesIntegrity.ts', 'src/lib/valuation.ts', 'src/lib/stats.ts', 'shared/contracts/index.ts', 'server/registry/dataset.ts', 'scripts/lib/integrity.mjs', 'evals/valuation/methods.ts', 'future/module.ts', 'tsconfig.json', 'package.json', 'package-lock.json']
  for (const p of paths) await put(d, p, p.endsWith('.json') ? '{}' : 'export const version = 1\n')
  return { d, paths }
}
function identity(sources: Awaited<ReturnType<typeof sourceSnapshot>>) {
  return evaluationIdentity(parseConfig(SYNTHETIC_CONFIG), syntheticScenario().info, methodDescriptors(baselineMethods()), sources)
}
it('all synthetic fixture identifiers are canonical and collision-free', () => {
  const d = syntheticScenario(), ids = d.properties.map(p => p.pid)
  expect(ids.every(p => /^99[0-9]{8}$/.test(p))).toBe(true); expect(new Set(ids).size).toBe(ids.length)
  expect([...d.salesByPid.keys()].every(p => ids.includes(p))).toBe(true)
})
it.each(['market-plus-excluded', 'exact-copies', 'material-conflict', 'repeat-sales'])('A-04a target eligibility: %s, stable ordering and closed exclusions', kind => {
  const d = syntheticScenario(), id = fixtureId('A'), original = d.salesByPid.get(id)![0]
  const cases = { 'market-plus-excluded': [original, syntheticSale(original.date, 1, false)], 'exact-copies': [original, { ...original }, { ...original }],
    'material-conflict': [original, { ...original, docType: 'UNIT DEED' }], 'repeat-sales': [original, syntheticSale('2025-10-01', 270000)] }
  d.salesByPid = new Map([[id, cases[kind as keyof typeof cases]]])
  const a = selectTargets(d, SYNTHETIC_CONFIG, [2025])
  const reverse = { ...d, salesByPid: new Map([[id, [...d.salesByPid.get(id)!].reverse()]]) }
  expect(selectTargets(reverse, SYNTHETIC_CONFIG, [2025])).toEqual(a)
  expect(a.targets.length).toBe(kind === 'material-conflict' ? 0 : kind === 'repeat-sales' ? 2 : 1)
  expect(a.targets.length + Object.values(a.exclusions).reduce((x, y) => x + y, 0)).toBe(a.rawTransactions)
  if (kind === 'market-plus-excluded') expect(a.exclusions).toEqual({ 'not-arms-length': 1 })
  if (kind === 'exact-copies') expect(a.exclusions['duplicate-target']).toBe(2)
  if (kind === 'material-conflict') expect(a.screeningReasons['conflicting-transaction']).toBe(2)
})
it('lock mutations: analytical helper, tuning, contracts, loader, integrity, adapter, new module, config and package lock all invalidate', async () => {
  const { d, paths } = await project(), before = await sourceSnapshot(d), expected = identity(before), lock = assessmentLock(expected.signature, expected.identities)
  for (const file of paths) {
    const p = join(d, file), original = await readFile(p, 'utf8'); await writeFile(p, original + '\n')
    const next = identity(await sourceSnapshot(d))
    expect(() => verifyLock(lock, next.signature, next.identities), file).toThrow('does not match')
    await writeFile(p, original)
  }
  expect(() => verifyLock(lock, expected.signature, expected.identities)).not.toThrow()
})
it('source closure includes ignored literal-import dependencies and newly added source paths', async () => {
  const { d } = await project()
  await put(d, '.gitignore', 'ignored/\n'); await put(d, 'ignored/helper.ts', 'export const value = 1')
  await put(d, 'evals/valuation/run.ts', "export { value } from '../../ignored/helper'")
  const a = await sourceSnapshot(d); expect(a.hashes['ignored/helper.ts']).toBeDefined()
  await put(d, 'ignored/helper.ts', 'export const value = 2'); expect((await sourceSnapshot(d)).codeSha256).not.toBe(a.codeSha256)
  await put(d, 'another/future-logic.ts', 'export const x = 1'); expect((await sourceSnapshot(d)).hashes['another/future-logic.ts']).toBeDefined()
})
it('external static adapter dependency closure is bound, including runtime JS beside declarations', async () => {
  const { d } = await project(), external = await temp(), entry = join(external, 'adapter.mjs')
  await put(external, 'adapter.mjs', "export { value } from './helper.mjs'")
  await put(external, 'helper.mjs', 'export const value = 1'); await put(external, 'helper.d.mts', 'export const value: number')
  const a = identity(await sourceSnapshot(d, entry)), lock = assessmentLock(a.signature, a.identities)
  await put(external, 'helper.mjs', 'export const value = 2')
  const b = identity(await sourceSnapshot(d, entry)); expect(() => verifyLock(lock, b.signature, b.identities)).toThrow('does not match')
  await put(external, 'adapter.mjs', 'const name = "./helper.mjs"; export const value = import(name)')
  await expect(sourceSnapshot(d, entry)).rejects.toThrow('statically declared')
})
it('legacy locks cannot be represented as the new benchmark generation', () => {
  expect(() => verifyLock({ version: 1, phase: 'development', signature: 'x' }, 'x')).toThrow('does not match')
})
it('every assessment invocation, including rejected locks, records config and an outcome', async () => {
  const d = await temp(), cfg = join(d, 'config.json'), log = join(d, 'attempts.jsonl'), dev = join(d, 'dev')
  await writeFile(cfg, JSON.stringify(SYNTHETIC_CONFIG)); const args = ['--synthetic', '--config', cfg]
  await runCli([...args, '--phase', 'development', '--out', dev])
  await runCli([...args, '--phase', 'assessment', '--lock', join(dev, 'assessment-lock.json'), '--audit-log', log, '--out', join(d, 'good')])
  await expect(runCli([...args, '--phase', 'assessment', '--lock', join(d, 'missing'), '--audit-log', log, '--out', join(d, 'bad')])).rejects.toThrow()
  const events = (await readFile(log, 'utf8')).trim().split('\n').map(s => JSON.parse(s))
  const ids = [...new Set(events.map(e => e.invocationId))]; expect(ids).toHaveLength(2)
  for (const id of ids) { const sequence = events.filter(e => e.invocationId === id); expect(sequence[0].event).toBe('started'); expect(sequence.some(e => e.event === 'prepared' && e.config.assessmentYears[0] === 2025 && e.identities.codeSha256)).toBe(true) }
  expect(events.filter(e => e.event === 'completed')).toHaveLength(1); expect(events.filter(e => e.event === 'failed')).toHaveLength(1)
})
it('descriptive coverage invokes no method and writes no assessment lock or valuation metrics', async () => {
  const d = await temp(), cfg = join(d, 'config.json'), method = join(d, 'never.mjs'), out = join(d, 'coverage')
  await writeFile(cfg, JSON.stringify(SYNTHETIC_CONFIG)); await writeFile(method, 'throw new Error("Estimator module must not execute")')
  await runCli(['--synthetic', '--config', cfg, '--phase', 'development', '--methods', method, '--describe-coverage', '--out', out])
  const r = JSON.parse(await readFile(join(out, 'coverage.json'), 'utf8')); expect(r.descriptiveOnly).toBe(true); expect(r.classYearInventory).toHaveLength(3)
  expect('methods' in r).toBe(false); await expect(readFile(join(out, 'assessment-lock.json'))).rejects.toThrow()
})
