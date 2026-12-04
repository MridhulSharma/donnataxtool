import { BENCHMARK_GENERATION } from './generation'
import { remodelCohorts, remodelComparisons, remodelStratum } from './sensitivity'
import * as z from 'zod'
import { performance } from 'node:perf_hooks'
import { digest, canonical } from './data'
import { parseConfig, phaseYears } from './config'
import { assertIsolated, isolatedContext, selectTargets, validDay } from './split'
import { pairedComparison, summarize } from './metrics'
import { unavailableDiagnostics } from './methods'
import type { BenchmarkData, Method, Phase, Prediction, ScoredTarget } from './types'

const positive = z.number().positive(), count = z.int().min(0).nullable()
const Diagnostics = { comparableCount: count, windowMonths: positive.nullable(), widened: z.boolean().nullable(), regime: z.string().nullable(), trainingCount: count,
  coefficients: z.array(z.number()).nullable(), annualTrend: z.number().nullable(), comparableSales: z.array(z.strictObject({ pid: z.string(), date: z.string() })) }
const PredictionSchema = z.discriminatedUnion('status', [
  z.strictObject({ ...Diagnostics, status: z.literal('abstained'), reason: z.string().min(1) }),
  z.strictObject({ ...Diagnostics, status: z.literal('estimated'), estimate: positive, range: z.strictObject({ low: positive, high: positive }).refine(r => r.low <= r.high).nullable() }),
])
export const LIMITATIONS = [
  'Track A is retrospective sensitivity analysis using available snapshot characteristics, not unbiased historical forecasting or appraisal/legal validation.',
  'January 1 values are scored against transactions later in that calendar year. Within-year market movement and sale-date lag are not removed from the observed outcome.',
  'Characteristics may postdate transactions: condition, area and remodel dates can leak retrospective information. Extraction and assessment dates are not characteristic observation timestamps.',
  'Track B is not feasible with this input: no point-in-time characteristic snapshots or predictor availability dates are supplied. Assessment history and recent permits cannot reconstruct them.',
  'The benchmark does not implement A-04a screening independently; it calls accepted production integrity rules without changing source artifacts or screening thresholds.',
  'Coverage applies only to extracted parcels with eligible sales and required characteristics; ZIP-limited, selection/survivorship and transaction-screen biases remain.',
  'Production ranges are adjusted-comp interquartile ranges, not calibrated confidence or prediction intervals.',
  'Remodel masking is a sensitivity analysis only: no pre-remodel characteristics are invented, missing years do not establish absence of remodeling, and other characteristic leakage remains.',
  'The conservative cohort excludes flagged/invalid remodel years but retains unknown years explicitly; it is not a certified leakage-free population.',
  'Method errors are explicit abstentions; coverage and paired populations must accompany accuracy. No automatic winner or threshold selection is performed.',
]
export function methodDescriptors(methods: readonly Method[]) {
  if (!methods.length) throw new Error('At least one method is required')
  const ids = new Set<string>()
  return methods.map(m => {
    if (!/^[a-z0-9][a-z0-9_.-]*$/.test(m.id) || ids.has(m.id) || !m.description || typeof m.estimate !== 'function') throw new Error('Invalid or duplicate method')
    ids.add(m.id); canonical(m.parameters)
    return { id: m.id, description: m.description, parameters: JSON.parse(canonical(m.parameters)) as Record<string, unknown> }
  })
}
export function runBenchmark(data: BenchmarkData, input: unknown, methods: readonly Method[], phase: Phase) {
  const started = performance.now()
  const config = parseConfig(input), descriptors = methodDescriptors(methods), years = phaseYears(config, phase)
  const selection = selectTargets(data, config, years)
  const days = [...data.salesByPid.values()].flatMap(sales => sales.map(s => s.date)).filter(validDay).sort()
  const results = methods.map((method, index) => {
    const rows: ScoredTarget[] = [], errors: { targetId: string; message: string }[] = []
    const begin = performance.now()
    for (const target of selection.targets) {
      const context = isolatedContext(data, target); assertIsolated(context)
      let prediction: Prediction
      try {
        prediction = PredictionSchema.parse(method.estimate(context))
        if (prediction.comparableSales.some(s => s.pid === target.pid || s.date >= target.cutoff || !context.salesByPid.get(s.pid)?.some(x => x.date === s.date))) throw new Error('Returned comparable is outside isolated input')
      } catch (error) {
        errors.push({ targetId: target.id, message: error instanceof Error ? error.message : 'Unknown method error' })
        prediction = { ...unavailableDiagnostics(), status: 'abstained', reason: 'method-error' }
      }
      rows.push({ ...target, prediction })
    }
    const regimes = [...new Set(rows.filter(r => r.prediction.status === 'estimated').map(r => r.prediction.regime ?? 'unspecified'))].sort()
    return { ...descriptors[index], elapsedMs: performance.now() - begin, errors, summary: summarize(rows),
      remodelCohorts: remodelCohorts(rows),
      byClassYear: classYearInventory(selection.targets).map(group => ({ ...group, summary: summarize(rows.filter(r => r.year === group.year && r.propertyClass === group.propertyClass)) })),
      byYear: years.map(year => ({ year, ...summarize(rows.filter(r => r.year === year)) })),
      byRegime: regimes.map(regime => ({ regime, ...summarize(rows.filter(r => r.prediction.status === 'estimated' && (r.prediction.regime ?? 'unspecified') === regime)) })), rows }
  })
  const comparisons = results.flatMap((left, i) => results.slice(i + 1).map(right => ({ leftMethod: left.id, rightMethod: right.id, ...pairedComparison(left.rows, right.rows, config.bootstrap), remodelCohorts: remodelComparisons(left.rows, right.rows, config.bootstrap) })))
  return { benchmarkVersion: BENCHMARK_GENERATION, track: 'A-retrospective-sensitivity', trackB: { feasible: false, reason: LIMITATIONS[3] },
    phase, config, configSha256: digest(config), dataset: data.info,
    transactionPeriod: { availableEarliest: days[0] ?? null, availableLatest: days.at(-1) ?? null, selectedEarliest: selection.targets[0]?.transactionDate ?? null, selectedLatest: selection.targets.at(-1)?.transactionDate ?? null },
    splits: years.map(year => ({ year, cutoff: `${year}-01-01`, training: `transactions strictly before ${year}-01-01, excluding all target-parcel transactions`, targets: [`${year}-01-01`, `${year + 1}-01-01 (exclusive)`] })),
    selection, classYearInventory: classYearInventory(selection.targets),
    remodelInputAudit: selection.targets.map(t => {
      const c = isolatedContext(data, t), flagged = c.pool.filter(p => remodelStratum(p, t.cutoff) === 'at-or-after-cutoff')
      return { targetId: t.id, targetStatus: t.remodelStratum, inputPoolParcelsFlagged: flagged.length, preCutoffTransactionParcelsFlagged: flagged.filter(p => c.salesByPid.has(p.pid)).length }
    }), methods: results, comparisons, elapsedMs: performance.now() - started, limitations: LIMITATIONS }
}
export function classYearInventory(targets: readonly import('./types').Target[]) {
  const groups = new Map<string, { year: number; propertyClass: string; targets: number; flaggedRemodel: number; unknownRemodel: number }>()
  for (const t of targets) {
    const key = `${t.year}/${t.propertyClass}`, g = groups.get(key) ?? { year: t.year, propertyClass: t.propertyClass ?? 'unknown', targets: 0, flaggedRemodel: 0, unknownRemodel: 0 }
    g.targets++; if (t.remodelStratum === 'at-or-after-cutoff') g.flaggedRemodel++; if (t.remodelStratum === 'unrecorded') g.unknownRemodel++
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => a.year - b.year || a.propertyClass.localeCompare(b.propertyClass))
}
export type BenchmarkResult = ReturnType<typeof runBenchmark>
export function toMarkdown(report: BenchmarkResult): string {
  const format = (n: number | null) => n === null ? 'unknown' : n.toFixed(3)
  const lines = ['# Retrospective valuation benchmark', '', `Track A; phase: **${report.phase}**. Track B: **not feasible**.`,
    `Dataset: ${report.dataset.datasetVersion}; extraction: ${report.dataset.extractionDate ?? 'unknown'}; characteristics observed on: ${report.dataset.characteristicsObservedOn ?? 'unknown'}.`,
    `Configuration SHA-256: ${report.configSha256}`, '', '| Method | Targets | Estimates | Coverage | MAE $ | MAPE % | Bias $ | Range coverage | Mean width $ |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |']
  for (const m of report.methods) { const s = m.summary; lines.push(`| ${m.id} | ${s.eligibleTargets} | ${s.estimated} | ${format(s.coverageRate)} | ${format(s.accuracy.maeDollars)} | ${format(s.accuracy.mapePct)} | ${format(s.accuracy.signedBiasDollars)} | ${format(s.ranges.coverageRate)} | ${format(s.ranges.averageWidthDollars)} |`) }
  lines.push('', 'Each row uses its own estimated population. Paired comparisons below use only common estimates. Rates are fractions; MAPE is percent. Relative range width uses observed sale price.', '')
  for (const c of report.comparisons) lines.push(`- ${c.rightMethod} minus ${c.leftMethod}: ${c.commonEstimatedTargets} common targets / ${c.commonParcels} parcels; paired MAE change $${format(c.deltaRightMinusLeft.maeDollars)}; own-population coverage change ${format(c.ownPopulationCoverageDelta)}. ${c.bootstrap.limitation}`)
  lines.push('', 'Remodel sensitivity and cohort accounting (unknown remodel years do not prove no remodeling):', '')
  for (const m of report.methods) { const c = m.remodelCohorts.conservative; lines.push(`- ${m.id}: conservative cohort ${c.retainedTargets}/${c.fullEligibleTargets}; excluded ${c.excludedTargets}; unknown remodel retained ${c.unrecordedRetained}; within-cohort estimate coverage ${format(c.summary.coverageRate)}; estimates/full eligible ${format(c.estimatesOverFullEligibleTargets)}.`) }
  lines.push('', 'Class-year eligible target counts:', '', ...report.classYearInventory.map(g => `- ${g.year} ${g.propertyClass}: ${g.targets} targets; ${g.flaggedRemodel} flagged remodel; ${g.unknownRemodel} unrecorded remodel.`))
  lines.push('', `Runtime: ${report.elapsedMs.toFixed(1)} ms (local benchmark execution, not model inference). Full metrics, exclusions, predictions, parameters and bootstrap intervals are in report.json.`, '', ...report.limitations.map(s => `- ${s}`), '')
  return lines.join('\n')
}
