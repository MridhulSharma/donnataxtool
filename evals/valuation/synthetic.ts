/** Entirely fictional benchmark fixture, separate from the assisted-mode demo. */
import type { Property, Sale } from '../../src/lib/types'
import type { BenchmarkConfig, BenchmarkData } from './types'
import { digest } from './data'
export function syntheticProperty(pid: string, overrides: Partial<Property> = {}): Property {
  return { pid, addr: 'FICTIONAL BENCHMARK', zip: '00000', la: 1000, areaSrc: 'living', yr: 1920,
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
  const hash = digest({ properties, sales: [...salesByPid] })
  return { info: { kind: 'synthetic', datasetVersion: 'synthetic.valuation-benchmark.v1', datasetSha256: hash, artifactSetSha256: hash, manifestSha256: null, sourceSha256: null, extractionRulesVersion: null,
    extractionDate: null, characteristicsObservedOn: null, assessmentFiscalYear: 2026, assessmentValuationDate: '2025-01-01', zips: ['00000'] }, properties, salesByPid }
}
export const SYNTHETIC_CONFIG: BenchmarkConfig = { version: 1, developmentYears: [2024], assessmentYears: [2025], propertyClasses: ['R1', 'CD'], bootstrap: { repetitions: 200, seed: 90210 } }
