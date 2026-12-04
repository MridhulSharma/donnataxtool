/**
 * The local extract, loaded for the server and checked against its manifest.
 *
 * The browser imports src/data/*.json through the bundler and trusts them.
 * The registry issues evidence that cites a dataset version, so it does not:
 * before any record is used it
 *
 *   1. reads the exact bytes of the manifest and the three payloads;
 *   2. checks each payload's SHA-256 and size against the manifest;
 *   3. recomputes the artifact-set digest, the dataset digest and the
 *      `datasetVersion` the way scripts/lib/provenance.mjs defines them, and
 *      refuses a manifest that disagrees with its own artifacts;
 *   4. validates the payloads' runtime shape (strict objects, so a column the
 *      extract never ships, such as an owner name, is refused, not ignored);
 *   5. checks the payloads' fiscal year, valuation date, ZIPs and record counts
 *      against the manifest's coverage.
 *
 * Only then is the `DatasetRef` built (docs/DATA_PROVENANCE.md: datasetVersion
 * from the manifest, fiscal year, valuation date and ZIPs from its coverage,
 * generatedOn from its run). Any failure is a `DatasetIntegrityError`, and no
 * tool runs on the extract.
 *
 * The result is built once and frozen; a failed load is not cached, so a later
 * call can try again.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import * as z from 'zod'
import { DatasetRef, valuationDateOf } from '../../shared/contracts'
import { widen } from '../../src/data'
import { calendarTime } from '../../src/lib/salesIntegrity'
import type { ParcelDetail, Property, Sale } from '../../src/lib/types'
import { deepFreeze, FrozenIndex } from './immutable'

export const ARTIFACTS = ['parcels.json', 'sales.json', 'details.json'] as const
export type ArtifactName = (typeof ARTIFACTS)[number]

/** Where the bytes come from. Injectable so tests can tamper with them. */
export interface PayloadReader {
  read(name: 'manifest.json' | ArtifactName): Promise<Uint8Array>
}

/** The committed payloads in src/data/. Never the source database. */
export function fileReader(directory: string = fileURLToPath(new URL('../../src/data/', import.meta.url))): PayloadReader {
  return { read: (name) => readFile(`${directory}${directory.endsWith('/') ? '' : '/'}${name}`) }
}

export type IntegrityCode =
  | 'unreadable'
  | 'manifest-shape'
  | 'artifact-list'
  | 'artifact-digest'
  | 'artifact-size'
  | 'identity'
  | 'payload-shape'
  | 'coverage'
  | 'record-count'

export class DatasetIntegrityError extends Error {
  readonly code: IntegrityCode
  constructor(code: IntegrityCode, detail: string) {
    super(`Local extract failed its integrity check (${code}): ${detail}`)
    this.name = 'DatasetIntegrityError'
    this.code = code
  }
}

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')
const Hex = z.string().regex(/^[0-9a-f]{64}$/)
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Zip = z.string().regex(/^[0-9]{5}$/)

/** The parts of the manifest the registry relies on. Other blocks may exist and are not read. */
const Manifest = z.object({
  manifestVersion: z.literal(1),
  datasetVersion: z.string(),
  identity: z.object({ datasetSha256: Hex, artifactSetSha256: Hex }),
  source: z.object({ sha256: Hex }),
  extraction: z.object({ rulesVersion: z.int().min(1) }),
  coverage: z.object({ fiscalYear: z.int(), valuationDate: Day, zips: z.array(Zip).min(1) }),
  artifacts: z.array(z.object({ name: z.string(), sha256: Hex, bytes: z.int().min(0), records: z.int().min(0) })),
  run: z.object({ extractedOn: Day }),
})
type Manifest = z.infer<typeof Manifest>

const nullableInt = z.int().nullable()
const Condition = z.enum(['P', 'F', 'A', 'G', 'VG', 'E'])

