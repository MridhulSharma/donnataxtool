/**
 * Publishing a dataset generation into src/data (A-02, B1).
 *
 * A generation is four files (three payloads and the manifest) that must
 * always be seen together. A filesystem cannot replace four files in one
 * atomic step, and this does not claim to. It makes every outcome end in
 * exactly one generation, and says precisely how (docs/DATA_PROVENANCE.md,
 * "Publication and recovery"):
 *
 *   1. ACQUIRE  write an owner record into a private directory, then rename
 *               that directory to src/data/.publish/. The rename either
 *               succeeds whole or fails because another publication holds
 *               .publish/, so a publisher's directory ALWAYS carries its
 *               owner record from the moment it exists.
 *   2. STAGE    write every new file into .publish/staged/, fsync each.
 *   3. VALIDATE read the staged files back and run the caller's validator.
 *   4. PREFLIGHT every live file and the directory must be writable.
 *   5. BACKUP   copy every live file into .publish/backup/; journal `replacing`.
 *   6. REPLACE  rename each staged file over its live file, manifest last.
 *   7. VERIFY   read the complete live generation back and validate it.
 *   8. COMMIT   journal `committed`. Only now may the backups go.
 *   9. RELEASE  remove .publish/ (checking it is still ours).
 *
 * Journal states and what recovery does with each:
 *
 *   (none) / staging   live files never touched: discard the staging
 *   replacing          live files may be mixed: restore every one from backup
 *   committed          the new generation is complete: keep it, finish clean-up
 *
 * Recovery runs only when the owner of .publish/ is known not to be running
 * (see ownerStatus). An owner that is alive, on another host, or unreadable
 * is never touched.
 */
