/**
 * Publishing a dataset generation into src/data (A-02, B1).
 *
 * A generation is four files (three payloads and the manifest) that must
 * always be seen together. A filesystem cannot replace four files in one
 * atomic step, and this does not claim to. It makes every outcome end in
 * exactly one complete generation, and says precisely how
 * (docs/DATA_PROVENANCE.md, "Publication and recovery").
 *
 * OWNERSHIP. Every operation that changes src/data or its work state
 * (publication, rollback, recovery, clean-up) runs while holding one
 * exclusive local owner record, src/data/.publish-owner.json, from before
 * it first looks at the work state until after its clean-up has finished.
 * The record is created with link(2), which fails if it exists, so two
 * processes cannot both create it. A record whose process has exited is
 * taken over only by the one process that creates (again with link(2)) a
 * marker named after that record's token, and only if the record still
 * carries that token, so a stale decision can never displace a later owner.
 * Anything uncertain (unreadable record, another host, a takeover whose
 * process died) is refused, never removed.
 *
 * THE WORK STATE, .publish/, holds the staging, the backups and the journal.
 * Its journal moves through:
 *
 *   staging    nothing live touched yet
 *   replacing  live files are being replaced; backups are authoritative
 *   committed  the new generation is live and verified       (terminal)
 *   restored   the previous generation is live and verified  (terminal)
 *
 * .publish/ is removed only in a terminal state (or while still staging),
 * so whatever a partial removal leaves (even with the journal gone) never
 * calls for a restore: no journal means the live files are complete.
 */
import {
  accessSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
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
export const OWNER_FILE = '.publish-owner.json'
const TOKEN = /^[A-Za-z0-9_-]{1,100}$/

/**
 * Publication or recovery failed or could not start.
 *   restored   the previous generation is in place (or was never touched)
 *   committed  the NEW generation is complete and live; only clean-up failed
 *   active     another operation owns src/data and was left alone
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
    owner: join(outDir, OWNER_FILE),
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
 * Who owns src/data, read-only:
 *
 *   none       no owner record: no operation is running
 *   active     its process is running on this machine: never touched
 *   stopped    its process has exited, or is this very process (operations
 *              are synchronous and never nest, so a record naming this
 *              process is left over from a call that could not release it)
 *   uncertain  the record is unreadable, malformed or from another host:
 *              never touched; a person must decide
 */
export function ownerStatus(outDir) {
  const { owner: path } = workPaths(outDir)
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { status: 'none' }
    return { status: 'uncertain', reason: `its owner record cannot be read (${err.code})` }
  }
  let owner
  try {
    owner = JSON.parse(text)
  } catch {
    return { status: 'uncertain', reason: 'its owner record cannot be read' }
  }
  if (!Number.isSafeInteger(owner?.pid) || typeof owner?.token !== 'string' || !TOKEN.test(owner.token)) {
    return { status: 'uncertain', reason: 'its owner record is malformed' }
  }
  if (owner.host !== hostname()) {
    return { status: 'uncertain', owner, reason: `its owner record names another host (${owner.host})` }
  }
  if (owner.pid === process.pid) return { status: 'stopped', owner }
  if (processAlive(owner.pid)) return { status: 'active', owner }
  return { status: 'stopped', owner }
}

function busy(detail) {
  return new PublishError(`Another publication or recovery is running (${detail}). Nothing was changed.`, {
    code: 'EBUSY',
    active: true,
  })
}

function uncertain(reason) {
  return new PublishError(
    `src/data is not known to be safe to change: ${reason}. Nothing was changed. ` +
      `Check that no extraction is running, then remove src/data/${OWNER_FILE} by hand.`,
    { code: 'EOWNER' },
  )
}

const tokenOf = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')).token
  } catch {
    return null
  }
}

/** Remove owner temporaries of exited processes, and takeover markers of replaced records. */
function sweep(outDir, ownToken) {
  for (const name of readdirSync(outDir)) {
    if (!name.startsWith(`${OWNER_FILE}.`)) continue
    const rest = name.slice(OWNER_FILE.length + 1)
    if (rest.startsWith('takeover-')) {
      // While we hold the record, no takeover of another token can succeed.
      if (rest.slice('takeover-'.length) !== ownToken) rmSync(join(outDir, name), { recursive: true, force: true })
    } else if (rest.endsWith('.tmp')) {
      const pid = Number(rest.split('.')[0])
      if (pid !== process.pid && !(Number.isSafeInteger(pid) && processAlive(pid))) {
        rmSync(join(outDir, name), { force: true })
      }
    }
  }
}

/**
 * Become the exclusive owner of outDir's publication state. Returns a token.
 * Refuses (PublishError, nothing changed) if another owner is active or
 * uncertain, or if another process is taking over the same stale record.
 */