/** A compact parcel row (src/lib/types.ts CompactRow). Strict: no other column is accepted. */
const CompactRow = z.strictObject({
  p: z.string().regex(/^[0-9]{10}$/),
  a: z.string().min(1).max(200),
  z: Zip.nullable(),
  la: z.number().positive().nullable(),
  as: z.union([z.literal(0), z.literal(1)]).nullable(),
  yr: nullableInt,
  lv: z.number().nullable(),
  bv: z.number().nullable(),
  tv: z.number().positive(),
  gt: z.number().nullable(),
  ex: z.union([z.literal(0), z.literal(1)]).nullable(),
  lu: z.string().nullable(),
  lot: z.number().nullable(),
  cd: Condition.nullable(),
  rm: nullableInt,
  bd: z.number().nullable(),
  bt: z.number().nullable(),
  u: z.number().nullable(),
  y: z.number().nullable(),
  x: z.number().nullable(),
  oo: z.union([z.literal(0), z.literal(1)]).nullable(),
})

const ParcelsPayload = z.strictObject({
  fy: z.int(),
  valuationDate: Day,
  zips: z.array(Zip).min(1),
  luDesc: z.record(z.string(), z.string()),
  parcels: z.array(CompactRow),
})

const SalesPayload = z.strictObject({
  fy: z.int(),
  valuationDate: Day,
  sales: z.array(
    z.strictObject({
      p: z.string().regex(/^[0-9]{10}$/),
      d: Day.refine(day => calendarTime(day) !== null),
      v: z.number().int().safe().positive(),
      t: z.string().nullable(),
      al: z.union([z.literal(0), z.literal(1)]),
      n: z.string().nullable(),
    }),
  ),
})

const DetailsPayload = z.record(
  z.string().regex(/^[0-9]{10}$/),
  z.strictObject({
    h: z.array(z.tuple([z.int(), z.number()])),
    pm: z.array(z.strictObject({ d: Day, w: z.string().nullable(), v: z.number().nullable(), s: z.number().nullable() })),
  }),
)

export type LocalDatasetRef = Extract<DatasetRef, { source: 'local-extract' }>
export type SyntheticDatasetRef = Extract<DatasetRef, { source: 'synthetic-fixture' }>
/** What a registry dataset may cite: the verified extract, or explicitly synthetic demonstration data. */
export type RegistryDatasetRef = LocalDatasetRef | SyntheticDatasetRef

/** A verified, indexed dataset: the local extract or a synthetic demonstration set. Frozen; every lookup is a read. */
export interface LocalDataset {
  readonly ref: RegistryDatasetRef
  readonly fiscalYear: number
  readonly valuationDate: string
  readonly zips: readonly string[]
  readonly records: readonly Property[]
  readonly byPid: ReadonlyMap<string, Property>
  readonly salesByPid: ReadonlyMap<string, readonly Sale[]>
  detail(pid: string): ParcelDetail | null
  /** Digests the dataset was verified against. */
  readonly identity: { readonly datasetSha256: string; readonly artifactSetSha256: string }
}

/** A dataset whose reference is known to be of kind R. The real loader's is always local-extract. */
export type DatasetOf<R extends RegistryDatasetRef> = LocalDataset & { readonly ref: R }

function parseJson(name: string, bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new DatasetIntegrityError(name === 'manifest.json' ? 'manifest-shape' : 'payload-shape', `${name} is not valid UTF-8 JSON`)
  }
}

function checkPayload<T>(schema: z.ZodType<T>, name: string, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    const at = parsed.error.issues[0]?.path.slice(0, 3).join('.') ?? ''
    throw new DatasetIntegrityError('payload-shape', `${name} does not have the expected shape (at ${at || 'root'})`)
  }
  return parsed.data
}

/** Recompute the dataset identity as scripts/lib/provenance.mjs datasetIdentity() does. */
export function recomputeIdentity(manifest: Pick<Manifest, 'source' | 'extraction' | 'coverage' | 'artifacts'>) {
  const sorted = [...manifest.artifacts].sort((a, b) => a.name.localeCompare(b.name))
  const artifactSetSha256 = sha256(sorted.map((a) => `${a.name}\t${a.sha256}\n`).join(''))
  const datasetSha256 = sha256(
    JSON.stringify({
      source: manifest.source.sha256,
      rulesVersion: manifest.extraction.rulesVersion,
      artifacts: sorted.map((a) => [a.name, a.sha256]),
    }),
  )
  const datasetVersion = `local-extract.fy${manifest.coverage.fiscalYear}.r${manifest.extraction.rulesVersion}.${datasetSha256.slice(0, 12)}`
  return { artifactSetSha256, datasetSha256, datasetVersion }
}

