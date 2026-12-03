/**
 * Build step: read the local assessment database and write the payloads the
 * app loads at runtime, with a manifest that identifies them.
 *
 *   npm run data                         extract from ./02134.db and write
 *   npm run data -- --check              re-extract, compare with what is
 *                                        committed, write nothing
 *   npm run data -- --db <file>          read a database somewhere else
 *   npm run data -- --accept-new-source  allow a source whose digest differs
 *                                        from the committed manifest's
 *
 * Four files are written into src/data/:
 *
 *   parcels.json   core record per parcel, used for search and comparison
 *   sales.json     arm's-length-screened transfers, used for valuation
 *   details.json   assessment history and permits, read one parcel at a time
 *   manifest.json  what the three were built from, by which rules, their
 *                  digests and the dataset version (docs/DATA_PROVENANCE.md)
 *
 * Nothing is written unless the payloads pass every integrity check. What is
 * extracted is decided in scripts/lib/extract-core.mjs.
 *
 * Uses node:sqlite, built into Node 22.5+, so there is no native module to
 * compile and no extra dependency to install.
 */
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExtractionError, RULES, RULES_VERSION, extractDataset, sourceQuality } from './lib/extract-core.mjs'
import { checkManifest, checkPayloads } from './lib/integrity.mjs'
import { ARTIFACT_NAMES, bostonDay, buildManifest, serialize, sha256, stablePart } from './lib/provenance.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = resolve(root, 'src/data')
const MANIFEST = resolve(OUT_DIR, 'manifest.json')

/** The files whose code decides the output. Their digests go in the manifest. */
const IMPLEMENTATION = [
  'scripts/extract.mjs',
  'scripts/lib/extract-core.mjs',
  'scripts/lib/integrity.mjs',
  'scripts/lib/provenance.mjs',
]

function parseArgs(argv) {
  const args = { db: resolve(root, '02134.db'), check: false, acceptNewSource: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--check') args.check = true
    else if (a === '--accept-new-source') args.acceptNewSource = true
    else if (a === '--db' && argv[i + 1]) args.db = resolve(argv[++i])
    else {
      console.error(`\n  Unknown argument: ${a}\n`)
      process.exit(2)
    }
  }
  return args
}

const stop = (lines) => {
  console.error('')
  for (const line of lines) console.error(`  ${line}`)
  console.error('')
  process.exit(1)
}

/** The commit the scripts were run from, and whether they had uncommitted edits. */
function gitState() {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim()
  try {
    return {
      gitRevision: git('rev-parse', 'HEAD'),
      implementationCommitted: git('status', '--porcelain', '--', ...IMPLEMENTATION) === '',
    }
  } catch {
    return { gitRevision: null, implementationCommitted: null }
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2))

  /* Source ------------------------------------------------------------ */

  let sourceBytes
  try {
    sourceBytes = readFileSync(args.db)
  } catch (err) {
    stop([
      `Could not read the source database (${err.code ?? err.message}).`,
      'Place 02134.db at the project root, or pass --db <file>, and re-run `npm run data`.',
    ])
  }
  const source = { sha256: sha256(sourceBytes), bytes: sourceBytes.length }
  sourceBytes = null

  const previous = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : null

  // A different source is a new dataset. It is never written over the old
  // one without a person saying so (docs/DATA_PROVENANCE.md, "Updating the source").
  if (previous && previous.source?.sha256 !== source.sha256 && !args.acceptNewSource) {
    stop([
      'The source database is not the one the committed dataset was built from.',
      `  committed source  ${previous.source?.sha256}`,
      `  this source       ${source.sha256}`,
      'If this is a deliberate source update, follow docs/DATA_PROVENANCE.md and re-run with',
      '--accept-new-source. Nothing was written.',
    ])
  }

  /* Extract and check -------------------------------------------------- */

  const db = new DatabaseSync(args.db, { readOnly: true })
  let extraction
  let quality
  try {
    extraction = extractDataset(db)
    quality = sourceQuality(db)
  } catch (err) {
    if (err instanceof ExtractionError) stop([err.message, 'Nothing was written.'])
    throw err
  } finally {
    db.close()
  }

  extraction.bytes = Object.fromEntries(
    ARTIFACT_NAMES.map((name) => [name, serialize(extraction.payloads[name])]),
  )

  const integrity = checkPayloads(extraction.payloads)
  if (integrity.failures.length) {
    stop([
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
    stop(['The manifest does not describe the payloads:', ...manifestFailures.map((f) => `  ${f.code}`)])
  }

  /* Check mode: compare with what is committed, write nothing ---------- */

  if (args.check) {
    if (!previous) stop(['No committed manifest to check against. Run `npm run data` first.'])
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
    if (problems.length) stop(['NOT reproduced:', ...problems.map((p) => `  ${p}`)])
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
    stop([
      'The output changed for the same source and the same RULES_VERSION.',
      `  committed ${previous.datasetVersion}`,
      `  new       ${manifest.datasetVersion}`,
      'Bump RULES_VERSION in scripts/lib/extract-core.mjs and say what changed. Nothing was written.',
    ])
  }

  /* Write -------------------------------------------------------------- */

  mkdirSync(OUT_DIR, { recursive: true })
  for (const name of ARTIFACT_NAMES) {
    writeFileSync(resolve(OUT_DIR, name), extraction.bytes[name], 'utf8')
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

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
  console.log('')
}

main()
