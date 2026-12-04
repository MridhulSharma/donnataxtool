import { deepFreeze } from '../../server/registry/immutable'
import type { Property } from '../../src/lib/types'
import type { Method, MethodContext, ScoredTarget } from './types'
import { pairedComparison, summarize } from './metrics'

export const REMODEL_STRATA = ['at-or-after-cutoff', 'before-cutoff', 'unrecorded', 'invalid-year'] as const
export type RemodelStratum = (typeof REMODEL_STRATA)[number]
/** Year-only information: the entire cutoff year is conservatively flagged. */
export function remodelStratum(p: Pick<Property, 'remodel'>, cutoff: string): RemodelStratum {
  if (p.remodel === null) return 'unrecorded'
  if (!Number.isSafeInteger(p.remodel) || p.remodel! <= 0 || p.remodel! > 9999) return 'invalid-year'
  return p.remodel! >= Number(cutoff.slice(0, 4)) ? 'at-or-after-cutoff' : 'before-cutoff'
}
export function maskRemodel(context: MethodContext): MethodContext {
  const mask = (p: Readonly<Property>) => remodelStratum(p, context.cutoff) === 'at-or-after-cutoff' ? { ...p, remodel: null } : { ...p }
  return Object.freeze({ ...context, subject: deepFreeze(mask(context.subject)), pool: deepFreeze(context.pool.map(mask)) })
}
/** Preserve the actual estimator; only transform the one available characteristic. */
export function remodelSensitivityMethods(methods: readonly Method[]): Method[] {
  return [...methods, ...methods.map(m => ({
    id: `${m.id}.remodel-masked`, description: `${m.description}; remodel year at/after cutoff masked on subject and entire pool`,
    parameters: { ...m.parameters, remodelSensitivity: { rule: 'recorded-year >= cutoff-year -> null', scope: 'subject-and-comparable-training-pool', resolution: 'year-only, entire cutoff year masked' } },
    estimate: (context: MethodContext) => m.estimate(maskRemodel(context)),
  }))]
}
export const inConservativeCohort = (r: ScoredTarget) => r.remodelStratum === 'before-cutoff' || r.remodelStratum === 'unrecorded'
export function remodelCohorts(rows: readonly ScoredTarget[]) {
  const retained = rows.filter(inConservativeCohort), summary = summarize(retained)
  return { byStratum: REMODEL_STRATA.map(stratum => ({ stratum, summary: summarize(rows.filter(r => r.remodelStratum === stratum)) })),
    conservative: { rule: 'exclude recorded remodel at/after cutoff and invalid years; unknown years retained explicitly',
      fullEligibleTargets: rows.length, retainedTargets: retained.length, excludedTargets: rows.length - retained.length,
      unrecordedRetained: retained.filter(r => r.remodelStratum === 'unrecorded').length,
      retainedRate: rows.length ? retained.length / rows.length : null,
      estimatesOverFullEligibleTargets: rows.length ? summary.estimated / rows.length : null, summary } }
}
export function remodelComparisons(left: readonly ScoredTarget[], right: readonly ScoredTarget[], bootstrap: { repetitions: number; seed: number }) {
  return { byStratum: REMODEL_STRATA.map(stratum => ({ stratum, ...pairedComparison(left.filter(r => r.remodelStratum === stratum), right.filter(r => r.remodelStratum === stratum), bootstrap) })),
    conservative: pairedComparison(left.filter(inConservativeCohort), right.filter(inConservativeCohort), bootstrap) }
}