async function readAll(reader: PayloadReader) {
  const names = ['manifest.json', ...ARTIFACTS] as const
  try {
    const bytes = await Promise.all(names.map((n) => reader.read(n)))
    return Object.fromEntries(names.map((n, i) => [n, bytes[i]])) as Record<(typeof names)[number], Uint8Array>
  } catch {
    throw new DatasetIntegrityError('unreadable', 'a payload or the manifest could not be read')
  }
}

/** Read, verify and index the local extract. Throws DatasetIntegrityError on any disagreement. */
export async function loadLocalDataset(reader: PayloadReader = fileReader()): Promise<DatasetOf<LocalDatasetRef>> {
  const files = await readAll(reader)

  const parsedManifest = Manifest.safeParse(parseJson('manifest.json', files['manifest.json']))
  if (!parsedManifest.success) throw new DatasetIntegrityError('manifest-shape', 'manifest.json does not have the expected shape')
  const manifest = parsedManifest.data

  // 2. Every artifact listed once, and the bytes are the bytes the manifest describes.
  const listed = new Map(manifest.artifacts.map((a) => [a.name, a]))
  if (listed.size !== manifest.artifacts.length || listed.size !== ARTIFACTS.length || !ARTIFACTS.every((n) => listed.has(n))) {
    throw new DatasetIntegrityError('artifact-list', 'the manifest must list parcels.json, sales.json and details.json, once each')
  }
  for (const name of ARTIFACTS) {
    const entry = listed.get(name)!
    if (sha256(files[name]) !== entry.sha256) throw new DatasetIntegrityError('artifact-digest', `${name} does not match its manifest digest`)
    if (files[name].byteLength !== entry.bytes) throw new DatasetIntegrityError('artifact-size', `${name} does not match its manifest size`)
  }

  // 3. The identity is a function of the source, the rules and the artifacts. Recompute it.
  const identity = recomputeIdentity(manifest)
  if (
    identity.artifactSetSha256 !== manifest.identity.artifactSetSha256 ||
    identity.datasetSha256 !== manifest.identity.datasetSha256 ||
    identity.datasetVersion !== manifest.datasetVersion
  ) {
    throw new DatasetIntegrityError('identity', 'the manifest identity does not follow from its source, rules and artifacts')
  }

  // 4–6. Runtime shape, coverage and counts, then the reference, the indices and the freeze.
  const c = manifest.coverage
  return constructDataset({
    coverage: { fiscalYear: c.fiscalYear, valuationDate: c.valuationDate, zips: c.zips },
    payloads: {
      parcels: parseJson('parcels.json', files['parcels.json']),
      sales: parseJson('sales.json', files['sales.json']),
      details: parseJson('details.json', files['details.json']),
    },
    verify: (counts) => {
      for (const name of ARTIFACTS) {
        if (listed.get(name)!.records !== counts[name]) throw new DatasetIntegrityError('record-count', `${name} holds a different number of records than the manifest lists`)
      }
    },
    ref: () => {
      const ref = DatasetRef.safeParse({
        source: 'local-extract',
        datasetVersion: manifest.datasetVersion,
        fiscalYear: c.fiscalYear,
        valuationDate: c.valuationDate,
        generatedOn: manifest.run.extractedOn,
        zips: c.zips,
        hasSalePrices: true,
      })
      // The real loader produces local-extract provenance and nothing else.
      if (!ref.success || ref.data.source !== 'local-extract') throw new DatasetIntegrityError('manifest-shape', 'the manifest does not yield a valid dataset reference')
      return ref.data
    },
    identity: { datasetSha256: identity.datasetSha256, artifactSetSha256: identity.artifactSetSha256 },
  })
}

export interface DatasetConstruction<R extends RegistryDatasetRef> {
  /** The fiscal year, valuation date and ZIPs the payloads must cover. */
  coverage: { fiscalYear: number; valuationDate: string; zips: readonly string[] }
  /** Decoded parcels, sales and details payloads, in the extract's compact format. Validated here. */
  payloads: { parcels: unknown; sales: unknown; details: unknown }
  /** Further checks on the parsed record counts, run after coverage and before the reference is built. */
  verify?: (counts: Record<ArtifactName, number>) => void
  /** The reference evidence will cite. Built only once every check has passed. */
  ref: () => R
  identity: { datasetSha256: string; artifactSetSha256: string }
}

