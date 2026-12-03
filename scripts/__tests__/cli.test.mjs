/**
 * The `npm run data` command end to end, in a throwaway workspace with a copy
 * of scripts/ and a synthetic source. Every failed run must leave the
 * previous generation exactly as it was.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ownerStatus, recoverInterrupted, workPaths } from '../lib/publish.mjs'
import { makeDb, tenParcels } from './synthetic.mjs'

const scripts = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FILES = ['parcels.json', 'sales.json', 'details.json', 'manifest.json']

let w
let data
let source
beforeEach(() => {
  w = mkdtempSync(join(tmpdir(), 'donna-cli-test-'))
  cpSync(scripts, join(w, 'scripts'), { recursive: true, filter: (p) => !p.includes('__tests__') })
  data = join(w, 'src/data')
  mkdirSync(data, { recursive: true })
  source = join(w, 'source.db')
  const seed = makeDb({ parcels: tenParcels() })
  seed.exec(`VACUUM INTO '${source}'`)
  seed.close()
})
afterEach(() => {
  for (const f of FILES) if (existsSync(join(data, f))) chmodSync(join(data, f), 0o644)
  rmSync(w, { recursive: true, force: true })
})

const run = (...args) =>
  spawnSync(process.execPath, [join(w, 'scripts/extract.mjs'), '--db', source, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
  })
const snapshot = () => Object.fromEntries(FILES.map((f) => [f, readFileSync(join(data, f), 'utf8')]))
const mutate = (sql) => {
  const db = new DatabaseSync(source)
  db.exec(sql)
  db.close()
}
function publishFirst() {
  const r = run()
  expect(r.status, r.stderr).toBe(0)
  return snapshot()
}

describe('the command', () => {
  it('publishes a complete generation and re-checks it read-only', () => {
    const before = publishFirst()
    expect(existsSync(workPaths(data).work)).toBe(false)
    const check = run('--check')
    expect(check.status, check.stderr).toBe(0)
    expect(snapshot()).toEqual(before)
  })

  it('refuses a WAL-dependent source and leaves the previous generation intact', () => {
    const before = publishFirst()
    const writer = new DatabaseSync(source)
    try {
      writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE)')
      writer.exec('UPDATE parcel SET gross_tax = 1')
      const r = run('--accept-new-source')
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(/non-empty -wal/)
      expect(snapshot()).toEqual(before)
    } finally {
      writer.close()
    }
  })

  it('refuses an unsafe assessed value, publishing nothing', () => {
    mutate('UPDATE parcel SET total_value = 1e20; UPDATE assessment_history SET assessed_value = 1e20 WHERE fiscal_year = 2026')
    const r = run()
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/parcels.assessed-value/)
    expect(FILES.some((f) => existsSync(join(data, f)))).toBe(false)
  })

  it('refuses prose in a permit work type, leaving the previous generation intact', () => {
    const before = publishFirst()
    mutate("INSERT INTO permit (parcel_id, issued_date, worktype) VALUES ('9900000001', '2024-01-01', 'Kitchen remodel')")
    const r = run('--accept-new-source')
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/details.permit-work-type/)
    expect(snapshot()).toEqual(before)
  })

  it('refuses when a live file cannot be replaced, without mixing generations', () => {
    const before = publishFirst()
    mutate("UPDATE parcel SET gross_tax = 1 WHERE pid = '9900000001'")
    chmodSync(join(data, 'sales.json'), 0o444)
    const r = run('--accept-new-source')
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/EACCES/)
    expect(snapshot()).toEqual(before)
    expect(existsSync(workPaths(data).work)).toBe(false)
  })

  it('recovers an interrupted publication before doing anything else; --check will not', () => {
    const before = publishFirst()
    // What a crash mid-replacement leaves: a journal, a backup, a mixed generation.
    const p = workPaths(data)
    mkdirSync(p.staged, { recursive: true })
    mkdirSync(p.backup)
    for (const f of FILES) writeFileSync(join(p.backup, f), before[f])
    writeFileSync(p.journal, JSON.stringify({ state: 'replacing', files: FILES, existed: FILES }))
    writeFileSync(join(data, 'parcels.json'), '{"torn":true}')

    const check = run('--check')
    expect(check.status).toBe(1)
    expect(check.stderr).toMatch(/interrupted publication/)
    expect(readFileSync(join(data, 'parcels.json'), 'utf8')).toBe('{"torn":true}')

    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/previous dataset was restored/)
    const after = snapshot()
    for (const f of FILES.slice(0, 3)) expect(after[f]).toBe(before[f])
    expect(existsSync(p.work)).toBe(false)
  })

  it('cleans up its source snapshot, whether it publishes or refuses', () => {
    // A private temporary directory, so no other test's files can interfere.
    const tmp = join(w, 'tmp')
    mkdirSync(tmp)
    const env = { ...process.env, TMPDIR: tmp }
    const runIn = (...args) =>
      spawnSync(process.execPath, [join(w, 'scripts/extract.mjs'), '--db', source, ...args], {
        encoding: 'utf8',
        env,
      })
    expect(runIn().status).toBe(0)
    expect(readdirSync(tmp)).toEqual([])
    mutate("INSERT INTO assessment_history (pid, fiscal_year, assessed_value) VALUES ('9900000001', NULL, 1)")
    expect(runIn('--accept-new-source').status).toBe(1)
    expect(readdirSync(tmp)).toEqual([])
  })

  /**
   * Start a separate publisher process that holds src/data/.publish/ and stops
   * just before replacing sales.json, until `release` appears.
   */
  async function startHeldPublisher() {
    const script = join(w, 'held-publisher.mjs')
    writeFileSync(
      script,
      `import { publishDataset } from ${JSON.stringify(join(w, 'scripts/lib/publish.mjs'))}
import { existsSync, writeFileSync } from 'node:fs'
const w = ${JSON.stringify(w)}
const files = Object.fromEntries(${JSON.stringify(FILES)}.map((n) => [n, 'child:' + n]))
publishDataset(w + '/src/data', files, { hooks: { beforeStep(step, name) {
  if (step === 'replace' && name === 'sales.json') {
    writeFileSync(w + '/held', String(process.pid))
    while (!existsSync(w + '/release')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  }
} } })
`,
    )
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (d) => (stderr += d))
    const exited = new Promise((done) => child.on('exit', (code, signal) => done({ code, signal, stderr })))
    const until = Date.now() + 10_000
    while (!existsSync(join(w, 'held')) && Date.now() < until) await new Promise((r) => setTimeout(r, 10))
    expect(existsSync(join(w, 'held'))).toBe(true)
    return { child, exited }
  }
  const workState = () => {
    const p = workPaths(data)
    return {
      files: (spawnSync('find', [p.work, '-type', 'f'], { encoding: 'utf8' }).stdout || '').split('\n').sort(),
      journal: readFileSync(p.journal, 'utf8'),
      owner: readFileSync(p.owner, 'utf8'),
    }
  }

  it('refuses an overlapping extraction while another publisher runs, which then completes', async () => {
    publishFirst()
    mutate("UPDATE parcel SET gross_tax = 1 WHERE pid = '9900000001'")
    const { exited } = await startHeldPublisher()
    try {
      const held = workState()
      expect(ownerStatus(data).status).toBe('active')

      const second = run('--accept-new-source')
      expect(second.status).toBe(1)
      expect(second.stderr).toMatch(/Another publication or recovery is running/)
      const check = run('--check')
      expect(check.status).toBe(1)
      expect(check.stderr).toMatch(/A publication or recovery is running/)
      // Neither touched the active publisher's staging, backups, journal or owner record.
      expect(workState()).toEqual(held)
    } finally {
      writeFileSync(join(w, 'release'), '1')
    }
    const first = await exited
    expect(first.code, first.stderr).toBe(0)
    for (const f of FILES) expect(readFileSync(join(data, f), 'utf8')).toBe(`child:${f}`)
    expect(existsSync(workPaths(data).work)).toBe(false)
  }, 30_000)

  it('recovers once an interrupted publisher has stopped, then extracts normally', async () => {
    const before = publishFirst()
    const { child, exited } = await startHeldPublisher()
    child.kill('SIGKILL')
    const ended = await exited
    expect(ended.signal).toBe('SIGKILL')
    // parcels.json was replaced before the process died: a mixed generation.
    expect(readFileSync(join(data, 'parcels.json'), 'utf8')).toBe('child:parcels.json')
    expect(ownerStatus(data).status).toBe('stopped')

    const r = run()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toMatch(/previous dataset was restored/)
    const after = snapshot()
    for (const f of FILES.slice(0, 3)) expect(after[f]).toBe(before[f])
    expect(existsSync(workPaths(data).work)).toBe(false)
    expect(recoverInterrupted(data)).toEqual({ action: 'none' })
  }, 30_000)

  it('removes its snapshot directory when writing the snapshot fails, publishing nothing', () => {
    const before = publishFirst()
    const tmp = join(w, 'tmp')
    mkdirSync(tmp)
    // Make the write of the private source copy fail as a full disk would.
    const preload = join(w, 'fail-snapshot-write.mjs')
    writeFileSync(
      preload,
      `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const write = fs.writeFileSync
fs.writeFileSync = (path, ...rest) => {
  if (String(path).includes('donna-source-')) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
  return write(path, ...rest)
}
syncBuiltinESMExports()
`,
    )
    const r = spawnSync(
      process.execPath,
      ['--import', preload, join(w, 'scripts/extract.mjs'), '--db', source],
      { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } },
    )
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/Could not write the private source snapshot \(ENOSPC\)/)
    expect(readdirSync(tmp)).toEqual([])
    expect(snapshot()).toEqual(before)
  })

  /** Run `body` (an ES module) in its own process; resolves with its exit and output. */
  function launch(name, body) {
    const script = join(w, `${name}.mjs`)
    writeFileSync(
      script,
      `import { publishDataset, recoverInterrupted } from ${JSON.stringify(join(w, 'scripts/lib/publish.mjs'))}
import { existsSync, writeFileSync } from 'node:fs'
const w = ${JSON.stringify(w)}
const data = w + '/src/data'
const pauseUntil = (file) => { while (!existsSync(w + '/' + file)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10) }
${body}
`,
    )
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    child.stdout.on('data', (d) => (log += d))
    child.stderr.on('data', (d) => (log += d))
    return new Promise((done) => child.on('exit', (code) => done({ code, log })))
  }
  const until = async (test, ms = 10_000) => {
    const end = Date.now() + ms
    while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
    return test()
  }
  /** Everything in the work state and the owner record. */
  const fullState = () => {
    const out = {}
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) walk(f)
        else out[f] = readFileSync(f, 'utf8')
      }
    }
    walk(data)
    return out
  }
  /** A publisher killed mid-replacement: a real interrupted state with a stale owner. */
  async function interruptedPublication() {
    const before = publishFirst()
    const { child, exited } = await startHeldPublisher()
    child.kill('SIGKILL')
    await exited
    expect(ownerStatus(data).status).toBe('stopped')
    expect(readFileSync(join(data, 'parcels.json'), 'utf8')).toBe('child:parcels.json')
    return before
  }

  it('a recovery keeps ownership through clean-up: a second recovery and a new publisher are refused', async () => {
    const before = await interruptedPublication()
    // Recovery A restores the previous generation, then pauses before its clean-up.
    const a = launch(
      'recovery-a',
      `const r = recoverInterrupted(data, { hooks: { beforeStep(step) {
         if (step === 'release') { writeFileSync(w + '/a-paused', '1'); pauseUntil('a-resume') } } } })
       console.log(JSON.stringify(r))`,
    )
    try {
      expect(await until(() => existsSync(join(w, 'a-paused')))).toBe(true)
      expect(ownerStatus(data).status).toBe('active')
      expect(JSON.parse(readFileSync(workPaths(data).journal, 'utf8')).state).toBe('restored')
      const held = fullState()

      // Recovery B and Publisher C (the reported sequence) are both refused.
      const b = await launch('recovery-b', 'recoverInterrupted(data)')
      expect(b.code).not.toBe(0)
      expect(b.log).toMatch(/Another publication or recovery is running/)
      const c = await launch(
        'publisher-c',
        "publishDataset(data, Object.fromEntries(['parcels.json','sales.json','details.json','manifest.json'].map((n) => [n, 'c:' + n])))",
      )
      expect(c.code).not.toBe(0)
      expect(c.log).toMatch(/Another publication or recovery is running/)
      const cli = run()
      expect(cli.status).toBe(1)
      expect(cli.stderr).toMatch(/Another publication or recovery is running/)
      expect(fullState()).toEqual(held) // nothing of A's was touched
    } finally {
      writeFileSync(join(w, 'a-resume'), '1')
    }
    const ended = await a
    expect(ended.code, ended.log).toBe(0)
    expect(JSON.parse(ended.log)).toEqual({ action: 'restored-previous' })
    for (const f of FILES.slice(0, 3)) expect(readFileSync(join(data, f), 'utf8')).toBe(before[f])
    expect(existsSync(workPaths(data).work)).toBe(false)
    expect(ownerStatus(data).status).toBe('none')

    // Only now can a new publisher start, and nothing of A's can reach it.
    const c = await launch(
      'publisher-c-again',
      "publishDataset(data, Object.fromEntries(['parcels.json','sales.json','details.json','manifest.json'].map((n) => [n, 'c:' + n])))",
    )
    expect(c.code, c.log).toBe(0)
    for (const f of FILES) expect(readFileSync(join(data, f), 'utf8')).toBe(`c:${f}`)
  }, 60_000)

  it('two simultaneous recoveries of the same interrupted state: exactly one owns it', async () => {
    const before = await interruptedPublication()
    const racer = (id) =>
      launch(
        `racer-${id}`,
        `pauseUntil('go')
         try {
           const r = recoverInterrupted(data, { hooks: { beforeStep(step) {
             if (step === 'release') { writeFileSync(w + '/won-${id}', '1'); pauseUntil('finish') } } } })
           console.log(JSON.stringify(r))
         } catch (err) { console.error(err.message); process.exitCode = 3 }`,
      )
    const racers = [racer(1), racer(2)]
    writeFileSync(join(w, 'go'), '1') // both start together
    let results
    try {
      expect(await until(() => existsSync(join(w, 'won-1')) || existsSync(join(w, 'won-2')))).toBe(true)
      const winner = existsSync(join(w, 'won-1')) ? 0 : 1
      const loser = await racers[1 - winner]
      expect(loser.code).toBe(3)
      expect(loser.log).toMatch(/Another publication or recovery is running/)
      expect(existsSync(join(w, `won-${2 - winner}`))).toBe(false)
      expect(ownerStatus(data).status).toBe('active')
    } finally {
      writeFileSync(join(w, 'finish'), '1')
      results = await Promise.all(racers)
    }
    const won = results.filter((r) => r.code === 0)
    expect(won).toHaveLength(1)
    expect(JSON.parse(won[0].log)).toEqual({ action: 'restored-previous' })
    for (const f of FILES.slice(0, 3)) expect(readFileSync(join(data, f), 'utf8')).toBe(before[f])
    expect(existsSync(workPaths(data).work)).toBe(false)
    expect(ownerStatus(data).status).toBe('none')
    expect(readdirSync(data).filter((f) => !FILES.includes(f))).toEqual([])
  }, 60_000)
})
