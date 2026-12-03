/**
 * Build step: read the local assessment database and write the payloads the
 * app loads at runtime, with a manifest that identifies them.
 *
 *   npm run data                         extract from ./02134.db and publish
 *   npm run data -- --check              re-extract, compare with what is
 *                                        committed, write nothing
 *   npm run data -- --db <file>          read a database somewhere else
 *   npm run data -- --accept-new-source  allow a source whose digest differs
 *                                        from the committed manifest's
 *
 * Four files make up one dataset generation in src/data/:
 *
 *   parcels.json   core record per parcel, used for search and comparison
 *   sales.json     arm's-length-screened transfers, used for valuation
 *   details.json   assessment history and permits, read one parcel at a time
 *   manifest.json  what the three were built from, by which rules, their
 *                  digests and the dataset version (docs/DATA_PROVENANCE.md)
 *
 * The source is read as one standalone snapshot (scripts/lib/source.mjs);
 * what is extracted is decided in scripts/lib/extract-core.mjs; nothing is
 * published unless every integrity check passes, and publication is staged
 * and restorable (scripts/lib/publish.mjs).
 *
 * Uses node:sqlite, built into Node 22.5+, so there is no native module to
 * compile and no extra dependency to install.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExtractionError, RULES, RULES_VERSION, extractDataset, sourceQuality } from './lib/extract-core.mjs'
import { checkManifest, checkPayloads } from './lib/integrity.mjs'
import { ARTIFACT_NAMES, bostonDay, buildManifest, serialize, sha256, stablePart } from './lib/provenance.mjs'
import { OWNER_FILE, PublishError, WORK_DIR, ownerStatus, publishDataset, recoverInterrupted } from './lib/publish.mjs'
import { SourceError, takeSnapshot } from './lib/source.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = resolve(root, 'src/data')
const MANIFEST = resolve(OUT_DIR, 'manifest.json')

/** The files whose code decides the output. Their digests go in the manifest. */
const IMPLEMENTATION = [
  'scripts/extract.mjs',
  'scripts/lib/extract-core.mjs',
  'scripts/lib/integrity.mjs',
  'scripts/lib/provenance.mjs',
  'scripts/lib/publish.mjs',
  'scripts/lib/source.mjs',
]

/** A reason to stop. Thrown, so every `finally` (snapshot clean-up) still runs. */
class Stop extends Error {
  constructor(lines) {
    super(lines[0])
    this.lines = lines
  }
}

function parseArgs(argv) {
  const args = { db: resolve(root, '02134.db'), check: false, acceptNewSource: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--check') args.check = true
    else if (a === '--accept-new-source') args.acceptNewSource = true
    else if (a === '--db' && argv[i + 1]) args.db = resolve(argv[++i])
    else throw new Stop([`Unknown argument: ${a}`])
  }
  return args
}

/** The commit the scripts were run from, and whether they had uncommitted edits. */
function gitState() {
  const git = (...a) =>
    execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return {
      gitRevision: git('rev-parse', 'HEAD'),
      implementationCommitted: git('status', '--porcelain', '--', ...IMPLEMENTATION) === '',
    }
  } catch {
    return { gitRevision: null, implementationCommitted: null }
  }
}

/** Read the committed manifest, or null when there is none yet. */
function readPrevious() {
  if (!existsSync(MANIFEST)) return null
  try {
    return JSON.parse(readFileSync(MANIFEST, 'utf8'))
  } catch {
    throw new Stop(['src/data/manifest.json exists but cannot be read as JSON.'])
  }
}

/** Extract from a snapshot of the source; the snapshot is always removed. */
function extractFromSnapshot(path) {
  const snapshot = takeSnapshot(path)
  try {
    const db = snapshot.open()
    const extraction = extractDataset(db)
    const quality = sourceQuality(db)
    db.close()
    snapshot.verifyUnchanged()
    return { source: { sha256: snapshot.sha256, bytes: snapshot.bytes }, extraction, quality }
  } finally {
    snapshot.dispose()
  }
}