/**
 * Validate decoded payloads, check them against their coverage, and build the
 * frozen, indexed dataset. Shared by the local-extract loader and the synthetic
 * demonstration source; the caller decides what the reference says.
 */
export function constructDataset<R extends RegistryDatasetRef>(input: DatasetConstruction<R>): DatasetOf<R> {
  // Runtime shape.
  const parcels = checkPayload(ParcelsPayload, 'parcels.json', input.payloads.parcels)
  const sales = checkPayload(SalesPayload, 'sales.json', input.payloads.sales)
  const details = checkPayload(DetailsPayload, 'details.json', input.payloads.details)

  // Coverage and counts.
  const c = input.coverage
  if (c.valuationDate !== valuationDateOf(c.fiscalYear)) {
    throw new DatasetIntegrityError('coverage', 'the valuation date is not January 1 before the fiscal year')
  }
  for (const [name, p] of [['parcels.json', parcels], ['sales.json', sales]] as const) {
    if (p.fy !== c.fiscalYear || p.valuationDate !== c.valuationDate) {
      throw new DatasetIntegrityError('coverage', `${name} is for a different fiscal year or valuation date than the manifest`)
    }
  }
  if (JSON.stringify(parcels.zips) !== JSON.stringify(c.zips)) throw new DatasetIntegrityError('coverage', 'parcels.json covers other ZIPs than the manifest')
  input.verify?.({
    'parcels.json': parcels.parcels.length,
    'sales.json': sales.sales.length,
    'details.json': Object.keys(details).length,
  })

  const ref = input.ref()
  if (ref.fiscalYear !== c.fiscalYear || ref.valuationDate !== c.valuationDate) {
    throw new DatasetIntegrityError('coverage', 'the dataset reference describes another fiscal year or valuation date')
  }

  // Index once, then freeze everything reachable. Records are widened exactly as
  // the browser widens them (src/data/index.ts). The indices are FrozenIndexes:
  // Object.freeze does nothing to a Map's contents, and a replaced record would
  // otherwise be issued as verified evidence under the verified identity.
  const records = deepFreeze(parcels.parcels.map((row) => widen(row, parcels.fy, parcels.luDesc)))
  const byPidEntries = new Map<string, Property>()
  for (const record of records) {
    if (byPidEntries.has(record.pid)) throw new DatasetIntegrityError('payload-shape', 'a parcel id appears twice in parcels.json')
    byPidEntries.set(record.pid, record)
  }
  const salesLists = new Map<string, Sale[]>()
  for (const row of sales.sales) {
    const sale: Sale = { date: row.d, price: row.v, docType: row.t, armsLength: row.al === 1, note: row.n }
    const list = salesLists.get(row.p)
    if (list) list.push(sale)
    else salesLists.set(row.p, [sale])
  }
  const salesByPid = new FrozenIndex<string, readonly Sale[]>(deepFreeze([...salesLists]))
  const detailByPid = new FrozenIndex<string, ParcelDetail>(deepFreeze(Object.entries(details) as [string, ParcelDetail][]))

  return deepFreeze({
    // A copy: the caller keeps no reference into what evidence will cite.
    ref: structuredClone(ref) as R,
    fiscalYear: c.fiscalYear,
    valuationDate: c.valuationDate,
    zips: [...c.zips],
    records,
    byPid: new FrozenIndex(byPidEntries),
    salesByPid,
    detail: (pid: string) => detailByPid.get(pid) ?? null,
    identity: { datasetSha256: input.identity.datasetSha256, artifactSetSha256: input.identity.artifactSetSha256 },
  })
}

/** Load once and share. A failure is not cached: the next call tries again. */
export function onceDataset(load: () => Promise<LocalDataset> = () => loadLocalDataset()): () => Promise<LocalDataset> {
  let pending: Promise<LocalDataset> | null = null
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null
      throw error
    })
    return pending
  }
}
