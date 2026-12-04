/** Entirely fictional benchmark fixture, separate from the assisted-mode demo. */
import type { Property, Sale } from '../../src/lib/types'
import type { BenchmarkConfig, BenchmarkData } from './types'
import { digest } from './data'
/** Stable fictional ten-digit IDs; labels are fixture conveniences, never production IDs. */
export function fixtureId(label: string): string {
  if (/^[0-9]{10}$/.test(label)) return label
  const fixed: Record<string, string> = { C1: '9900000001', C2: '9900000002', C3: '9900000003', A: '9900000101', B: '9900000102', D: '9900000103', E: '9900000104', T: '9900000201' }
  if (fixed[label]) return fixed[label]
  if (/^C[0-9]{3}$/.test(label)) return String(9900010000 + Number(label.slice(1)))
  return String(9950000000 + Number.parseInt(digest(label).slice(0, 8), 16) % 50000000)
}
export function syntheticProperty(pid: string, overrides: Partial<Property> = {}): Property {
  return { pid: fixtureId(pid), addr: 'FICTIONAL BENCHMARK', zip: '00000', la: 1000, areaSrc: 'living', yr: 1920,
    lv: null, bv: null, tv: 999999, gt: null, ex: null, lu: 'R1', luDesc: null, fy: 2026,
    src: 'local', lot: null, cond: 'A', remodel: null, beds: null, baths: null, units: 1,
    lat: 42.33, lon: -70.8, ownerOcc: null, ...overrides }
}
export function syntheticSale(date: string, price: number, armsLength = true): Sale {
  return { date, price, armsLength, docType: 'DEED', note: null }
}
export function syntheticScenario(): BenchmarkData {
  const properties = ['C1', 'C2', 'C3', 'A', 'B', 'D', 'E'].map(pid => syntheticProperty(pid, ['D', 'E'].includes(pid) ? { lu: 'CD' } : {}))
  const salesByPid = new Map<string, Sale[]>([
    ['C1', [syntheticSale('2023-07-01', 100000)]], ['C2', [syntheticSale('2023-07-01', 200000)]], ['C3', [syntheticSale('2023-07-01', 300000)]],
    ['D', [syntheticSale('2024-06-01', 80000)]], ['A', [syntheticSale('2025-06-01', 250000)]], ['B', [syntheticSale('2025-07-01', 400000)]], ['E', [syntheticSale('2025-08-01', 90000)]],
  ])
  const indexed = new Map([...salesByPid].map(([label, sales]) => [fixtureId(label), sales]))
  const hash = digest({ properties, sales: [...indexed] })
  return { info: { kind: 'synthetic', datasetVersion: 'synthetic.valuation-benchmark.v2', datasetSha256: hash, artifactSetSha256: hash, manifestSha256: null, sourceSha256: null, extractionRulesVersion: null,
    extractionDate: null, characteristicsObservedOn: null, assessmentFiscalYear: 2026, assessmentValuationDate: '2025-01-01', zips: ['00000'] }, properties, salesByPid: indexed }
}
export const SYNTHETIC_CONFIG: BenchmarkConfig = { version: 1, developmentYears: [2024], assessmentYears: [2025], propertyClasses: ['R1', 'CD'], bootstrap: { repetitions: 200, seed: 90210 } }