/** Validate a staged or live set of four files, as bytes. */
function validateGeneration(files) {
  try {
    const manifest = JSON.parse(files['manifest.json'].toString('utf8'))
    const artifacts = Object.fromEntries(ARTIFACT_NAMES.map((n) => [n, files[n]]))
    const payloads = Object.fromEntries(
      ARTIFACT_NAMES.map((n) => [n, JSON.parse(files[n].toString('utf8'))]),
    )
    return [
      ...checkPayloads(payloads).failures.map((f) => f.code),
      ...checkManifest(manifest, artifacts, payloads).map((f) => f.code),
    ]
  } catch (err) {
    return [`unreadable (${err.message})`]
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))

  /* An interrupted publication ----------------------------------------- */

  if (args.check) {
    // Read-only: report, never recover.
    const { status } = ownerStatus(OUT_DIR)
    if (status === 'active') {
      throw new Stop([
        'A publication or recovery is running (src/data is owned by a live process).',
        'Wait for it to finish. --check writes nothing.',
      ])
    }
    if (status !== 'none' || existsSync(resolve(OUT_DIR, WORK_DIR))) {
      throw new Stop([
        `An interrupted publication was found (src/data/${WORK_DIR}/ or src/data/${OWNER_FILE}).`,
        'Run `npm run data` to recover it first. --check writes nothing.',
      ])
    }
  } else if (existsSync(resolve(OUT_DIR, WORK_DIR)) || existsSync(resolve(OUT_DIR, OWNER_FILE))) {
    // As the exclusive owner; refuses, touching nothing, if another
    // operation is running or ownership is uncertain.
    const { action } = recoverInterrupted(OUT_DIR)
    const said = {
      'restored-previous': 'Recovered an interrupted publication: the previous dataset was restored.',
      'cleaned-restored': 'Finished the clean-up of a publication whose previous dataset had been restored.',
      'completed-cleanup': 'Finished the clean-up of a publication that had already committed its dataset.',
      'discarded-staging': 'Removed an interrupted publication that had not replaced any file.',
    }
    if (said[action]) console.log(`\n  ${said[action]}`)
  }

  /* Source and extraction ---------------------------------------------- */

  const previous = readPrevious()
  const { source, extraction, quality } = extractFromSnapshot(args.db)

  // A different source is a new dataset. It is never written over the old
  // one without a person saying so (docs/DATA_PROVENANCE.md, "Updating the source").
  if (previous && previous.source?.sha256 !== source.sha256 && !args.acceptNewSource) {
    throw new Stop([
      'The source database is not the one the committed dataset was built from.',
      `  committed source  ${previous.source?.sha256}`,
      `  this source       ${source.sha256}`,
      'If this is a deliberate source update, follow docs/DATA_PROVENANCE.md and re-run with',
      '--accept-new-source. Nothing was written.',
    ])
  }

  extraction.bytes = Object.fromEntries(
    ARTIFACT_NAMES.map((name) => [name, serialize(extraction.payloads[name])]),
  )

  const integrity = checkPayloads(extraction.payloads)
  if (integrity.failures.length) {
    throw new Stop([
      'The extracted payloads fail integrity checks. Nothing was written.',
      ...integrity.failures.map(
        (f) => `  ${f.code}: ${f.count}${f.examples.length ? `  (e.g. ${f.examples.join(', ')})` : ''}`,
      ),
    ])
  }

  const implementation = {
    files: Object.fromEntries(
      IMPLEMENTATION.map((file) => [file, sha256(readFileSync(resolve(root, file)))]),
    ),
  }
  const now = new Date()
  const manifest = buildManifest({
    source,
    rulesVersion: RULES_VERSION,
    rules: RULES,
    implementation,
    extraction,
    sourceQuality: quality,
    integrity,
    run: {
      extractedAt: now.toISOString(),
      extractedOn: bostonDay(now),
      ...gitState(),
    },
  })

  const manifestFailures = checkManifest(manifest, extraction.bytes, extraction.payloads)
  if (manifestFailures.length) {
    throw new Stop([
      'The manifest does not describe the payloads. Nothing was written.',
      ...manifestFailures.map((f) => `  ${f.code}`),
    ])
  }

  /* Check mode: compare with what is committed, write nothing ---------- */

  if (args.check) {
    if (!previous) throw new Stop(['No committed manifest to check against. Run `npm run data` first.'])
    const problems = []
    for (const a of manifest.artifacts) {
      const committed = previous.artifacts?.find((x) => x.name === a.name)
      const onDisk = existsSync(resolve(OUT_DIR, a.name))
        ? sha256(readFileSync(resolve(OUT_DIR, a.name)))
        : null
      if (committed?.sha256 !== a.sha256) problems.push(`${a.name}: differs from the manifest`)
      if (onDisk !== a.sha256) problems.push(`${a.name}: differs from the file in src/data`)
    }
    if (JSON.stringify(stablePart(previous)) !== JSON.stringify(stablePart(manifest))) {
      problems.push('manifest.json: stable fields differ from a fresh extraction')
    }
    console.log(`\n  Reproducibility check against ${manifest.datasetVersion}`)
    for (const a of manifest.artifacts) console.log(`  ${a.name.padEnd(14)} ${a.sha256}`)
    if (problems.length) throw new Stop(['NOT reproduced:', ...problems.map((p) => `  ${p}`)])
    console.log('  Reproduced: every artifact and the stable manifest fields match.\n')
    return
  }

  // Same source, same rules, different output: the rules changed without
  // their version. Refuse rather than give two datasets one rules version.
  if (
    previous &&
    previous.source?.sha256 === source.sha256 &&
    previous.extraction?.rulesVersion === RULES_VERSION &&
    previous.identity?.datasetSha256 !== manifest.identity.datasetSha256
  ) {
    throw new Stop([
      'The output changed for the same source and the same RULES_VERSION.',
      `  committed ${previous.datasetVersion}`,
      `  new       ${manifest.datasetVersion}`,
      'Bump RULES_VERSION in scripts/lib/extract-core.mjs and say what changed. Nothing was written.',
    ])
  }

  /* Publish: staged, validated, restorable ------------------------------ */

  let cleanupWarning = null
  try {
    publishDataset(
      OUT_DIR,
      {
        ...extraction.bytes,
        'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
      },
      { validate: validateGeneration },
    )
  } catch (err) {
    // Committed: the new generation is complete and live; only clean-up is left.
    if (!(err instanceof PublishError && err.committed)) throw err
    cleanupWarning = err.message
  }

  const c = extraction.counts
  const withheld = Object.values(c.parcels.withheldForFiscalYear).reduce((a, b) => a + b, 0)
  console.log(`\n  Donna data extraction`)
  console.log(`  ---------------------`)
  console.log(`  dataset          ${manifest.datasetVersion}`)
  console.log(`  source sha256    ${source.sha256}`)
  console.log(`  fiscal year      FY${extraction.fy}  (values as of ${extraction.valuationDate})`)
  console.log(`  rows read        ${c.parcels.eligible}  (${c.parcels.notPositiveAssessment} without a positive assessment not read)`)
  console.log(
    `  parcels written  ${c.parcels.written}` +
      (c.parcels.noAddressOrValue ? `  (${c.parcels.noAddressOrValue} skipped: no address or no value)` : '') +
      (withheld ? `  (${withheld} WITHHELD: value is not FY${extraction.fy}'s)` : ''),
  )
  console.log(`  with floor area  ${c.parcels.withFloorArea}`)
  console.log(`  with a location  ${c.parcels.withLocation}`)
  console.log(`  sales written    ${c.sales.written}  (${c.sales.armsLength} screened as arm's length)`)
  console.log(`  parcels detailed ${c.history.parcels}`)
  console.log(`  permits written  ${c.permits.written}  (structured fields only)`)
  for (const a of manifest.artifacts) {
    console.log(`  ${a.name.padEnd(16)} ${(a.bytes / 1024).toFixed(0)} KB  ${a.sha256.slice(0, 16)}…`)
  }
  console.log(`  manifest         ${relative(root, MANIFEST)}`)
  if (cleanupWarning) console.log(`\n  WARNING: ${cleanupWarning}`)
  console.log('')
}

try {
  main()
} catch (err) {
  let lines
  if (err instanceof Stop) lines = err.lines
  else if (err instanceof SourceError) lines = [err.message, 'Nothing was written.']
  else if (err instanceof ExtractionError) lines = [err.message, 'Nothing was written.']
  else if (err instanceof PublishError) lines = [err.message]
  else throw err
  console.error('')
  for (const line of lines) console.error(`  ${line}`)
  console.error('')
  process.exitCode = err instanceof Stop && err.message.startsWith('Unknown argument') ? 2 : 1
}
