import type { Property, Sale } from '../../src/lib/types'

export interface DatasetInfo {
  kind: 'synthetic' | 'verified-local-extract'
  datasetVersion: string
  datasetSha256: string
  artifactSetSha256: string
  manifestSha256: string | null
  sourceSha256: string | null
  extractionRulesVersion: number | null
  extractionDate: string | null
  /** Source observation date, NOT the extraction or assessment valuation date. */
  characteristicsObservedOn: string | null
  assessmentFiscalYear: number
  assessmentValuationDate: string
  zips: readonly string[]
}
export interface BenchmarkData {
  info: DatasetInfo
  properties: readonly Property[]
  salesByPid: ReadonlyMap<string, readonly Sale[]>
}
export interface BenchmarkConfig {
  version: 1
  developmentYears: number[]
  assessmentYears: number[]
  propertyClasses: string[]
  bootstrap: { repetitions: number; seed: number }
  remodelSensitivity?: boolean
}
export type Phase = 'development' | 'assessment'
export interface Target {
  id: string
  pid: string
  transactionDate: string
  propertyClass?: string
  remodelStratum?: import('./sensitivity').RemodelStratum
  observedPrice: number
  cutoff: string
  year: number
}
/** No target transaction date, price, outcome, or full dataset is supplied to a method. */
export interface MethodContext {
  cutoff: string
  subject: Readonly<Property>
  pool: readonly Property[]
  salesByPid: ReadonlyMap<string, readonly Sale[]>
}
export interface Diagnostics {
  comparableCount: number | null
  windowMonths: number | null
  widened: boolean | null
  regime: string | null
  trainingCount: number | null
  coefficients: readonly number[] | null
  annualTrend: number | null
  comparableSales: readonly { pid: string; date: string }[]
}
export type Prediction = Diagnostics & (
  | { status: 'estimated'; estimate: number; range: { low: number; high: number } | null }
  | { status: 'abstained'; reason: string }
)
export interface Method {
  id: string
  description: string
  /** Must fully describe the adapter's fixed configuration, including screening variants. */
  parameters: Record<string, unknown>
  estimate(context: MethodContext): Prediction
}
export interface ScoredTarget extends Target {
  prediction: Prediction
}
