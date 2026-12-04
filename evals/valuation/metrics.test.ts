import { expect, it } from 'vitest'
import { summarize, pairedComparison } from './metrics'
import { unavailableDiagnostics, baselineMethods } from './methods'
import { runBenchmark } from './benchmark'
import { syntheticScenario, SYNTHETIC_CONFIG } from './synthetic'
import type { ScoredTarget } from './types'
function row(id: string, observedPrice: number, estimate: number | null, low?: number, high?: number): ScoredTarget {
  return { id, pid: id.split('/')[0], transactionDate: '2025-06-01', cutoff: '2025-01-01', year: 2025, observedPrice,
    prediction: estimate === null ? { ...unavailableDiagnostics(), status: 'abstained', reason: 'test-shortfall' }
      : { ...unavailableDiagnostics(), comparableCount: 3, widened: false, status: 'estimated', estimate, range: low === undefined ? null : { low, high: high! } } }
}
it('independently calculable errors, coverage, range endpoints and width', () => {
  const s = summarize([row('a', 100, 80, 75, 100), row('b', 200, 260, 210, 290), row('c', 100, null)])
  expect(s.accuracy).toMatchObject({ maeDollars: 40, medianAbsoluteErrorDollars: 40, mapePct: 25, medianAbsolutePercentageErrorPct: 25, signedBiasDollars: 20 })
  expect(s.accuracy.rmseDollars).toBeCloseTo(Math.sqrt(2000), 10)
  expect(s.coverageRate).toBe(2 / 3); expect(s.abstentionRate).toBe(1 / 3); expect(s.abstentionReasons).toEqual({ 'test-shortfall': 1 })
  expect(s.ranges).toMatchObject({ evaluated: 2, coverageRate: .5, belowRate: .5, aboveRate: 0, averageWidthDollars: 52.5, medianWidthDollars: 52.5, averageRelativeWidth: .325, medianRelativeWidth: .325 })
  expect(s.comparableCounts).toEqual({ known: 2, unknown: 1, min: 3, median: 3, p90: 3, max: 3 })
})
it('zero, negative, invalid target prices never enter percentage/coverage denominators', () => {
  const s = summarize([row('a', 0, 100), row('b', -20, 100), row('c', NaN, 100), row('d', Infinity, 100), row('e', 100, 100)])
  expect(s.eligibleTargets).toBe(1); expect(s.invalidTargetPrices).toBe(4); expect(s.accuracy.mapePct).toBe(0)
})
it('empty and all-abstention accuracy remain unavailable while measured coverage remains zero', () => {
  const empty = summarize([]), abstain = summarize([row('a', 100, null)])
  expect(empty.coverageRate).toBeNull(); expect(empty.accuracy.maeDollars).toBeNull(); expect(empty.ranges.averageWidthDollars).toBeNull()
  expect(abstain.coverageRate).toBe(0); expect(abstain.abstentionRate).toBe(1); expect(abstain.accuracy.rmseDollars).toBeNull(); expect(abstain.comparableCounts.median).toBeNull()
})
it('reports missing ranges separately from measured zero-width ranges', () => {
  const s = summarize([row('a', 100, 100), row('b', 100, 100, 100, 100), row('c', 100, 120, 110, 130)])
  expect(s.ranges).toMatchObject({ unavailable: 1, evaluated: 2, coverageRate: .5, belowRate: .5, averageWidthDollars: 10 })
})
it('paired accuracy uses common estimated population, preserving own-population coverage differences', () => {
  const a = [row('a', 100, 50), row('b', 100, 100), row('c', 100, 1000)], b = [row('a', 100, 80), row('b', 100, 110), row('c', 100, null)]
  const c = pairedComparison(a, b, { repetitions: 200, seed: 123 })
  expect(c.commonEstimatedTargets).toBe(2); expect(c.targetIds).toEqual(['a', 'b']); expect(c.left.accuracy.maeDollars).toBe(25); expect(c.right.accuracy.maeDollars).toBe(15)
  expect(c.deltaRightMinusLeft.maeDollars).toBe(-10); expect(c.ownPopulationCoverageDelta).toBeCloseTo(-1 / 3)
  expect(summarize(a).accuracy.maeDollars).not.toBe(c.left.accuracy.maeDollars)
})
it('fixed-seed bootstrap resamples parcels, preserving multiple transactions within each cluster', () => {
  const a = [row('p/1', 100, 50), row('p/2', 100, 60), row('q/1', 100, 90), row('r/1', 100, 100)]
  const b = [row('p/1', 100, 80), row('p/2', 100, 90), row('q/1', 100, 120), row('r/1', 100, 140)]
  const options = { repetitions: 300, seed: 77 }, one = pairedComparison(a, b, options)
  expect(pairedComparison(a, b, options)).toEqual(one); expect(one.commonEstimatedTargets).toBe(4); expect(one.commonParcels).toBe(3)
  // Cluster deltas: P=-60/2, Q=10/1, R=40/1. For 300 seed-77 draws,
  // ranks 7 and 8 are -30 and -22: percentile rank 7.475 gives -26.2.
  expect(one.bootstrap.intervals.maeDollars?.low).toBeCloseTo(-26.2, 10)
  expect(one.bootstrap.intervals.maeDollars?.high).toBe(40); expect(one.bootstrap.performed).toBe(300)
  expect(pairedComparison(a, b, { ...options, seed: 15 }).bootstrap).not.toEqual(one.bootstrap)
})
it('empty intersections, disabled bootstrap and one paired parcel yield no uncertainty claim', () => {
  const a = [row('a', 100, 100)], b = [row('a', 100, null)]
  expect(pairedComparison(a, b, { repetitions: 100, seed: 0 }).bootstrap.intervals.maeDollars).toBeNull()
  expect(pairedComparison(a, a, { repetitions: 100, seed: 0 }).bootstrap.performed).toBe(0)
  expect(pairedComparison([...a, row('b', 100, 100)], [...a, row('b', 100, 100)], { repetitions: 0, seed: 0 }).bootstrap.intervals.maeDollars).toBeNull()
})
it('synthetic production smoke has exact independently calculated estimates and abstentions', () => {
  const r = runBenchmark(syntheticScenario(), SYNTHETIC_CONFIG, baselineMethods(), 'assessment'), s = r.methods[0].summary
  expect(s).toMatchObject({ eligibleTargets: 3, estimated: 2, abstained: 1, coverageRate: 2 / 3, accuracy: { maeDollars: 125000, medianAbsoluteErrorDollars: 125000, mapePct: 35, signedBiasDollars: -125000 }, ranges: { coverageRate: .5, averageWidthDollars: 100000 } })
  expect(s.accuracy.rmseDollars).toBeCloseTo(Math.sqrt(21250000000), 6); expect(s.widening.estimatedWithWidening).toBe(2)
  expect(r.methods[1].summary.estimated).toBe(0); expect(r.comparisons[0].commonEstimatedTargets).toBe(0)
  expect(r.trackB.feasible).toBe(false)
})
