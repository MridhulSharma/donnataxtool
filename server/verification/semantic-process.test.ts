/**
 * C-03: a provider Promise the critic refuses must not end the process (Codex review of C-03 at 8ac0a99).
 *
 * The critic refuses a provider answer that is not an untouched native Promise, and never awaits it. Before the
 * correction, a refused Promise that rejected (an ordinary rejected Promise carrying an annotation such as `traceId`)
 * stayed unobserved, and Node ended the process with an unhandled rejection after the critic had returned.
 *
 * Vitest installs its own unhandled-rejection handling, so each case here runs the critic in a separate, plain Node
 * process: the critic is bundled once with Vite into a temporary directory, and every scenario runs twice, under
 * Node's default mode and under `--unhandled-rejections=strict`. Every scenario also records any provider code the
 * critic ran while refusing (a `then`, a getter, a proxy trap, a species), which must be none.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDeterministicVerifier } from './deterministic'
import { ALL_EVIDENCE, F14_CASE, said } from './testkit'

/** The child: runs one named provider scenario through the bundled critic and prints what happened. */
const CHILD = String.raw`
import { readFileSync } from 'node:fs'
import { createSemanticCritic } from './semantic.mjs'

const { claims, deterministicResult, evidence, caseState } = JSON.parse(readFileSync(new URL('./input.json', import.meta.url), 'utf8'))
const byId = new Map(evidence.map((e) => [e.evidenceId, e]))
const store = { get: (id) => byId.get(id) }
const ran = []
const pass = (rs) => ({ verdicts: rs.map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) })
const outage = () => new Error('mock provider outage')
const annotated = (p) => Object.assign(p, { traceId: 'ordinary-annotation' })

const scenarios = {
  'valid': (rs) => Promise.resolve(pass(rs)),
  'rejected': () => Promise.reject(outage()),
  'rejected-annotated': () => annotated(Promise.reject(outage())),
  'fulfilled-annotated': (rs) => annotated(Promise.resolve(pass(rs))),
  'rejected-own-then-catch': () => {
    const p = Promise.reject(outage())
    p.then = function (...a) { ran.push('own then'); return Promise.prototype.then.apply(this, a) }
    p.catch = function (...a) { ran.push('own catch'); return Promise.prototype.catch.apply(this, a) }
    return p
  },
  'thenable': (rs) => ({ then(resolve) { ran.push('thenable then'); resolve(pass(rs)) } }),
  'proxy': (rs) => new Proxy(Promise.resolve(pass(rs)), Object.fromEntries(
    ['get', 'getOwnPropertyDescriptor', 'getPrototypeOf', 'ownKeys', 'has'].map((trap) => [trap, (...a) => { ran.push('proxy ' + trap); return Reflect[trap](...a) }]),
  )),
  'fulfilled-constructor-accessor': (rs) => Object.defineProperty(Promise.resolve(pass(rs)), 'constructor', { get() { ran.push('constructor getter'); return Promise } }),
  'fulfilled-custom-species': (rs) => {
    class Traced extends Promise { static get [Symbol.species]() { ran.push('species getter'); return Promise } }
    return Object.defineProperty(Promise.resolve(pass(rs)), 'constructor', { value: Traced })
  },
  'rejected-constructor-accessor': () => Object.defineProperty(Promise.reject(outage()), 'constructor', { get() { ran.push('constructor getter'); return Promise } }),
}

const provider = { version: 'mock-process', review: (rs) => scenarios[process.argv[2]](rs) }
const result = await createSemanticCritic({ provider, timeoutMs: 1000 })({ claims, deterministicResult, store, caseState })
console.log('RESULT ' + JSON.stringify({ result, ran }))
// Give an unobserved rejection every chance to end the process before it reports that it lived on.
await new Promise((resolve) => setTimeout(resolve, 50))
console.log('SURVIVED')
`

const UNAVAILABLE = { status: 'unavailable', criticVersion: null, findings: [] }
const MODES: Record<string, string[]> = { default: [], strict: ['--unhandled-rejections=strict'] }

