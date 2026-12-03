/**
 * The source snapshot (B2): the recorded digest must identify exactly the
 * content extracted. Synthetic databases in a private temporary directory.
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractDataset } from '../lib/extract-core.mjs'
import { sha256 } from '../lib/integrity.mjs'
import { ARTIFACT_NAMES, serialize } from '../lib/provenance.mjs'
import { SourceError, assertStandaloneSource, takeSnapshot } from '../lib/source.mjs'
import { makeDb, tenParcels } from './synthetic.mjs'

let dir
let path
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'donna-source-test-'))
  path = join(dir, 'source.db')
  const seed = makeDb({ parcels: tenParcels() })
  seed.exec(`VACUUM INTO '${path}'`)
  seed.close()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const extractVia = (snapshot) => {
  const db = snapshot.open()
  try {
    return extractDataset(db)
  } finally {
    db.close()
  }
}
const digests = (out) => ARTIFACT_NAMES.map((n) => sha256(serialize(out.payloads[n])))

describe('a standalone database', () => {
  it('is hashed exactly as the bytes on disk, and extracted from those bytes', () => {
    const snapshot = takeSnapshot(path)
    try {
      expect(snapshot.sha256).toBe(sha256(readFileSync(path)))
      expect(extractVia(snapshot).counts.parcels.written).toBe(10)
      expect(() => snapshot.verifyUnchanged()).not.toThrow()
    } finally {
      snapshot.dispose()
    }
  })

  it('is never opened in place: nothing is created beside it, and the copy is removed', () => {
    const before = sha256(readFileSync(path))
    const snapshot = takeSnapshot(path)
    extractVia(snapshot)
    snapshot.dispose()
    expect(readdirSync(dir)).toEqual(['source.db'])
    expect(sha256(readFileSync(path))).toBe(before)
  })

  it('reproduces the same artifacts from any file with the recorded digest', () => {
    const a = takeSnapshot(path)
    const first = digests(extractVia(a))
    a.dispose()
    const copy = join(dir, 'copy.db')
    writeFileSync(copy, readFileSync(path))
    const b = takeSnapshot(copy)
    expect(b.sha256).toBe(a.sha256)
    expect(digests(extractVia(b))).toEqual(first)
    b.dispose()
  })

  it('accepts a checkpointed WAL-mode database whose -wal is empty', () => {
    const db = new DatabaseSync(path)
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE)')
    db.close()
    writeFileSync(`${path}-wal`, '')
    const snapshot = takeSnapshot(path)
    expect(extractVia(snapshot).counts.parcels.written).toBe(10)
    snapshot.dispose()
  })
})

describe('a source that depends on a sidecar is refused', () => {
  it('refuses committed changes still in the -wal, which the main file does not contain', () => {
    const writer = new DatabaseSync(path)
    try {
      writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_checkpoint(TRUNCATE)')
      const mainBefore = sha256(readFileSync(path))
      writer.exec(
        'BEGIN; UPDATE parcel SET total_value = 710000; UPDATE assessment_history SET assessed_value = 710000 WHERE fiscal_year = 2026; COMMIT',
      )
      // The main file is unchanged; the committed update lives only in the -wal.
      expect(sha256(readFileSync(path))).toBe(mainBefore)
      expect(() => takeSnapshot(path)).toThrow(/non-empty -wal/)
    } finally {
      writer.close()
    }
  })

  it('refuses a source with a -journal beside it', () => {
    writeFileSync(`${path}-journal`, 'x')
    expect(() => takeSnapshot(path)).toThrow(/-journal/)
  })
})

describe('a missing or unsupported source is refused', () => {
  it.each([
    ['missing', (p) => rmSync(p), /does not exist/],
    ['a directory', (p) => { rmSync(p); mkdirSync(p) }, /not a regular file/],
    ['too small', (p) => writeFileSync(p, 'SQLite'), /too small/],
    ['not SQLite', (p) => writeFileSync(p, Buffer.alloc(4096, 0x41)), /not a SQLite 3 database/],
    ['damaged', (p) => { const b = readFileSync(p); b.fill(0xff, 100, 4096); writeFileSync(p, b) }, /quick_check|cannot be opened/],
  ])('%s', (_label, breakIt, message) => {
    breakIt(path)
    expect(() => takeSnapshot(path)).toThrow(SourceError)
    expect(() => takeSnapshot(path)).toThrow(message)
  })
})

describe('source stability during extraction', () => {
  it('refuses when the source content changes after the snapshot was read', () => {
    const snapshot = takeSnapshot(path)
    try {
      extractVia(snapshot)
      const db = new DatabaseSync(path)
      db.exec("UPDATE parcel SET gross_tax = 1 WHERE pid = '9900000001'")
      db.close()
      expect(() => snapshot.verifyUnchanged()).toThrow(/changed during extraction/)
    } finally {
      snapshot.dispose()
    }
  })

  it('refuses when a -wal appears during extraction', () => {
    const snapshot = takeSnapshot(path)
    try {
      writeFileSync(`${path}-wal`, 'pending')
      expect(() => snapshot.verifyUnchanged()).toThrow(/changed during extraction.*-wal/)
    } finally {
      snapshot.dispose()
    }
  })

  it('extracts the snapshot even if the original is rewritten mid-run', () => {
    const snapshot = takeSnapshot(path)
    try {
      const db = new DatabaseSync(path)
      db.exec('DELETE FROM parcel')
      db.close()
      // The extraction reads the bytes that were hashed, not the rewritten file.
      expect(extractVia(snapshot).counts.parcels.written).toBe(10)
    } finally {
      snapshot.dispose()
    }
  })

  it('checks sidecars without opening the source', () => {
    expect(() => assertStandaloneSource(path)).not.toThrow()
    expect(readdirSync(dir)).toEqual(['source.db'])
  })
})
