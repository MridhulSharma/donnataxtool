/**
 * The committed dataset in src/data, checked against its own manifest.
 *
 * These run everywhere, without the source database: the payloads pass every
 * integrity check, the manifest describes them byte for byte, its identity
 * recomputes, and the published population is the one the A-00 audit
 * established. The last block re-extracts from the source and needs
 * 02134.db at the project root; without it, it is skipped and says so.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DatasetRef, PermitItem } from '../../shared/contracts'
import { RULES, RULES_VERSION, extractDataset } from '../lib/extract-core.mjs'
import { checkManifest, checkPayloads, sha256 } from '../lib/integrity.mjs'
import { ARTIFACT_NAMES, datasetIdentity, serialize } from '../lib/provenance.mjs'
import { takeSnapshot } from '../lib/source.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const dataDir = resolve(root, 'src/data')
const bytes = Object.fromEntries(
  ARTIFACT_NAMES.map((n) => [n, readFileSync(resolve(dataDir, n))]),
)
const payloads = Object.fromEntries(
  ARTIFACT_NAMES.map((n) => [n, JSON.parse(bytes[n].toString('utf8'))]),
)
const manifestText = readFileSync(resolve(dataDir, 'manifest.json'), 'utf8')
const manifest = JSON.parse(manifestText)

describe('integrity of the committed payloads', () => {
  const result = checkPayloads(payloads)

  it('has no integrity failure', () => {
    expect(result.failures).toEqual([])
  })

  it('records the same observations in its manifest', () => {
    expect(manifest.quality.integrity).toEqual({ failures: [], observations: result.observations })
  })
})

describe('the manifest', () => {
  it('describes every artifact byte for byte', () => {
    expect(checkManifest(manifest, bytes, payloads)).toEqual([])
  })

  it('recomputes to its own dataset version', () => {
    const id = datasetIdentity({
      sourceSha256: manifest.source.sha256,
      rulesVersion: manifest.extraction.rulesVersion,
      fiscalYear: manifest.coverage.fiscalYear,
      artifacts: manifest.artifacts,
    })
    expect(manifest.datasetVersion).toBe(id.datasetVersion)
    expect(manifest.identity.datasetSha256).toBe(id.datasetSha256)
    expect(manifest.identity.artifactSetSha256).toBe(id.artifactSetSha256)
  })

  it('was built by the extraction code and rules in this tree', () => {
    expect(manifest.extraction.rulesVersion).toBe(RULES_VERSION)
    expect(manifest.extraction.rules).toEqual(RULES)
    for (const [file, digest] of Object.entries(manifest.extraction.implementation.files)) {
      // A script change without `npm run data` leaves the manifest naming old code.
      expect(sha256(readFileSync(resolve(root, file))), file).toBe(digest)
    }
  })

  it('records the source by content digest, never by a local path', () => {
    expect(manifest.source.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.source.fileName).toBe('02134.db')
    expect(manifestText).not.toMatch(/\/Users\/|\/home\/|\/tmp\/|\/private\/|[A-Za-z]:\\\\|Downloads/)
  })

  it('keeps the run’s volatile facts out of the identity', () => {
    expect(Object.keys(manifest.run).sort()).toEqual(
      ['extractedAt', 'extractedOn', 'gitRevision', 'implementationCommitted'].sort(),
    )
    expect(manifest.identity.basis).not.toMatch(/time|date|revision/i)
  })

  it('gives a DatasetRef that parses under contract 0.2 (C-9)', () => {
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

describe('the published population (A-00 §2.2)', () => {
  const parcels = payloads['parcels.json'].parcels

  it('is 4,284 parcels, with the 144 zero-value CM records left out by rule', () => {
    expect(parcels).toHaveLength(4284)
    expect(manifest.quality.extraction.parcels).toMatchObject({
      inSource: 4428,
      notPositiveAssessment: 144,
      notPositiveAssessmentByLandUse: { CM: 144 },
      written: 4284,
    })
    expect(parcels.every((p) => p.tv > 0)).toBe(true)
  })

  it('withholds no parcel for its fiscal year: every value is FY2026’s', () => {
    expect(manifest.quality.extraction.parcels.fiscalYearAgreement).toBe(1)
    expect(Object.values(manifest.quality.extraction.parcels.withheldForFiscalYear)).toEqual([0, 0, 0])
    const details = payloads['details.json']
    for (const p of parcels) {
      expect(details[p.p].h.find(([y]) => y === 2026)?.[1]).toBe(p.tv)
    }
  })

  it('ships 5,338 sales, 2,187 of them screened as arm’s length', () => {
    const sales = payloads['sales.json'].sales
    expect(sales).toHaveLength(5338)
    expect(sales.filter((s) => s.al === 1)).toHaveLength(2187)
  })
})

describe('permit privacy (D-04)', () => {
  const permits = Object.values(payloads['details.json']).flatMap((d) => d.pm)

  it('ships only structured permit fields', () => {
    expect(permits.length).toBe(3963)
    for (const p of permits) expect(Object.keys(p)).toEqual(['d', 'w', 'v', 's'])
  })

  it('still maps to the 0.2 PermitItem, with no description', () => {
    const p = permits[0]
    const item = {
      issuedOn: p.d,
      workType: p.w === null ? null : { untrusted: true, text: p.w },
      description: null,
      declaredValue: p.v,
      squareFeet: p.s,
    }
    expect(PermitItem.safeParse(item).success).toBe(true)
  })

  it('carries work types as short codes, not prose', () => {
    for (const p of permits) if (p.w !== null) expect(p.w).toMatch(/^[A-Z0-9]{2,10}$/)
  })
})

const DB = resolve(root, '02134.db')
describe.skipIf(!existsSync(DB))('reproduction from the source (needs 02134.db)', () => {
  it('has the source digest the manifest names', () => {
    expect(sha256(readFileSync(DB))).toBe(manifest.source.sha256)
  })

  it('re-extracts to byte-identical artifacts, from a snapshot of the recorded content', () => {
    const snapshot = takeSnapshot(DB)
    try {
      expect(snapshot.sha256).toBe(manifest.source.sha256)
      const db = snapshot.open()
      const out = extractDataset(db)
      for (const name of ARTIFACT_NAMES) {
        expect(sha256(serialize(out.payloads[name])), name).toBe(
          manifest.artifacts.find((a) => a.name === name).sha256,
        )
      }
      expect(out.counts).toEqual(manifest.quality.extraction)
      snapshot.verifyUnchanged()
    } finally {
      snapshot.dispose()
    }
  }, 60_000)
})
