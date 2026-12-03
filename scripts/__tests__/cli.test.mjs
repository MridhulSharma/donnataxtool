/**
 * The `npm run data` command end to end, in a throwaway workspace with a copy
 * of scripts/ and a synthetic source. Every failed run must leave the
 * previous generation exactly as it was.
 */
import { spawnSync } from 'node:child_process'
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
import { workPaths } from '../lib/publish.mjs'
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
})
