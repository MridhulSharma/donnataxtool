/**
 * Publishing a dataset generation into src/data (A-02, B1).
 *
 * A generation is four files (three payloads and the manifest) that must
 * always be seen together. A filesystem cannot replace four files in one
 * atomic step, so this does the next best thing, and says exactly what that
 * guarantees (docs/DATA_PROVENANCE.md, "Publication and recovery"):
 *
 *   1. LOCK     create src/data/.publish/ (fails if it exists).
 *   2. STAGE    write every new file into .publish/staged/, fsync each.
 *   3. VALIDATE read the staged files back and run the caller's validator:
 *               digests, sizes, counts, integrity. Nothing live is touched yet.
 *   4. PREFLIGHT every live file and the directory must be writable.
 *   5. BACKUP   copy every live file into .publish/backup/, fsync, then record
 *               the journal state `replacing`.
 *   6. REPLACE  rename each staged file over its live file, payloads first and
 *               the manifest last. Each rename is atomic on its own.
 *   7. COMMIT   remove .publish/.
 *
 * Any failure before step 6 leaves the live files untouched. A failure during
 * step 6 restores every live file from the backup before the error is
 * reported. A crash (process killed, power lost) leaves .publish/ behind with
 * its journal; the next run calls recoverInterrupted() first, which restores
 * the previous generation if replacement had begun and discards the staging
 * otherwise.
 */
import {
  accessSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

export const WORK_DIR = '.publish'

/** Publication failed. `restored` says whether the previous generation is back in place. */
export class PublishError extends Error {
  constructor(message, { code = null, restored = true, cause } = {}) {
    super(message, { cause })
    this.name = 'PublishError'
    this.code = code
    this.restored = restored
  }
}

export function workPaths(outDir) {
  const work = join(outDir, WORK_DIR)
  return {
    work,
    staged: join(work, 'staged'),
    backup: join(work, 'backup'),
    journal: join(work, 'journal.json'),
  }
}

function fsyncPath(path) {
  let fd
  try {
    fd = openSync(path, 'r')
    fsyncSync(fd)
  } catch {
    // Some platforms cannot fsync a directory; the rename is still atomic.
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

function writeDurable(path, data) {
  const fd = openSync(path, 'w', 0o644)
  try {
    writeFileSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function writeJournal(paths, journal) {
  const tmp = `${paths.journal}.tmp`
  writeDurable(tmp, JSON.stringify(journal))
  renameSync(tmp, paths.journal)
  fsyncPath(paths.work)
}

/**
 * Put every file back as it was before replacement began: a file that existed
 * is restored from its backup copy, a file that did not exist is removed.
 */
function restore(outDir, journal, paths) {
  for (const name of journal.files) {
    const live = join(outDir, name)
    if (journal.existed.includes(name)) {
      const tmp = join(paths.backup, `${name}.restore`)
      copyFileSync(join(paths.backup, name), tmp)
      renameSync(tmp, live)
    } else if (existsSync(live)) {
      unlinkSync(live)
    }
  }
  fsyncPath(outDir)
}

/**
 * Finish what an interrupted publication left behind. Returns
 * `{ action: 'none' | 'discarded-staging' | 'restored-previous' }`.
 */
export function recoverInterrupted(outDir) {
  const paths = workPaths(outDir)
  if (!existsSync(paths.work)) return { action: 'none' }
  let journal = null
  try {
    journal = JSON.parse(readFileSync(paths.journal, 'utf8'))
  } catch {
    journal = null
  }
  if (journal?.state === 'replacing') {
    restore(outDir, journal, paths)
    rmSync(paths.work, { recursive: true, force: true })
    return { action: 'restored-previous' }
  }
  // No journal, or still staging: the live files were never touched.
  rmSync(paths.work, { recursive: true, force: true })
  return { action: 'discarded-staging' }
}

/**
 * Publish `files` (name -> bytes, in replacement order; put the manifest
 * last) into `outDir`.
 *
 * `validate(staged)` receives the staged bytes read back from disk and
 * returns a list of problems; any problem aborts before a live file changes.
 * `hooks.beforeStep(step, name)` is for tests: it may throw to simulate a
 * failure at 'stage', 'validate', 'backup' or 'replace'.
 */
export function publishDataset(outDir, files, { validate = () => [], hooks = {} } = {}) {
  const step = (name, file) => hooks.beforeStep?.(name, file)
  const paths = workPaths(outDir)
  const names = Object.keys(files)

  mkdirSync(outDir, { recursive: true })
  try {
    mkdirSync(paths.work)
  } catch (err) {
    throw new PublishError(
      err.code === 'EEXIST'
        ? `An earlier publication was interrupted (${WORK_DIR}/ exists). Run \`npm run data\` to recover it first.`
        : `Could not start publication (${err.code ?? err.message}).`,
      { code: err.code, cause: err },
    )
  }

  /* Before anything live changes: stage, validate, preflight, back up. */
  const journal = { state: 'staging', files: names, existed: [] }
  try {
    mkdirSync(paths.staged)
    mkdirSync(paths.backup)
    writeJournal(paths, journal)

    for (const name of names) {
      step('stage', name)
      writeDurable(join(paths.staged, name), files[name])
    }

    step('validate')
    const staged = Object.fromEntries(names.map((n) => [n, readFileSync(join(paths.staged, n))]))
    const problems = validate(staged)
    if (problems.length) {
      throw new PublishError(`The staged dataset failed validation: ${problems.join('; ')}`)
    }

    accessSync(outDir, constants.W_OK)
    for (const name of names) {
      const live = join(outDir, name)
      if (existsSync(live)) accessSync(live, constants.W_OK)
    }

    for (const name of names) {
      step('backup', name)
      const live = join(outDir, name)
      if (existsSync(live)) {
        copyFileSync(live, join(paths.backup, name))
        fsyncPath(join(paths.backup, name))
        journal.existed.push(name)
      }
    }
    fsyncPath(paths.backup)
  } catch (err) {
    rmSync(paths.work, { recursive: true, force: true })
    if (err instanceof PublishError) throw err
    throw new PublishError(
      `Publication stopped before any file was replaced (${err.code ?? err.message}). The previous dataset is unchanged.`,
      { code: err.code, cause: err },
    )
  }

  /* Replace, manifest last; on any failure, put the previous generation back. */
  try {
    journal.state = 'replacing'
    writeJournal(paths, journal)
    for (const name of names) {
      step('replace', name)
      renameSync(join(paths.staged, name), join(outDir, name))
    }
    fsyncPath(outDir)
  } catch (err) {
    try {
      restore(outDir, journal, paths)
      rmSync(paths.work, { recursive: true, force: true })
    } catch (restoreErr) {
      throw new PublishError(
        `Replacement failed (${err.code ?? err.message}) and so did restoring the previous dataset ` +
          `(${restoreErr.code ?? restoreErr.message}). ${WORK_DIR}/ is kept: run \`npm run data\` to recover.`,
        { code: err.code, restored: false, cause: err },
      )
    }
    throw new PublishError(
      `Replacement failed (${err.code ?? err.message}). The previous dataset was restored.`,
      { code: err.code, cause: err },
    )
  }

  rmSync(paths.work, { recursive: true, force: true })
}