import {
  accessSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { join } from 'node:path'

export const WORK_DIR = '.publish'
const ACQUIRE_PREFIX = `${WORK_DIR}-acquire-`

/**
 * Publication failed or could not start.
 *   restored   the previous generation is in place (or was never touched)
 *   committed  the NEW generation is complete and live; only clean-up failed
 *   active     another publication owns .publish/ and was left alone
 */
export class PublishError extends Error {
  constructor(message, { code = null, restored = true, committed = false, active = false, cause } = {}) {
    super(message, { cause })
    this.name = 'PublishError'
    this.code = code
    this.restored = restored
    this.committed = committed
    this.active = active
  }
}

export function workPaths(outDir) {
  const work = join(outDir, WORK_DIR)
  return {
    work,
    staged: join(work, 'staged'),
    backup: join(work, 'backup'),
    journal: join(work, 'journal.json'),
    owner: join(work, 'owner.json'),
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

/* ------------------------------------------------------------------ *
 * Ownership
 * ------------------------------------------------------------------ */

/** Whether a process with this id exists on this machine. */
function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return err.code === 'EPERM'
  }
}

/**
 * Who owns .publish/, and whether it may be recovered:
 *
 *   none       no .publish/
 *   ownerless  no owner record. Acquisition is atomic with the record, so no
 *              running publisher of this code has such a directory: it was
 *              left by an interrupted run or laid out by hand. Recoverable.
 *   stopped    the owner process has exited, or is this very process (whose
 *              publication, being synchronous, is not running). Recoverable.
 *   active     the owner process is still running on this machine. Untouchable.
 *   uncertain  the record is unreadable or names another machine. Untouchable:
 *              a person must decide.
 */
export function ownerStatus(outDir) {
  const paths = workPaths(outDir)
  if (!existsSync(paths.work)) return { status: 'none' }
  if (!existsSync(paths.owner)) return { status: 'ownerless' }
  let owner
  try {
    owner = JSON.parse(readFileSync(paths.owner, 'utf8'))
  } catch {
    return { status: 'uncertain', reason: 'its owner record cannot be read' }
  }
  if (!Number.isSafeInteger(owner?.pid) || typeof owner?.token !== 'string') {
    return { status: 'uncertain', reason: 'its owner record is malformed' }
  }
  if (owner.host !== hostname()) {
    return { status: 'uncertain', owner, reason: `it belongs to host ${owner.host}` }
  }
  if (owner.pid === process.pid) return { status: 'stopped', owner }
  if (processAlive(owner.pid)) return { status: 'active', owner }
  return { status: 'stopped', owner }
}

/** Remove acquisition directories left by processes that no longer exist. */
function removeStaleAcquisitions(outDir) {
  for (const name of readdirSync(outDir)) {
    if (!name.startsWith(ACQUIRE_PREFIX)) continue
    const pid = Number(name.slice(ACQUIRE_PREFIX.length).split('-')[0])
    if (Number.isSafeInteger(pid) && pid !== process.pid && processAlive(pid)) continue
    rmSync(join(outDir, name), { recursive: true, force: true })
  }
}

/** Take .publish/ with an owner record already inside it. Returns the token. */
function acquire(outDir, paths) {
  const token = randomUUID()
  const pending = mkdtempSync(join(outDir, `${ACQUIRE_PREFIX}${process.pid}-`))
  try {
    writeDurable(
      join(pending, 'owner.json'),
      JSON.stringify({ pid: process.pid, host: hostname(), token, startedAt: new Date().toISOString() }),
    )
    fsyncPath(pending)
    if (existsSync(paths.work)) throw Object.assign(new Error('held'), { code: 'EEXIST' })
    renameSync(pending, paths.work)
    fsyncPath(outDir)
    return token
  } catch (err) {
    rmSync(pending, { recursive: true, force: true })
    if (err.code === 'EEXIST' || err.code === 'ENOTEMPTY') {
      const { status } = ownerStatus(outDir)
      throw new PublishError(
        status === 'active'
          ? `Another publication is running (${WORK_DIR}/ is held by a live process). Nothing was changed.`
          : `An earlier publication was interrupted (${WORK_DIR}/ exists). Run \`npm run data\` to recover it first.`,
        { code: 'EEXIST', active: status === 'active', cause: err },
      )
    }
    throw new PublishError(`Could not start publication (${err.code ?? err.message}).`, {
      code: err.code,
      cause: err,
    })
  }
}

/** Remove .publish/ only if it still carries our token. */
function release(paths, token) {
  let owner = null
  try {
    owner = JSON.parse(readFileSync(paths.owner, 'utf8'))
  } catch {
    owner = null
  }
  if (owner?.token !== token) {
    throw new PublishError(`${WORK_DIR}/ is no longer this publication's; it was left in place.`, {
      code: 'EOWNER',
    })
  }
  rmSync(paths.work, { recursive: true, force: true })
}

/* ------------------------------------------------------------------ *
 * Restore and recovery
 * ------------------------------------------------------------------ */

/**
 * Put every file back as it was before replacement began: a file that existed
 * is restored from its backup copy, a file that did not exist is removed.
 * Throws if any step fails; the journal stays `replacing`, so it can be retried.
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
 * Finish what an interrupted publication left behind, if its owner is not
 * running. Returns `{ action }`, one of:
 *
 *   none                nothing to recover
 *   discarded-staging   replacement had not begun; the live files are untouched
 *   restored-previous   replacement had begun; the previous generation is back
 *   completed-cleanup   the new generation was committed; clean-up is finished
 *
 * Throws PublishError, touching nothing, when the owner is active or uncertain.
 * Throws, leaving the journal in place for a retry, when a restore step fails.
 */
export function recoverInterrupted(outDir) {
  const paths = workPaths(outDir)
  if (existsSync(outDir)) removeStaleAcquisitions(outDir)
  const ownership = ownerStatus(outDir)
  if (ownership.status === 'none') return { action: 'none' }
  if (ownership.status === 'active') {
    throw new PublishError(
      `Another publication is running (${WORK_DIR}/ is held by process ${ownership.owner.pid}). Nothing was changed.`,
      { code: 'EBUSY', active: true },
    )
  }
  if (ownership.status === 'uncertain') {
    throw new PublishError(
      `${WORK_DIR}/ exists but ${ownership.reason}, so it is not known to be safe to recover. ` +
        'Nothing was changed. Check that no extraction is running, then remove it by hand.',
      { code: 'EOWNER' },
    )
  }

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
  if (journal?.state === 'committed') {
    rmSync(paths.work, { recursive: true, force: true })
    return { action: 'completed-cleanup' }
  }
  // No journal, or still staging: the live files were never touched.
  rmSync(paths.work, { recursive: true, force: true })
  return { action: 'discarded-staging' }
}

/* ------------------------------------------------------------------ *
 * Publication
 * ------------------------------------------------------------------ */

/**
 * Publish `files` (name -> bytes, in replacement order; put the manifest
 * last) into `outDir`.
 *
 * `validate(files)` receives a complete set of files as read back from disk,
 * staged and then live, and returns a list of problems; any problem aborts.
 * `hooks.beforeStep(step, name)` is for tests: it may throw to simulate a
 * failure at 'stage', 'validate', 'backup', 'replace', 'verify' or 'release'.
 */
export function publishDataset(outDir, files, { validate = () => [], hooks = {} } = {}) {
  const step = (name, file) => hooks.beforeStep?.(name, file)
  const paths = workPaths(outDir)
  const names = Object.keys(files)
  const readSet = (dir) => Object.fromEntries(names.map((n) => [n, readFileSync(join(dir, n))]))

  mkdirSync(outDir, { recursive: true })
  const token = acquire(outDir, paths)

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
    const problems = validate(readSet(paths.staged))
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
    release(paths, token)
    if (err instanceof PublishError) throw err
    throw new PublishError(
      `Publication stopped before any file was replaced (${err.code ?? err.message}). The previous dataset is unchanged.`,
      { code: err.code, cause: err },
    )
  }

  /* Replace, manifest last; verify the whole live generation; on any failure, restore. */
  try {
    journal.state = 'replacing'
    writeJournal(paths, journal)
    for (const name of names) {
      step('replace', name)
      renameSync(join(paths.staged, name), join(outDir, name))
    }
    fsyncPath(outDir)

    step('verify')
    const live = readSet(outDir)
    const problems = validate(live)
    for (const name of names) {
      if (!Buffer.from(files[name]).equals(live[name])) problems.push(`${name} differs from what was staged`)
    }
    if (problems.length) {
      throw new PublishError(`The published dataset failed verification: ${problems.join('; ')}`)
    }
  } catch (err) {
    try {
      restore(outDir, journal, paths)
      release(paths, token)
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

  /* The new generation is complete. Record that BEFORE the backups can go. */
  journal.state = 'committed'
  writeJournal(paths, journal)
  try {
    step('release')
    release(paths, token)
  } catch (err) {
    throw new PublishError(
      `The new dataset is published, but clean-up of ${WORK_DIR}/ did not finish ` +
        `(${err.code ?? err.message}). The next \`npm run data\` finishes it.`,
      { code: err.code, committed: true, cause: err },
    )
  }
}
