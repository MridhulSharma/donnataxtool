/**
 * Dataset identity and the provenance manifest (A-02, D-01).
 *
 * A source digest alone does not identify a dataset: the same database run
 * through different rules yields different payloads. The identity here is a
 * digest over three things together:
 *
 *   - the source database's content digest,
 *   - the extraction rules version,
 *   - the digest of every payload written.
 *
 * so a new source, new rules or new output each give a new dataset version,
 * and an identical re-run gives the identical one. The run's own facts (when
 * it ran, from which commit) are recorded in the manifest's `run` block and
 * never enter the identity, so they cannot make two identical datasets look
 * different.
 *
 * The manifest names files only by their published names. It never records
 * a local path.
 */
import { sha256 } from './integrity.mjs'

export { sha256 }

/** Bumped when the manifest's own structure changes. */
export const MANIFEST_VERSION = 1

/** What the source is. A digest identifies its content; nothing more is proven. */
export const SOURCE_IDENTITY = Object.freeze({
  id: '02134-pilot-sqlite',
  fileName: '02134.db',
  description:
    'SQLite database of City of Boston assessing, sales, assessment-history and permit records for ZIP 02134.',
  identifiedBy: 'content digest (SHA-256)',
})

/** The payload files, in the order they are written and listed. */
export const ARTIFACT_NAMES = Object.freeze(['parcels.json', 'sales.json', 'details.json'])

/** The exact bytes written for a payload. Compact JSON, as the app has always shipped. */
export const serialize = (payload) => JSON.stringify(payload)

/** A Boston calendar day for an instant, YYYY-MM-DD. */
export function bostonDay(instant) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant)
  const get = (type) => parts.find((p) => p.type === type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/**
 * The stable identity of a dataset.
 *
 * @param {{ sourceSha256: string, rulesVersion: number, fiscalYear: number,
 *           artifacts: { name: string, sha256: string }[] }} input
 */
export function datasetIdentity({ sourceSha256, rulesVersion, fiscalYear, artifacts }) {
  const sorted = [...artifacts].sort((a, b) => a.name.localeCompare(b.name))
  const artifactSetSha256 = sha256(sorted.map((a) => `${a.name}\t${a.sha256}\n`).join(''))
  const datasetSha256 = sha256(
    JSON.stringify({
      source: sourceSha256,
      rulesVersion,
      artifacts: sorted.map((a) => [a.name, a.sha256]),
    }),
  )
  return {
    artifactSetSha256,
    datasetSha256,
    // Fits DatasetVersion in shared/contracts/primitives.ts: lowercase, digits, . _ : -
    datasetVersion: `local-extract.fy${fiscalYear}.r${rulesVersion}.${datasetSha256.slice(0, 12)}`,
  }
}

/** Count the records in each payload, as the manifest lists them. */
function recordCount(name, payload) {
  if (name === 'parcels.json') return payload.parcels.length
  if (name === 'sales.json') return payload.sales.length
  return Object.keys(payload).length
}

/**
 * Build the manifest.
 *
 * Everything except `run` is a pure function of the source, the rules, the
 * implementation and the output, so two identical extractions produce
 * manifests that differ only in `run`.
 */
export function buildManifest({
  source,
  rulesVersion,
  rules,
  implementation,
  extraction,
  sourceQuality,
  integrity,
  run,
}) {
  const artifacts = ARTIFACT_NAMES.map((name) => {
    const bytes = extraction.bytes[name]
    return {
      name,
      sha256: sha256(bytes),
      bytes: Buffer.byteLength(bytes),
      records: recordCount(name, extraction.payloads[name]),
    }
  })
  const identity = datasetIdentity({
    sourceSha256: source.sha256,
    rulesVersion,
    fiscalYear: extraction.fy,
    artifacts,
  })

  return {
    manifestVersion: MANIFEST_VERSION,
    datasetVersion: identity.datasetVersion,
    identity: {
      datasetSha256: identity.datasetSha256,
      artifactSetSha256: identity.artifactSetSha256,
      basis: 'SHA-256 over the source digest, the rules version and every artifact digest',
    },
    source: {
      ...SOURCE_IDENTITY,
      sha256: source.sha256,
      bytes: source.bytes,
      tables: sourceQuality.tables,
    },
    extraction: {
      rulesVersion,
      rules,
      implementation,
    },
    coverage: {
      fiscalYear: extraction.fy,
      valuationDate: extraction.valuationDate,
      zips: extraction.payloads['parcels.json'].zips,
    },
    artifacts,
    quality: {
      source: sourceQuality.checks,
      extraction: extraction.counts,
      integrity: {
        failures: integrity.failures,
        observations: integrity.observations,
      },
    },
    run,
  }
}

/** The manifest with its volatile `run` block removed: what must reproduce exactly. */
export function stablePart(manifest) {
  const { run: _run, ...rest } = manifest
  return rest
}
