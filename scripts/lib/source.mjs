/**
 * The source database, read as one immutable snapshot (A-02, B2).
 *
 * The extraction must read exactly the content its recorded digest
 * identifies. SQLite does not guarantee that for the file on its own: in WAL
 * mode, committed transactions can live in a `-wal` file beside the database
 * until a checkpoint moves them in, and a crashed rollback transaction leaves
 * a `-journal` that SQLite would replay. Hashing the main file while letting
 * SQLite read through its sidecars would record one content and extract
 * another.
 *
 * So the policy is:
 *
 *   1. The source must be a STANDALONE SQLite file: a regular file starting
 *      with the SQLite header, with no non-empty `-wal` and no `-journal`
 *      beside it. Anything else is refused, never silently ignored: the
 *      sidecar may hold committed data. The remedy is a standalone copy,
 *      e.g. `sqlite3 source.db "VACUUM INTO 'standalone.db'"`, made by a
 *      person. This code never checkpoints or otherwise writes the source.
 *   2. Its bytes are read ONCE and hashed. Those exact bytes are written to a
 *      private temporary file, which is what SQLite opens. The original is
 *      never opened by SQLite, so nothing (not even a `-shm`) is created
 *      beside it, and nothing written to it later can reach the extraction.
 *   3. `PRAGMA quick_check` must pass on the snapshot, so a copy torn by a
 *      concurrent writer is refused rather than read.
 *   4. After extraction, the original is read and hashed again, and its
 *      sidecars re-checked. If anything changed, the run is refused: the
 *      digest recorded must still be the source's content when the dataset
 *      is published.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sha256 } from './integrity.mjs'

/** The 16-byte header every SQLite 3 database file begins with. */
const SQLITE_HEADER = Buffer.from('SQLite format 3\u0000', 'latin1')

/** The source cannot be read as a consistent standalone snapshot. */
export class SourceError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SourceError'
  }
}

/**
 * Refuse a source that is missing, not a SQLite file, or dependent on a
 * sidecar. Returns nothing; throws SourceError with the reason.
 */
export function assertStandaloneSource(path) {
  if (!existsSync(path)) throw new SourceError('The source database does not exist.')
  const stat = statSync(path)
  if (!stat.isFile()) throw new SourceError('The source is not a regular file.')
  if (stat.size < 100) throw new SourceError('The source is too small to be a SQLite database.')
  const wal = `${path}-wal`
  if (existsSync(wal) && statSync(wal).size > 0) {
    throw new SourceError(
      'The source has a non-empty -wal file, which can hold committed changes the database file ' +
        'does not contain. Make a standalone copy (sqlite3 <db> "VACUUM INTO \'<copy>\'") and extract from that.',
    )
  }
  if (existsSync(`${path}-journal`)) {
    throw new SourceError(
      'The source has a -journal file: a transaction was in progress or interrupted. ' +
        'Resolve it, or make a standalone copy, and extract from that.',
    )
  }
}

/**
 * Take the snapshot. Returns:
 *
 *   sha256, bytes        identity of exactly the content that is extracted
 *   open()               a read-only connection to the snapshot
 *   verifyUnchanged()    throws SourceError if the original changed since
 *   dispose()            removes the private temporary copy
 */
export function takeSnapshot(path) {
  assertStandaloneSource(path)
  const content = readFileSync(path)
  if (!content.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) {
    throw new SourceError('The source is not a SQLite 3 database.')
  }
  const digest = sha256(content)
  const dir = mkdtempSync(join(tmpdir(), 'donna-source-'))
  const copy = join(dir, 'source.db')
  try {
    writeFileSync(copy, content, { mode: 0o600 })
  } catch (err) {
    // A failed write (disk full, I/O error) must not leave the copy behind.
    rmSync(dir, { recursive: true, force: true })
    throw new SourceError(`Could not write the private source snapshot (${err.code ?? err.message}).`)
  }
  const size = content.length
  const connections = []

  const dispose = () => {
    for (const db of connections) {
      try {
        db.close()
      } catch {
        // already closed by the caller
      }
    }
    rmSync(dir, { recursive: true, force: true })
  }

  try {
    const probe = new DatabaseSync(copy, { readOnly: true })
    try {
      const result = probe.prepare('PRAGMA quick_check').all()
      const ok = result.length === 1 && Object.values(result[0])[0] === 'ok'
      if (!ok) throw new SourceError('The source fails SQLite quick_check; it may be damaged or torn.')
    } finally {
      probe.close()
    }
  } catch (err) {
    dispose()
    if (err instanceof SourceError) throw err
    throw new SourceError(`The source cannot be opened as SQLite (${err.message}).`)
  }

  return {
    sha256: digest,
    bytes: size,
    open() {
      const db = new DatabaseSync(copy, { readOnly: true })
      connections.push(db)
      return db
    },
    verifyUnchanged() {
      try {
        assertStandaloneSource(path)
      } catch (err) {
        throw new SourceError(`The source changed during extraction: ${err.message}`)
      }
      if (sha256(readFileSync(path)) !== digest) {
        throw new SourceError(
          'The source changed during extraction: its content no longer matches the digest read at the start.',
        )
      }
    },
    dispose,
  }
}