function acquire(outDir) {
  const { owner: lock } = workPaths(outDir)
  const token = randomUUID()
  const tmp = join(outDir, `${OWNER_FILE}.${process.pid}.${token}.tmp`)
  writeDurable(
    tmp,
    JSON.stringify({ pid: process.pid, host: hostname(), token, startedAt: new Date().toISOString() }),
  )
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(tmp, lock) // atomic: fails if a record exists
        fsyncPath(outDir)
        sweep(outDir, token)
        return token
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
      }
      const found = ownerStatus(outDir)
      if (found.status === 'none') continue // released meanwhile: try again
      if (found.status === 'active') throw busy(`process ${found.owner.pid} owns src/data`)
      if (found.status === 'uncertain') throw uncertain(found.reason)

      // Stopped: take over exactly that record. Only one process can create
      // the marker for its token, and the record is replaced only if it still
      // carries that token, so no one else's later record can be displaced.
      // The marker is a link to this process's own record, so a competitor
      // can tell a live taker (busy) from one that died mid-takeover (uncertain).
      const marker = `${lock}.takeover-${found.owner.token}`
      try {
        linkSync(tmp, marker)
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
        let taker = null
        try {
          taker = JSON.parse(readFileSync(marker, 'utf8'))
        } catch {
          taker = null
        }
        if (Number.isSafeInteger(taker?.pid) && taker.host === hostname() && taker.pid !== process.pid && processAlive(taker.pid)) {
          throw busy('another process is taking over an interrupted operation')
        }
        throw uncertain(`an earlier takeover was interrupted (src/data/${OWNER_FILE}.takeover-${found.owner.token} remains)`)
      }
      if (tokenOf(lock) !== found.owner.token) {
        rmSync(marker, { force: true })
        throw busy('ownership changed while it was being taken over')
      }
      renameSync(tmp, lock)
      fsyncPath(outDir)
      sweep(outDir, token)
      return token
    }
    throw busy('ownership kept changing')
  } catch (err) {
    if (err instanceof PublishError) throw err
    throw new PublishError(`Could not take ownership of src/data (${err.code ?? err.message}).`, {
      code: err.code,
      cause: err,
    })
  } finally {
    rmSync(tmp, { force: true })
  }
}

/** Give up ownership, only if the record is still ours. */
function release(outDir, token) {
  const { owner: lock } = workPaths(outDir)
  if (tokenOf(lock) !== token) {
    throw new PublishError(`src/data/${OWNER_FILE} no longer names this operation; it was left in place.`, {
      code: 'EOWNER',
    })
  }
  unlinkSync(lock)
  fsyncPath(outDir)
}

/**
 * Run `operation` as the exclusive owner. Ownership is held until it has
 * returned or thrown, clean-up included, and then released.
 */
function owned(outDir, operation, onReleaseFailure) {
  const token = acquire(outDir)
  let result
  try {
    result = operation()
  } catch (err) {
    try {
      release(outDir, token)
    } catch {
      // The operation's own error is the one to report. A record left behind
      // names this process; once it exits, the next run takes it over.
    }
    throw err
  }
  try {
    release(outDir, token)
  } catch (err) {
    throw onReleaseFailure(err)
  }
  return result
}

/* ------------------------------------------------------------------ *
 * Terminal transitions, shared by publication and recovery
 * ------------------------------------------------------------------ */

