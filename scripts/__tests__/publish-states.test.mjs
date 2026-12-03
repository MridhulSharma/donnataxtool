/**
 * Publication journal states, the terminal `committed` and `restored`
 * states, interrupted clean-up and exclusive ownership (B1, rounds 3 and 4).
 * Each test checks that src/data ends in exactly one complete generation and
 * that nothing is changed while another operation may still be running.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OWNER_FILE, PublishError, ownerStatus, publishDataset, recoverInterrupted, workPaths } from '../lib/publish.mjs'

const NAMES = ['parcels.json', 'sales.json', 'details.json', 'manifest.json']
const generation = (tag) => Object.fromEntries(NAMES.map((n) => [n, `${tag}:${n}`]))
const OLD = generation('old')
const NEW = generation('new')

let out
beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'donna-publish-state-'))
  for (const [n, v] of Object.entries(OLD)) writeFileSync(join(out, n), v)
})
afterEach(() => rmSync(out, { recursive: true, force: true }))

const live = () => {
  const tags = NAMES.map((n) => readFileSync(join(out, n), 'utf8').split(':')[0])
  return tags.every((t) => t === tags[0]) ? tags[0] : `MIXED ${tags.join(',')}`
}
const journalState = () => JSON.parse(readFileSync(workPaths(out).journal, 'utf8')).state
const backups = () => readdirSync(workPaths(out).backup).filter((n) => !n.endsWith('.restore')).length
/** Everything in the work state and the owner record, to prove nothing was touched. */
const stateOf = () => {
  const p = workPaths(out)
  const files = {}
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name)
      if (e.isDirectory()) walk(f)
      else files[f] = readFileSync(f, 'utf8')
    }
  }
  if (existsSync(p.work)) walk(p.work)
  if (existsSync(p.owner)) files[p.owner] = readFileSync(p.owner, 'utf8')
  return { files, live: live() }
}
const interruptAt = (target, observe) => ({
  hooks: {
    beforeStep(step, name) {
      if (step === target) {
        observe?.(name)
        throw Object.assign(new Error(`interrupted at ${step}`), { code: 'EINTR' })
      }
    },
  },
})

/** A process id that existed and has exited. */
function deadPid() {
  return spawnSync(process.execPath, ['-e', '']).pid
}

/** Lay out a .publish/ as a crashed publisher would leave it, with an owner record. */
function layout({ state, replaced = 0, owner, backup = true }) {
  const p = workPaths(out)
  mkdirSync(p.staged, { recursive: true })
  mkdirSync(p.backup)
  if (backup) for (const n of NAMES) writeFileSync(join(p.backup, n), OLD[n])
  writeFileSync(p.journal, JSON.stringify({ state, files: NAMES, existed: NAMES }))
  if (owner !== undefined) writeFileSync(p.owner, typeof owner === 'string' ? owner : JSON.stringify(owner))
  for (const n of NAMES.slice(0, replaced)) writeFileSync(join(out, n), NEW[n])
  return p
}

describe('journal states during a publication', () => {
  it('is `replacing` while files are replaced, and `committed` before the backups are removed', () => {
    const seen = []
    publishDataset(out, NEW, {
      hooks: {
        beforeStep(step) {
          if (step === 'replace' || step === 'release') {
            seen.push([step, journalState(), readdirSync(workPaths(out).backup).length])
          }
        },
      },
    })
    expect(seen[0]).toEqual(['replace', 'replacing', 4])
    expect(seen.at(-1)).toEqual(['release', 'committed', 4])
    expect(live()).toBe('new')
    expect(existsSync(workPaths(out).work)).toBe(false)
  })

  it('restores the previous generation when verifying the new one fails', () => {
    expect(() => publishDataset(out, NEW, interruptAt('verify'))).toThrow(/previous dataset was restored/)
    expect(live()).toBe('old')
    expect(existsSync(workPaths(out).work)).toBe(false)
  })

  it('restores the previous generation when the live set does not validate', () => {
    let calls = 0
    const validate = () => (++calls === 2 ? ['manifest.artifact-digest'] : [])
    expect(() => publishDataset(out, NEW, { validate })).toThrow(/previous dataset was restored/)
    expect(live()).toBe('old')
  })
})