let dir = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'donna-c03-process-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    root: fileURLToPath(new URL('../../', import.meta.url)),
    build: {
      ssr: fileURLToPath(new URL('./semantic.ts', import.meta.url)),
      outDir: dir,
      emptyOutDir: false,
      minify: false,
      rollupOptions: { output: { format: 'es', entryFileNames: 'semantic.mjs' } },
    },
    ssr: { noExternal: true },
  })
  const claims = [said('clm_f14_position', 'The assessment is above the estimated range.')]
  const store = { get: (id: string) => ALL_EVIDENCE.find((e) => e.evidenceId === id) }
  const verify = createDeterministicVerifier({ newVerificationId: () => 'ver_c03process001', now: () => '2026-12-02T15:00:00-05:00' })
  const deterministicResult = verify({ claims, store, caseState: F14_CASE })
  writeFileSync(join(dir, 'input.json'), JSON.stringify({ claims, deterministicResult, evidence: ALL_EVIDENCE, caseState: F14_CASE }))
  writeFileSync(join(dir, 'child.mjs'), CHILD)
}, 120_000)

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function run(scenario: string, flags: string[]) {
  const r = spawnSync(process.execPath, [...flags, join(dir, 'child.mjs'), scenario], { encoding: 'utf8', timeout: 20_000 })
  const line = r.stdout.split('\n').find((l) => l.startsWith('RESULT '))
  const report = line ? (JSON.parse(line.slice('RESULT '.length)) as { result: unknown; ran: string[] }) : null
  return { exit: r.status, stderr: r.stderr, survived: r.stdout.includes('SURVIVED'), report }
}

describe.each(Object.entries(MODES))('C-03 refused provider Promises in a plain Node process (%s mode)', (_, flags) => {
  it('the reported defect: a rejected native Promise with an ordinary annotation → unavailable, exit 0, no unhandled rejection', () => {
    const r = run('rejected-annotated', flags)
    expect(r.report).toEqual({ result: UNAVAILABLE, ran: [] })
    expect(r.stderr).toBe('')
    expect(r.survived).toBe(true)
    expect(r.exit).toBe(0)
  })

  it.each([
    ['an ordinary rejected native Promise (accepted, awaited, rejected)', 'rejected'],
    ['a fulfilled native Promise with an annotation (refused, even though its answer would pass)', 'fulfilled-annotated'],
    ['a rejected Promise with its own then and catch (observed with the intrinsic then; its own methods never run)', 'rejected-own-then-catch'],
    ['a thenable that is not a Promise (never called)', 'thenable'],
    ['a proxy around a Promise (no trap runs)', 'proxy'],
    ['a Promise whose constructor is an accessor (the getter never runs)', 'fulfilled-constructor-accessor'],
    ['a Promise whose constructor has its own species (the species never runs)', 'fulfilled-custom-species'],
  ])('%s → unavailable, no provider code run, exit 0', (_, scenario) => {
    const r = run(scenario, flags)
    expect(r.report).toEqual({ result: UNAVAILABLE, ran: [] })
    expect(r.stderr).toBe('')
    expect(r.survived).toBe(true)
    expect(r.exit).toBe(0)
  })

  it('a valid provider answer still passes, with its version', () => {
    const r = run('valid', flags)
    expect(r.report?.ran).toEqual([])
    expect(r.report?.result).toMatchObject({ status: 'pass', criticVersion: 'c03-0.2.0+mock-process' })
    expect(r.exit).toBe(0)
  })

  it('the boundary: a rejected Promise whose constructor is an accessor is refused but not observed, because observing it would run the getter', () => {
    // Documented limit, not a goal: the critic still answers unavailable and runs none of the provider's code, but the
    // provider's own unhandled rejection is left to the process, as it would be for any code that drops a Promise.
    const r = run('rejected-constructor-accessor', flags)
    expect(r.report).toEqual({ result: UNAVAILABLE, ran: [] })
    expect(r.survived).toBe(false)
    expect(r.exit).not.toBe(0)
  })
})
