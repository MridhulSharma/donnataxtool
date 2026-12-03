/**
 * Publication journal states, terminal commit, interrupted clean-up and
 * ownership (B1, round 3). Each test checks that src/data ends in exactly
 * one generation and that recovery never touches a publication whose owner
 * may still be running.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PublishError, ownerStatus, publishDataset, recoverInterrupted, workPaths } from '../lib/publish.mjs'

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

  it('`staging` discards the staging and leaves the live files', () => {
    layout({ state: 'staging', owner: stopped() })
    expect(recoverInterrupted(out)).toEqual({ action: 'discarded-staging' })
    expect(live()).toBe('old')
  })
})

describe('ownership', () => {
  it('records its owner from the moment .publish/ exists', () => {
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
  })

  it('leaves a publication owned by a live process alone', () => {
    // This test runner's parent: a process that is certainly alive, and not this one.
    const livePid = process.ppid
    const p = layout({ state: 'replacing', replaced: 2, owner: { pid: livePid, host: hostname(), token: 't' } })
    const before = readdirSync(p.work).sort()
    expect(ownerStatus(out).status).toBe('active')
    expect(() => recoverInterrupted(out)).toThrow(/Another publication is running/)
    expect(() => publishDataset(out, NEW)).toThrow(/Another publication is running/)
    expect(readdirSync(p.work).sort()).toEqual(before)
    expect(journalState()).toBe('replacing')
    expect(live()).toMatch(/^MIXED/)
  })

  it.each([
    ['an unreadable owner record', '{not json'],
    ['an owner on another host', { pid: 1, host: 'some-other-host', token: 't' }],
    ['a malformed owner record', { host: 'x' }],
  ])('refuses to recover %s, touching nothing', (_label, owner) => {
    const p = layout({ state: 'replacing', replaced: 2, owner })
    expect(ownerStatus(out).status).toBe('uncertain')
    expect(() => recoverInterrupted(out)).toThrow(/not known to be safe/)
    expect(existsSync(p.journal)).toBe(true)
    expect(live()).toMatch(/^MIXED/)
  })

  it('recovers once the owner process has exited', () => {
    layout({ state: 'replacing', replaced: 3, owner: { pid: deadPid(), host: hostname(), token: 't' } })
    expect(ownerStatus(out).status).toBe('stopped')
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
  })

  it('removes an acquisition directory left by an exited process, not a live one', () => {
    const dead = join(out, `.publish-acquire-${deadPid()}-abc123`)
    const alive = join(out, `.publish-acquire-${process.ppid}-def456`)
    mkdirSync(dead)
    mkdirSync(alive)
    recoverInterrupted(out)
    expect(existsSync(dead)).toBe(false)
    expect(existsSync(alive)).toBe(true)
  })

  it('does not release a .publish/ that is no longer its own', () => {
    expect(() =>
      publishDataset(out, NEW, {
        hooks: {
          beforeStep(step) {
            if (step === 'release') {
              const p = workPaths(out)
              writeFileSync(p.owner, JSON.stringify({ pid: process.pid, host: hostname(), token: 'someone-else' }))
            }
          },
        },
      }),
    ).toThrow(/did not finish \(EOWNER\)/)
    expect(existsSync(workPaths(out).work)).toBe(true)
    expect(live()).toBe('new')
  })
})