describe('interrupted clean-up after commit', () => {
  it('keeps the new generation and reports it as committed', () => {
    let err
    try {
      publishDataset(out, NEW, interruptAt('release'))
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(PublishError)
    expect(err.committed).toBe(true)
    expect(err.message).toMatch(/new dataset is published/)
    expect(live()).toBe('new')
    expect(journalState()).toBe('committed')
  })

  it('is finished by recovery, which keeps the new generation', () => {
    expect(() => publishDataset(out, NEW, interruptAt('release'))).toThrow(PublishError)
    expect(recoverInterrupted(out)).toEqual({ action: 'completed-cleanup' })
    expect(live()).toBe('new')
    expect(existsSync(workPaths(out).work)).toBe(false)
  })

  it('does not block the next publication once recovered', () => {
    expect(() => publishDataset(out, NEW, interruptAt('release'))).toThrow(PublishError)
    expect(() => publishDataset(out, OLD)).toThrow(/interrupted/)
    recoverInterrupted(out)
    publishDataset(out, OLD)
    expect(live()).toBe('old')
  })

  it('keeps the new generation even when clean-up had already removed some backups', () => {
    const p = layout({ state: 'committed', replaced: 4, owner: { pid: deadPid(), host: hostname(), token: 't' } })
    rmSync(join(p.backup, 'parcels.json'))
    rmSync(join(p.backup, 'sales.json'))
    expect(recoverInterrupted(out)).toEqual({ action: 'completed-cleanup' })
    expect(live()).toBe('new')
  })
})

describe('the terminal `restored` state', () => {
  const stopped = () => ({ pid: deadPid(), host: hostname(), token: 't' })
  const observeCleanup = (seen) => ({
    beforeStep(step) {
      if (step === 'release') seen.push([journalState(), backups(), live()])
    },
  })

  it('a rollback records `restored` after verifying the restore, before any backup is removed', () => {
    const seen = []
    const hooks = {
      beforeStep(step, name) {
        observeCleanup(seen).beforeStep(step)
        if (step === 'replace' && name === 'details.json') throw new Error('disk full')
      },
    }
    expect(() => publishDataset(out, NEW, { hooks })).toThrow(/previous dataset was restored/)
    expect(seen).toEqual([['restored', 4, 'old']])
    expect(existsSync(workPaths(out).work)).toBe(false)
  })

  it('recovery records `restored` the same way, before any backup is removed', () => {
    layout({ state: 'replacing', replaced: 3, owner: stopped() })
    const seen = []
    expect(recoverInterrupted(out, { hooks: observeCleanup(seen) })).toEqual({ action: 'restored-previous' })
    expect(seen).toEqual([['restored', 4, 'old']])
  })

  it('stays `replacing` (retryable) when the restored files cannot be verified', () => {
    layout({ state: 'replacing', replaced: 2, owner: stopped() })
    const fail = { beforeStep: (step) => { if (step === 'verify-restore') throw new Error('read error') } }
    expect(() => recoverInterrupted(out, { hooks: fail })).toThrow(/read error/)
    expect(journalState()).toBe('replacing')
    expect(backups()).toBe(4)
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
  })

  it('a rollback whose clean-up is interrupted leaves `restored`, finished by the next run', () => {
    const hooks = {
      beforeStep(step, name) {
        if (step === 'replace' && name === 'sales.json') throw new Error('disk full')
        if (step === 'release') throw Object.assign(new Error('cut'), { code: 'EIO' })
      },
    }
    expect(() => publishDataset(out, NEW, { hooks })).toThrow(/previous dataset was restored, but clean-up/)
    expect(live()).toBe('old')
    expect(journalState()).toBe('restored')
    expect(ownerStatus(out).status).toBe('none') // ownership was released all the same
    expect(recoverInterrupted(out)).toEqual({ action: 'cleaned-restored' })
    expect(live()).toBe('old')
    expect(existsSync(workPaths(out).work)).toBe(false)
  })

  it('a recovery whose clean-up is interrupted leaves `restored`, not `replacing`', () => {
    layout({ state: 'replacing', replaced: 2, owner: stopped() })
    const cut = { beforeStep: (step) => { if (step === 'release') throw new Error('cut') } }
    expect(() => recoverInterrupted(out, { hooks: cut })).toThrow(/cut/)
    expect(journalState()).toBe('restored')
    expect(recoverInterrupted(out)).toEqual({ action: 'cleaned-restored' })
    expect(live()).toBe('old')
  })
})

describe('recovery by state', () => {
  const stopped = () => ({ pid: deadPid(), host: hostname(), token: 't' })

  it('`replacing` restores the previous generation', () => {
    layout({ state: 'replacing', replaced: 2, owner: stopped() })
    expect(live()).toMatch(/^MIXED/)
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
  })

  it('`replacing` stays retryable when a backup cannot be read yet', () => {
    const p = layout({ state: 'replacing', replaced: 2, owner: stopped() })
    const saved = readFileSync(join(p.backup, 'sales.json'))
    rmSync(join(p.backup, 'sales.json'))
    expect(() => recoverInterrupted(out)).toThrow()
    expect(journalState()).toBe('replacing')
    writeFileSync(join(p.backup, 'sales.json'), saved)
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
  })

  it('`restored` keeps the previous generation and finishes clean-up, even with backups gone', () => {
    const p = layout({ state: 'restored', owner: stopped() })
    rmSync(join(p.backup, 'parcels.json'))
    rmSync(p.journal.replace('journal.json', 'staged'), { recursive: true })
    expect(recoverInterrupted(out)).toEqual({ action: 'cleaned-restored' })
    expect(live()).toBe('old')
    expect(existsSync(p.work)).toBe(false)
  })

  it('no journal at all (removed by an interrupted clean-up) never restores from partial backups', () => {
    const p = layout({ state: 'committed', replaced: 4, owner: stopped() })
    rmSync(p.journal)
    rmSync(join(p.backup, 'sales.json'))
    expect(recoverInterrupted(out)).toEqual({ action: 'discarded-staging' })
    expect(live()).toBe('new')
  })

  it('a journal this code did not write is refused, not guessed at', () => {
    const p = layout({ state: 'replacing', replaced: 2, owner: stopped() })
    writeFileSync(p.journal, '{"state":"half-written')
    const before = stateOf()
    expect(() => recoverInterrupted(out)).toThrow(/not known to be safe/)
    const after = stateOf()
    delete before.files[p.owner] // the stale owner record was taken over, then released
    delete after.files[p.owner]
    expect(after).toEqual(before)
  })

  it('`staging` discards the staging and leaves the live files', () => {
    layout({ state: 'staging', owner: stopped() })
    expect(recoverInterrupted(out)).toEqual({ action: 'discarded-staging' })
    expect(live()).toBe('old')
  })
})

describe('ownership', () => {
  it('holds its owner record before .publish/ exists, and releases it after .publish/ is gone', () => {
    let owner
    publishDataset(out, NEW, {
      hooks: {
        beforeStep(step, name) {
          if (step === 'stage' && name === 'parcels.json') owner = ownerStatus(out)
        },
      },
    })
    expect(owner.status).toBe('stopped') // this process: synchronous, so not concurrently running
    expect(owner.owner).toMatchObject({ pid: process.pid, host: hostname() })
    expect(ownerStatus(out).status).toBe('none')
    expect(readdirSync(out).sort()).toEqual([...NAMES].sort())
  })

  it('leaves a publication owned by a live process alone', () => {
    // This test runner's parent: a process that is certainly alive, and not this one.
    const livePid = process.ppid
    layout({ state: 'replacing', replaced: 2, owner: { pid: livePid, host: hostname(), token: 't' } })
    const before = stateOf()
    expect(ownerStatus(out).status).toBe('active')
    expect(() => recoverInterrupted(out)).toThrow(/Another publication or recovery is running/)
    expect(() => publishDataset(out, NEW)).toThrow(/Another publication or recovery is running/)
    expect(stateOf()).toEqual(before)
    expect(journalState()).toBe('replacing')
  })

  it.each([
    ['an unreadable owner record', '{not json'],
    ['an owner on another host', { pid: 1, host: 'some-other-host', token: 't' }],
    ['a malformed owner record', { host: 'x' }],
  ])('refuses to recover %s, touching nothing', (_label, owner) => {
    layout({ state: 'replacing', replaced: 2, owner })
    const before = stateOf()
    expect(ownerStatus(out).status).toBe('uncertain')
    expect(() => recoverInterrupted(out)).toThrow(/not known to be safe/)
    expect(() => publishDataset(out, NEW)).toThrow(/not known to be safe/)
    expect(stateOf()).toEqual(before)
  })

  it('recovers once the owner process has exited', () => {
    layout({ state: 'replacing', replaced: 3, owner: { pid: deadPid(), host: hostname(), token: 't' } })
    expect(ownerStatus(out).status).toBe('stopped')
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
  })

  it('takes over a stale record only once: a second taker of the same record is refused', () => {
    const stale = { pid: deadPid(), host: hostname(), token: 'stale-token' }
    layout({ state: 'replacing', replaced: 2, owner: stale })
    // Another, live, process has already claimed the takeover of exactly this record.
    const marker = `${workPaths(out).owner}.takeover-stale-token`
    writeFileSync(marker, JSON.stringify({ pid: process.ppid, host: hostname(), token: 'taker' }))
    const before = stateOf()
    expect(() => recoverInterrupted(out)).toThrow(/taking over an interrupted operation/)
    expect(() => publishDataset(out, NEW)).toThrow(/taking over an interrupted operation/)
    expect(stateOf()).toEqual(before)
    expect(existsSync(marker)).toBe(true)
  })

  it('a takeover whose process died is uncertain: refused, for a person to resolve', () => {
    layout({ state: 'replacing', replaced: 2, owner: { pid: deadPid(), host: hostname(), token: 'stale-token' } })
    const marker = `${workPaths(out).owner}.takeover-stale-token`
    writeFileSync(marker, JSON.stringify({ pid: deadPid(), host: hostname(), token: 'taker' }))
    const before = stateOf()
    expect(() => recoverInterrupted(out)).toThrow(/earlier takeover was interrupted.*not known|not known.*earlier takeover was interrupted/)
    expect(stateOf()).toEqual(before)
    expect(existsSync(marker)).toBe(true)
  })

  it('an obsolete takeover decision cannot displace a later owner', () => {
    // A process judged record `old-token` stale, but before it acted the record
    // was replaced by a live owner. Its marker is for `old-token`, which the
    // record no longer carries, so nothing of the live owner is touched.
    layout({ state: 'replacing', replaced: 2, owner: { pid: process.ppid, host: hostname(), token: 'live-token' } })
    writeFileSync(`${workPaths(out).owner}.takeover-old-token`, JSON.stringify({ pid: deadPid(), host: hostname(), token: 'x' }))
    const before = stateOf()
    expect(() => recoverInterrupted(out)).toThrow(/Another publication or recovery is running/)
    expect(stateOf()).toEqual(before)
  })

  it('clears takeover markers and owner temporaries of exited processes once it owns src/data', () => {
    const marker = `${workPaths(out).owner}.takeover-gone`
    const deadTmp = join(out, `${OWNER_FILE}.${deadPid()}.abc.tmp`)
    const liveTmp = join(out, `${OWNER_FILE}.${process.ppid}.def.tmp`)
    writeFileSync(marker, '{}')
    writeFileSync(deadTmp, '{}')
    writeFileSync(liveTmp, '{}')
    publishDataset(out, NEW)
    expect(existsSync(marker)).toBe(false)
    expect(existsSync(deadTmp)).toBe(false)
    expect(existsSync(liveTmp)).toBe(true)
  })

  it('does not release an owner record that no longer names it', () => {
    expect(() =>
      publishDataset(out, NEW, {
        hooks: {
          beforeStep(step) {
            if (step === 'release') {
              writeFileSync(workPaths(out).owner, JSON.stringify({ pid: process.pid, host: hostname(), token: 'someone-else' }))
            }
          },
        },
      }),
    ).toThrow(/published, but ownership could not be released \(EOWNER\)/)
    expect(JSON.parse(readFileSync(workPaths(out).owner, 'utf8')).token).toBe('someone-else')
    expect(live()).toBe('new')
  })
})
