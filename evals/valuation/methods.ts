import { TUNING, valueBySales } from '../../src/lib/valuation'
import { assertIsolated } from './split'
import type { Diagnostics, Method, MethodContext, Prediction } from './types'

export function productionPrediction(context: MethodContext, initialWindowOnly = false): Prediction {
  assertIsolated(context)
  const result = valueBySales({ subject: { ...context.subject }, pool: context.pool, salesByPid: context.salesByPid,
    valuationDate: context.cutoff, fiscalYear: Number(context.cutoff.slice(0, 4)) + 1 })
  const valued = result.status === 'valued', comps = valued ? result.comps : result.nearMisses
  const diagnostics: Diagnostics = {
    comparableCount: valued ? comps.length : result.found, windowMonths: result.windowMonths,
    widened: result.windowMonths > TUNING.windows[0], regime: valued ? result.model.method : null,
    trainingCount: valued ? result.model.trainingCount : null,
    coefficients: valued ? result.model.fit?.coefficients ?? null : null,
    annualTrend: valued ? result.model.annualTrend : null,
    comparableSales: comps.map(c => ({ pid: c.property.pid, date: c.sale.date })),
  }
  if (!valued) return { ...diagnostics, status: 'abstained', reason: 'insufficient-sales' }
  if (initialWindowOnly && result.windowMonths > TUNING.windows[0]) return { ...diagnostics, status: 'abstained', reason: 'requires-wider-window' }
  return { ...diagnostics, status: 'estimated', estimate: result.indicatedValue, range: { low: result.low, high: result.high } }
}
/** Production automatic regime selection; no cloned algorithm, changed defaults or global mutations. */
export function baselineMethods(): Method[] {
  return [
    { id: 'production-auto', description: 'Actual valueBySales, with benchmark-only temporal/parcel isolation', parameters: { tuning: TUNING }, estimate: c => productionPrediction(c) },
    { id: 'production-initial-window', description: 'Same production result, but abstain if the existing 12-month window had to widen', parameters: { tuning: TUNING, initialWindowOnly: true }, estimate: c => productionPrediction(c, true) },
  ]
}
export const unavailableDiagnostics = (): Diagnostics => ({ comparableCount: null, windowMonths: null, widened: null, regime: null, trainingCount: null, coefficients: null, annualTrend: null, comparableSales: [] })
