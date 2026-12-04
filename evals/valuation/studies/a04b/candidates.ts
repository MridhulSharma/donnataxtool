/** Predeclared development adapters. Production code and global TUNING are unchanged. */
import { TUNING } from '../../../../src/lib/valuation'
import { milesBetween } from '../../../../src/lib/stats'
import { productionPrediction } from '../../methods'
import type { Method, MethodContext, Prediction } from '../../types'

function refuse(p: Prediction, reason: string): Prediction {
  if (p.status === 'abstained') return p
  const { estimate, range, ...diagnostics } = p; void estimate; void range
  return { ...diagnostics, status: 'abstained', reason }
}
function guarded(id: string, parameters: Record<string, unknown>, guard: (p: Prediction) => boolean): Method {
  return { id, description: 'Actual production result with a declared post-selection abstention guard', parameters: { productionTuning: TUNING, ...parameters }, estimate(c) {
    const p = productionPrediction(c); return p.status === 'estimated' && !guard(p) ? refuse(p, `screen-${id}`) : p
  } }
}
function narrowed(id: string, parameters: Record<string, unknown>, filter: (c: MethodContext) => MethodContext): Method {
  return { id, description: 'Actual production estimator on a narrowed comparable AND regression-training property pool', parameters: { productionTuning: TUNING, scope: 'joint-comparable-and-training-pool', ...parameters }, estimate: c => productionPrediction(filter(c)) }
}
export const methods: Method[] = [
  { id: 'production-auto', description: 'Unchanged production automatic regression/time/unadjusted pipeline', parameters: { productionTuning: TUNING }, estimate: c => productionPrediction(c) },
  guarded('window-12', { postSelectionMaximumMonths: 12 }, p => p.windowMonths !== null && p.windowMonths <= 12),
  guarded('window-24', { postSelectionMaximumMonths: 24 }, p => p.windowMonths !== null && p.windowMonths <= 24),
  guarded('selected-grid-min5', { postSelectionMinimumGridCount: 5 }, p => p.comparableCount !== null && p.comparableCount >= 5),
  narrowed('area-pool-20pct', { poolAreaTolerance: .20 }, c => ({ ...c, pool: c.pool.filter(p => c.subject.la !== null && p.la !== null && Math.abs(p.la - c.subject.la) <= c.subject.la * .20) })),
  narrowed('radius-pool-half-mile', { poolMaxMiles: .5, missingLocation: 'retain-as-production' }, c => ({ ...c, pool: c.pool.filter(p => {
    if (c.subject.lat === null || c.subject.lon === null || p.lat === null || p.lon === null) return true
    return milesBetween({ lat: c.subject.lat, lon: c.subject.lon }, { lat: p.lat, lon: p.lon }) <= .5
  }) })),
]
