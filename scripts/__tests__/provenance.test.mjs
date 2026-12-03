/**
 * Dataset identity and manifest construction (D-01, C-9).
 */
import { describe, expect, it } from 'vitest'
import { DatasetRef, DatasetVersion } from '../../shared/contracts'
import { RULES, RULES_VERSION, extractDataset, sourceQuality } from '../lib/extract-core.mjs'
import { checkManifest, checkPayloads } from '../lib/integrity.mjs'
import {
  ARTIFACT_NAMES,
  bostonDay,
  buildManifest,
  datasetIdentity,
  serialize,
  sha256,
  stablePart,
} from '../lib/provenance.mjs'
import { makeDb, tenParcels } from './synthetic.mjs'

const artifacts = [
  { name: 'parcels.json', sha256: 'a'.repeat(64) },
  { name: 'sales.json', sha256: 'b'.repeat(64) },
  { name: 'details.json', sha256: 'c'.repeat(64) },
]
const base = { sourceSha256: '1'.repeat(64), rulesVersion: 1, fiscalYear: 2026, artifacts }

describe('datasetIdentity', () => {
  it('is stable for the same inputs, whatever the artifact order', () => {
    expect(datasetIdentity(base)).toEqual(
      datasetIdentity({ ...base, artifacts: [...artifacts].reverse() }),
    )
  })

  it('changes with the source digest even when every artifact is identical', () => {
    const other = datasetIdentity({ ...base, sourceSha256: '2'.repeat(64) })
    expect(other.datasetVersion).not.toBe(datasetIdentity(base).datasetVersion)
    // The artifacts alone are the same, and the manifest says so separately.
    expect(other.artifactSetSha256).toBe(datasetIdentity(base).artifactSetSha256)
  })

  it('changes with the rules version and with any artifact', () => {
    const v = datasetIdentity(base).datasetVersion
    expect(datasetIdentity({ ...base, rulesVersion: 2 }).datasetVersion).not.toBe(v)
    const changed = artifacts.map((a, i) => (i === 1 ? { ...a, sha256: 'd'.repeat(64) } : a))
    expect(datasetIdentity({ ...base, artifacts: changed }).datasetVersion).not.toBe(v)
  })

  it('names the extracted artifact, and fits the 0.2 DatasetVersion pattern', () => {
    const { datasetVersion, datasetSha256 } = datasetIdentity(base)
    expect(datasetVersion).toBe(`local-extract.fy2026.r1.${datasetSha256.slice(0, 12)}`)
    expect(DatasetVersion.safeParse(datasetVersion).success).toBe(true)
  })
})

describe('bostonDay', () => {
  it('gives the Boston calendar day, not the UTC one', () => {
    expect(bostonDay(new Date('2026-12-03T01:30:00Z'))).toBe('2026-12-02')
    expect(bostonDay(new Date('2026-07-01T04:30:00Z'))).toBe('2026-07-01')
    expect(bostonDay(new Date('2026-07-01T03:59:00Z'))).toBe('2026-06-30')
  })
})

describe('buildManifest', () => {
  const make = (run, sourceSha = '1'.repeat(64)) => {
    const db = makeDb({ parcels: tenParcels() })
    const extraction = extractDataset(db)
    extraction.bytes = Object.fromEntries(
      ARTIFACT_NAMES.map((n) => [n, serialize(extraction.payloads[n])]),
    )
    return {
      extraction,
      manifest: buildManifest({
        source: { sha256: sourceSha, bytes: 1234 },
        rulesVersion: RULES_VERSION,
        rules: RULES,
        implementation: { files: { 'scripts/extract.mjs': 'e'.repeat(64) } },
        extraction,
        sourceQuality: sourceQuality(db),
        integrity: checkPayloads(extraction.payloads),
        run,
      }),
    }
  }

  it('differs between two identical extractions only in the run block', () => {
    const a = make({ extractedAt: '2026-01-01T00:00:00.000Z' }).manifest
    const b = make({ extractedAt: '2026-06-01T00:00:00.000Z' }).manifest
    expect(a).not.toEqual(b)
    expect(stablePart(a)).toEqual(stablePart(b))
    expect(Object.keys(stablePart(a))).not.toContain('run')
  })

  it('describes its own artifacts', () => {
    const { manifest, extraction } = make({})
    expect(checkManifest(manifest, extraction.bytes, extraction.payloads)).toEqual([])
    expect(manifest.artifacts.map((a) => a.sha256)).toEqual(
      ARTIFACT_NAMES.map((n) => sha256(extraction.bytes[n])),
    )
  })

  it('gives a new dataset version for a new source with the same output', () => {
    const a = make({}).manifest
    const b = make({}, '9'.repeat(64)).manifest
    expect(a.identity.artifactSetSha256).toBe(b.identity.artifactSetSha256)
    expect(a.datasetVersion).not.toBe(b.datasetVersion)
  })

  it('yields a DatasetRef that parses under contract 0.2', () => {
    const { manifest } = make({ extractedOn: '2026-12-02' })
    const ref = {
      source: 'local-extract',
      datasetVersion: manifest.datasetVersion,
      fiscalYear: manifest.coverage.fiscalYear,
      valuationDate: manifest.coverage.valuationDate,
      generatedOn: manifest.run.extractedOn,
      zips: manifest.coverage.zips,
      hasSalePrices: true,
    }
    expect(DatasetRef.safeParse(ref).success).toBe(true)
  })
})