function readJournal(paths) {
  let text
  try {
    text = readFileSync(paths.journal, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw uncertain(`its journal cannot be read (${err.code})`)
  }
  try {
    const journal = JSON.parse(text)
    if (['staging', 'replacing', 'committed', 'restored'].includes(journal?.state)) return journal
  } catch {
    // fall through
  }
  throw uncertain(`src/data/${WORK_DIR}/journal.json is not a journal this code wrote`)
}

/**
 * Roll back to the previous generation: restore every file from its backup
 * (a file that did not exist is removed), verify the live files now equal
 * the backups byte for byte, and only then record `restored`. Throws, leaving
 * the journal at `replacing` so it can be retried, if any step fails.
 */
function rollBack(outDir, journal, paths, step) {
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

  step('verify-restore')
  for (const name of journal.files) {
    const live = join(outDir, name)
    const ok = journal.existed.includes(name)
      ? existsSync(live) && readFileSync(live).equals(readFileSync(join(paths.backup, name)))
      : !existsSync(live)
    if (!ok) throw new PublishError(`The restored ${name} does not match its backup.`, { restored: false })
  }
  journal.state = 'restored'
  writeJournal(paths, journal)
}

/** Remove .publish/. Called only in a terminal state or while staging. */
function cleanUp(paths, step) {
  step('release')
  rmSync(paths.work, { recursive: true, force: true })
}

/* ------------------------------------------------------------------ *
 * Recovery
 * ------------------------------------------------------------------ */

/**
 * Finish what an interrupted operation left behind, as the exclusive owner.
 * Returns `{ action }`, one of:
 *
 *   none                nothing to recover
 *   discarded-staging   replacement had not begun; the live files are untouched
 *   restored-previous   replacement had begun; the previous generation is back
 *   cleaned-restored    the previous generation had been restored; clean-up finished
 *   completed-cleanup   the new generation had been committed; clean-up finished
 *
 * Throws PublishError, changing nothing, when another operation owns
 * src/data or ownership is uncertain. Throws, leaving the journal at
 * `replacing` for a retry, when a restore step fails.
 * `hooks.beforeStep` is for tests ('verify-restore', 'release').
 */
export function recoverInterrupted(outDir, { hooks = {} } = {}) {
  const step = (name, file) => hooks.beforeStep?.(name, file)
  const paths = workPaths(outDir)
  if (!existsSync(outDir)) return { action: 'none' }
  return owned(
    outDir,
    () => {
      if (!existsSync(paths.work)) return { action: 'none' }
      const journal = readJournal(paths)
      let action = 'discarded-staging' // no journal, or still staging
      if (journal?.state === 'replacing') {
        rollBack(outDir, journal, paths, step)
        action = 'restored-previous'
      } else if (journal?.state === 'restored') {
        action = 'cleaned-restored'
      } else if (journal?.state === 'committed') {
        action = 'completed-cleanup'
      }
      cleanUp(paths, step)
      return { action }
    },
    (err) => err,
  )
}

/* ------------------------------------------------------------------ *
 * Publication
 * ------------------------------------------------------------------ */

/**
 * Publish `files` (name -> bytes, in replacement order; put the manifest
 * last) into `outDir`, as the exclusive owner.
 *
 * `validate(files)` receives a complete set of files as read back from disk,
 * staged and then live, and returns a list of problems; any problem aborts.
 * `hooks.beforeStep(step, name)` is for tests: it may throw to simulate a
 * failure at 'stage', 'validate', 'backup', 'replace', 'verify',
 * 'verify-restore' or 'release' (terminal clean-up).
 */
export function publishDataset(outDir, files, { validate = () => [], hooks = {} } = {}) {
  mkdirSync(outDir, { recursive: true })
  return owned(
    outDir,
    () => publishOwned(outDir, files, validate, hooks),
    (err) =>
      new PublishError(
        `The new dataset is published, but ownership could not be released (${err.code ?? err.message}). ` +
          'The next `npm run data` clears it.',
        { code: err.code, committed: true, cause: err },
      ),
  )
}

function publishOwned(outDir, files, validate, hooks) {
  const step = (name, file) => hooks.beforeStep?.(name, file)
  const paths = workPaths(outDir)
  const names = Object.keys(files)
  const readSet = (dir) => Object.fromEntries(names.map((n) => [n, readFileSync(join(dir, n))]))

  if (existsSync(paths.work)) {
    throw new PublishError(
      `An earlier publication was interrupted (${WORK_DIR}/ exists). Run \`npm run data\` to recover it first.`,
      { code: 'EEXIST' },
    )
  }

  /* Before anything live changes: stage, validate, preflight, back up. */
  const journal = { state: 'staging', files: names, existed: [] }
  try {
    mkdirSync(paths.work)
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
    rmSync(paths.work, { recursive: true, force: true }) // still staging: nothing live changed
    if (err instanceof PublishError) throw err
    throw new PublishError(
      `Publication stopped before any file was replaced (${err.code ?? err.message}). The previous dataset is unchanged.`,
      { code: err.code, cause: err },
    )
  }

  /* Replace, manifest last, then verify the whole live generation. */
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
    /* Roll back exactly as recovery would: restore, verify, record `restored`, clean up. */
    const reason = err.code ?? err.message
    try {
      rollBack(outDir, journal, paths, step)
    } catch (restoreErr) {
      throw new PublishError(
        `Replacement failed (${reason}) and so did restoring the previous dataset ` +
          `(${restoreErr.code ?? restoreErr.message}). ${WORK_DIR}/ is kept: run \`npm run data\` to recover.`,
        { code: err.code, restored: false, cause: err },
      )
    }
    try {
      cleanUp(paths, step)
    } catch (cleanupErr) {
      throw new PublishError(
        `Replacement failed (${reason}). The previous dataset was restored, but clean-up of ${WORK_DIR}/ ` +
          `did not finish (${cleanupErr.code ?? cleanupErr.message}); the next \`npm run data\` finishes it.`,
        { code: err.code, cause: err },
      )
    }
    throw new PublishError(`Replacement failed (${reason}). The previous dataset was restored.`, {
      code: err.code,
      cause: err,
    })
  }

  /* The new generation is complete. Record that BEFORE the backups can go. */
  journal.state = 'committed'
  writeJournal(paths, journal)
  try {
    cleanUp(paths, step)
  } catch (err) {
    throw new PublishError(
      `The new dataset is published, but clean-up of ${WORK_DIR}/ did not finish ` +
        `(${err.code ?? err.message}). The next \`npm run data\` finishes it.`,
      { code: err.code, committed: true, cause: err },
    )
  }
}
