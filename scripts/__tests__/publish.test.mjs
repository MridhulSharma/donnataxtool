/**
 * Publication of a dataset generation (B1). Each test starts from a
 * consistent "old" generation, attempts to publish a "new" one, and checks
 * that src/data holds exactly one generation afterwards: all old or all new,
 * never a mix.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PublishError, publishDataset, recoverInterrupted, workPaths } from '../lib/publish.mjs'

const NAMES = ['parcels.json', 'sales.json', 'details.json', 'manifest.json']
const generation = (tag) => Object.fromEntries(NAMES.map((n) => [n, `${tag}:${n}`]))
const OLD = generation('old')
const NEW = generation('new')

let out
beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'donna-publish-test-'))
  for (const [n, v] of Object.entries(OLD)) writeFileSync(join(out, n), v)
})
afterEach(() => {
  for (const n of NAMES) if (existsSync(join(out, n))) chmodSync(join(out, n), 0o644)
  rmSync(out, { recursive: true, force: true })
})

/** The generation now live: 'old', 'new', or 'MIXED' / 'MISSING'. */
function live() {
  const tags = NAMES.map((n) =>
    existsSync(join(out, n)) ? readFileSync(join(out, n), 'utf8').split(':')[0] : 'missing',
  )
  if (tags.every((t) => t === 'old')) return 'old'
  if (tags.every((t) => t === 'new')) return 'new'
  if (tags.every((t) => t === 'missing')) return 'none'
  return `MIXED ${tags.join(',')}`
}
const leftovers = () => readdirSync(out).filter((f) => !NAMES.includes(f))
const failAt = (step, file) => ({
  hooks: {
    beforeStep(s, f) {
      if (s === step && (file === undefined || f === file)) {
        const err = new Error(`injected failure at ${s} ${f ?? ''}`)
        err.code = 'EINJECTED'
        throw err
      }
    },
  },
})

describe('a successful publication', () => {
  it('replaces the whole generation and leaves nothing behind', () => {
    publishDataset(out, NEW)
    expect(live()).toBe('new')
    expect(leftovers()).toEqual([])
  })

  it('validates the staged bytes as read back from disk', () => {
    let seen
    publishDataset(out, NEW, { validate: (staged) => ((seen = staged), []) })
    expect(Object.keys(seen)).toEqual(NAMES)
    expect(seen['sales.json'].toString()).toBe('new:sales.json')
  })
})

describe('failure while preparing (nothing live is touched)', () => {
  it.each(NAMES)('staging %s fails', (name) => {
    expect(() => publishDataset(out, NEW, failAt('stage', name))).toThrow(PublishError)
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('the staged set fails validation', () => {
    expect(() => publishDataset(out, NEW, { validate: () => ['manifest.artifact-digest'] })).toThrow(
      /failed validation: manifest.artifact-digest/,
    )
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('backing up a live file fails', () => {
    expect(() => publishDataset(out, NEW, failAt('backup', 'details.json'))).toThrow(
      /before any file was replaced/,
    )
    expect(live()).toBe('old')
  })

  it('a live file is not writable: refused with its error code, before anything changes', () => {
    chmodSync(join(out, 'sales.json'), 0o444)
    let err
    try {
      publishDataset(out, NEW)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(PublishError)
    expect(err.code).toBe('EACCES')
    expect(err.message).toMatch(/EACCES/)
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })
})

describe('failure while replacing (the previous generation is restored)', () => {
  it.each(['parcels.json', 'sales.json', 'details.json'])('replacing artifact %s fails', (name) => {
    expect(() => publishDataset(out, NEW, failAt('replace', name))).toThrow(
      /previous dataset was restored/,
    )
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('replacing the manifest fails, after every artifact was already replaced', () => {
    expect(() => publishDataset(out, NEW, failAt('replace', 'manifest.json'))).toThrow(PublishError)
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('a first publication that fails leaves no partial generation', () => {
    for (const n of NAMES) rmSync(join(out, n))
    expect(() => publishDataset(out, NEW, failAt('replace', 'details.json'))).toThrow(PublishError)
    expect(live()).toBe('none')
  })
})

describe('an interrupted publication (the process died)', () => {
  /** Lay out what a crash during replacement leaves: journal, backup, some files replaced. */
  function crashAfterReplacing(count) {
    const p = workPaths(out)
    mkdirSync(p.staged, { recursive: true })
    mkdirSync(p.backup)
    for (const n of NAMES) {
      copyFileSync(join(out, n), join(p.backup, n))
      writeFileSync(join(p.staged, n), NEW[n])
    }
    writeFileSync(p.journal, JSON.stringify({ state: 'replacing', files: NAMES, existed: NAMES }))
    for (const n of NAMES.slice(0, count)) writeFileSync(join(out, n), NEW[n])
  }

  it('restores the previous generation when replacement had begun', () => {
    crashAfterReplacing(2)
    expect(live()).toMatch(/^MIXED/)
    expect(recoverInterrupted(out)).toEqual({ action: 'restored-previous' })
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('restores even when every artifact but the manifest was replaced', () => {
    crashAfterReplacing(3)
    recoverInterrupted(out)
    expect(live()).toBe('old')
  })

  it('discards a staging that never reached replacement', () => {
    const p = workPaths(out)
    mkdirSync(p.staged, { recursive: true })
    writeFileSync(join(p.staged, 'parcels.json'), 'new')
    writeFileSync(p.journal, JSON.stringify({ state: 'staging', files: NAMES, existed: [] }))
    expect(recoverInterrupted(out)).toEqual({ action: 'discarded-staging' })
    expect(live()).toBe('old')
    expect(leftovers()).toEqual([])
  })

  it('refuses to start a new publication over an unrecovered one', () => {
    crashAfterReplacing(1)
    expect(() => publishDataset(out, NEW)).toThrow(/interrupted/)
    expect(live()).toMatch(/^MIXED/) // untouched until recovery runs
  })

  it('does nothing when there is nothing to recover', () => {
    expect(recoverInterrupted(out)).toEqual({ action: 'none' })
    expect(live()).toBe('old')
  })
})
