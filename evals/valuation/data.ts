import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileReader, loadLocalDataset, type PayloadReader } from '../../server/registry/dataset'
import type { BenchmarkData } from './types'

/** Canonical JSON: configuration and content identities cannot depend on key insertion order. */
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  throw new Error('Provenance must be finite plain JSON')
}
export const digest = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')
export const bytesDigest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

/** Reads analytical artifacts only. Never opens, copies, or extracts a source database. */
export async function loadBenchmarkData(directory: string): Promise<BenchmarkData> {
  return loadBenchmarkReader(fileReader(directory))
}
export async function loadBenchmarkReader(reader: PayloadReader): Promise<BenchmarkData> {
  // Retain exactly the bytes which the existing production loader validates (no second read race).
  const cache = new Map<string, Uint8Array>()
  const retained: PayloadReader = { async read(name) {
    const bytes = new Uint8Array(await reader.read(name)); cache.set(name, bytes); return bytes
  } }
  const dataset = await loadLocalDataset(retained)
  const manifestBytes = cache.get('manifest.json')!
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as { source: { sha256: string }; extraction: { rulesVersion: number } }
  return {
    info: {
      kind: 'verified-local-extract', datasetVersion: dataset.ref.datasetVersion,
      ...dataset.identity, manifestSha256: bytesDigest(manifestBytes), sourceSha256: manifest.source.sha256, extractionRulesVersion: manifest.extraction.rulesVersion,
      extractionDate: dataset.ref.generatedOn, characteristicsObservedOn: null,
      assessmentFiscalYear: dataset.fiscalYear, assessmentValuationDate: dataset.valuationDate, zips: [...dataset.zips],
    },
    properties: dataset.records, salesByPid: dataset.salesByPid,
  }
}
export async function readConfigFile(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}
