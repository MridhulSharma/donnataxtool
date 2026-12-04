import { expect, it } from 'vitest'
import { methods } from './candidates'
import { isolatedContext } from '../../split'
import { productionPrediction } from '../../methods'
import { runBenchmark } from '../../benchmark'
import { syntheticScenario, SYNTHETIC_CONFIG, fixtureId } from '../../synthetic'
import { TUNING } from '../../../../src/lib/valuation'
it('predeclares baseline and exactly five distinct alternatives without changing production tuning', () => {
  expect(methods).toHaveLength(6); expect(new Set(methods.map(m => m.id)).size).toBe(6)
  expect(TUNING).toMatchObject({ minComps: 3, maxMiles: 1, areaTolerance: .25, windows: [12, 24, 36, 48] })
})
it('baseline calls actual production; time/count guards abstain instead of creating another estimator', () => {
  const c = isolatedContext(syntheticScenario(), { pid: fixtureId('A'), cutoff: '2025-01-01' })
  expect(methods[0].estimate(c)).toEqual(productionPrediction(c))
  expect(methods[1].estimate(c)).toMatchObject({ status: 'abstained', reason: 'screen-window-12' })
  expect(methods[2].estimate(c)).toEqual(productionPrediction(c))
  expect(methods[3].estimate(c)).toMatchObject({ status: 'abstained', reason: 'screen-selected-grid-min5' })
})
it('every alternative retains the same target IDs and explicit abstentions', () => {
  const r = runBenchmark(syntheticScenario(), { ...SYNTHETIC_CONFIG, bootstrap: { repetitions: 0, seed: 90210 } }, methods, 'assessment')
  for (const m of r.methods) { expect(m.rows.map(r => r.id)).toEqual(r.methods[0].rows.map(r => r.id)); expect(m.errors).toEqual([]) }
})

it('handoff fixes the selected baseline, exploratory challenger and baseline-only masking', async () => {
  const { methods: handoff } = await import('./assessment-methods')
  expect(handoff.map(method => method.id)).toEqual(['production-auto', 'area-pool-20pct', 'production-auto.remodel-masked'])
  expect(handoff[0]).toBe(methods[0])
})
