import { median, quantile } from '../../src/lib/stats'
import type { ScoredTarget } from './types'
const mean = (a: readonly number[]) => a.length ? a.reduce((s, x) => s + x / a.length, 0) : null
const rate = (n: number, d: number) => d ? n / d : null
const difference = (a: number | null, b: number | null) => a === null || b === null ? null : a - b
const goodPrice = (n: number) => Number.isFinite(n) && n > 0
export function summarize(rows: readonly ScoredTarget[]) {
  const valid = rows.filter(r => goodPrice(r.observedPrice))
  const estimated = valid.filter(r => r.prediction.status === 'estimated' && goodPrice(r.prediction.estimate))
  const errors = estimated.map(r => r.prediction.status === 'estimated' ? r.prediction.estimate - r.observedPrice : 0)
  const absolute = errors.map(Math.abs), percentages = estimated.map((r, i) => absolute[i] / r.observedPrice * 100)
  const maxError = absolute.length ? Math.max(...absolute) : null
  const ranges = estimated.flatMap(r => {
    const p = r.prediction
    return p.status === 'estimated' && p.range && goodPrice(p.range.low) && Number.isFinite(p.range.high) && p.range.high >= p.range.low
      ? [{ width: p.range.high - p.range.low, relative: (p.range.high - p.range.low) / r.observedPrice, below: r.observedPrice < p.range.low, above: r.observedPrice > p.range.high }] : []
  })
  const counts = valid.flatMap(r => r.prediction.comparableCount === null ? [] : [r.prediction.comparableCount])
  const reasons: Record<string, number> = {}
  for (const r of valid) {
    const reason = r.prediction.status === 'abstained' ? r.prediction.reason : !goodPrice(r.prediction.estimate) ? 'invalid-estimate' : null
    if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1
  }
  return {
    eligibleTargets: valid.length, invalidTargetPrices: rows.length - valid.length, estimated: estimated.length,
    abstained: valid.length - estimated.length, coverageRate: rate(estimated.length, valid.length), abstentionRate: rate(valid.length - estimated.length, valid.length), abstentionReasons: reasons,
    accuracy: {
      maeDollars: mean(absolute), medianAbsoluteErrorDollars: median(absolute), mapePct: mean(percentages), medianAbsolutePercentageErrorPct: median(percentages),
      rmseDollars: maxError === null ? null : maxError === 0 ? 0 : maxError * Math.sqrt(mean(errors.map(e => (e / maxError) ** 2))!),
      signedBiasDollars: mean(errors),
    },
    ranges: { evaluated: ranges.length, unavailable: estimated.length - ranges.length,
      coverageRate: rate(ranges.filter(r => !r.below && !r.above).length, ranges.length),
      belowRate: rate(ranges.filter(r => r.below).length, ranges.length), aboveRate: rate(ranges.filter(r => r.above).length, ranges.length),
      averageWidthDollars: mean(ranges.map(r => r.width)), medianWidthDollars: median(ranges.map(r => r.width)),
      averageRelativeWidth: mean(ranges.map(r => r.relative)), medianRelativeWidth: median(ranges.map(r => r.relative)),
    },
    comparableCounts: { known: counts.length, unknown: valid.length - counts.length, min: counts.length ? Math.min(...counts) : null, median: median(counts), p90: quantile(counts, .9), max: counts.length ? Math.max(...counts) : null },
    widening: { estimatedWithWidening: estimated.filter(r => r.prediction.widened === true).length,
      abstentionsAfterWidening: valid.filter(r => r.prediction.status === 'abstained' && r.prediction.widened === true).length,
      estimatedWideningRate: rate(estimated.filter(r => r.prediction.widened === true).length, estimated.length),
      unknown: valid.filter(r => r.prediction.widened === null).length },
  }
}
export function pairedComparison(left: readonly ScoredTarget[], right: readonly ScoredTarget[], bootstrap: { repetitions: number; seed: number }) {
  const byId = new Map(right.map(r => [r.id, r]))
  const paired = left.flatMap(l => {
    const r = byId.get(l.id)
    if (r && (l.pid !== r.pid || l.observedPrice !== r.observedPrice)) throw new Error('Paired target label mismatch')
    return r && goodPrice(l.observedPrice) && l.prediction.status === 'estimated' && r.prediction.status === 'estimated' && goodPrice(l.prediction.estimate) && goodPrice(r.prediction.estimate) ? [{ left: l, right: r }] : []
  })
  const a = summarize(paired.map(r => r.left)), b = summarize(paired.map(r => r.right))
  const deltas = {
    maeDollars: difference(b.accuracy.maeDollars, a.accuracy.maeDollars), mapePct: difference(b.accuracy.mapePct, a.accuracy.mapePct),
    signedBiasDollars: difference(b.accuracy.signedBiasDollars, a.accuracy.signedBiasDollars),
    rangeCoverageRate: difference(b.ranges.coverageRate, a.ranges.coverageRate), averageWidthDollars: difference(b.ranges.averageWidthDollars, a.ranges.averageWidthDollars),
  }
  const groups = new Map<string, typeof paired>()
  for (const p of paired) { const g = groups.get(p.left.pid) ?? []; g.push(p); groups.set(p.left.pid, g) }
  const clusters = [...groups.values()], draws: { maeDollars: number; mapePct: number; signedBiasDollars: number }[] = []
  let state = bootstrap.seed >>> 0
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000 }
  if (clusters.length >= 2) for (let i = 0; i < bootstrap.repetitions; i++) {
    const sample = Array.from({ length: clusters.length }, () => clusters[Math.floor(random() * clusters.length)]).flat()
    const x = summarize(sample.map(r => r.left)).accuracy, y = summarize(sample.map(r => r.right)).accuracy
    draws.push({ maeDollars: y.maeDollars! - x.maeDollars!, mapePct: y.mapePct! - x.mapePct!, signedBiasDollars: y.signedBiasDollars! - x.signedBiasDollars! })
  }
  const interval = (key: keyof typeof deltas & keyof typeof draws[number]) => draws.length ? { low: quantile(draws.map(r => r[key]), .025), high: quantile(draws.map(r => r[key]), .975) } : null
  return {
    commonEstimatedTargets: paired.length, commonParcels: clusters.length, targetIds: paired.map(r => r.left.id), left: a, right: b,
    deltaRightMinusLeft: deltas,
    ownPopulationCoverageDelta: difference(summarize(right).coverageRate, summarize(left).coverageRate),
    bootstrap: { ...bootstrap, performed: draws.length, unit: 'parcel cluster (all common transactions of the sampled parcel)' as const,
      percentile: [2.5, 97.5], intervals: { maeDollars: interval('maeDollars'), mapePct: interval('mapePct'), signedBiasDollars: interval('signedBiasDollars') },
      limitation: clusters.length < 2 || bootstrap.repetitions === 0 ? 'Unavailable: fewer than two paired parcels or bootstrap disabled.' : clusters.length < 30 ? 'Exploratory only: fewer than 30 paired parcels; percentile intervals may be unstable.' : 'Exploratory percentile intervals; no allowance for snapshot bias, model selection or temporal dependence across parcels.' },
  }
}
