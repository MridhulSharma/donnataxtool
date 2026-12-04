import { expect, it } from 'vitest'
import { isolatedContext, assertIsolated } from './split'
import { maskRemodel, remodelStratum, remodelSensitivityMethods } from './sensitivity'
import { runBenchmark } from './benchmark'
import { baselineMethods, unavailableDiagnostics } from './methods'
import { fixtureId as id, syntheticProperty as property, syntheticSale as sale, syntheticScenario, SYNTHETIC_CONFIG } from './synthetic'
import type { Method } from './types'

it.each([[2025, 'at-or-after-cutoff'], [2026, 'at-or-after-cutoff'], [2024, 'before-cutoff'], [null, 'unrecorded'], [0, 'invalid-year']] as const)('classifies remodel year %s without claiming missing means no remodel', (year, expected) => {
  expect(remodelStratum({ remodel: year }, '2025-01-01')).toBe(expected)
})
it('masking applies to subject and entire comparable/training pool, preserving all other data and isolation', () => {
  const d = syntheticScenario(); d.properties = d.properties.map(p => ({ ...p, remodel: p.pid === id('C2') ? 2010 : p.pid === id('C3') ? null : 2025 }))
  const c = isolatedContext(d, { pid: id('A'), cutoff: '2025-01-01' }), before = JSON.stringify(d.properties), masked = maskRemodel(c)
  expect(masked.subject.remodel).toBeNull(); expect(masked.pool.find(p => p.pid === id('C1'))!.remodel).toBeNull()
  expect(masked.pool.find(p => p.pid === id('C2'))!.remodel).toBe(2010); expect(masked.pool.find(p => p.pid === id('C3'))!.remodel).toBeNull()
  expect(masked.salesByPid).toBe(c.salesByPid); expect(masked.subject.la).toBe(c.subject.la); expect(masked.subject.cond).toBe(c.subject.cond)
  expect(Object.isFrozen(masked.pool[0])).toBe(true); expect(() => assertIsolated(masked)).not.toThrow(); expect(JSON.stringify(d.properties)).toBe(before)
})
it('actual production adapters remain unchanged on the original no-remodel fixture', () => {
  const r = runBenchmark(syntheticScenario(), SYNTHETIC_CONFIG, remodelSensitivityMethods(baselineMethods()), 'assessment')
  expect(r.methods).toHaveLength(4)
  expect(r.methods[0].rows.map(r => r.prediction)).toEqual(r.methods[2].rows.map(r => r.prediction))
  expect(r.methods[0].summary).toMatchObject({ estimated: 2, accuracy: { maeDollars: 125000, mapePct: 35 } })
})
it('strata and conservative cohorts use fixed target IDs, paired metrics and explicit full-cohort denominators', () => {
  const d = syntheticScenario(); d.properties = d.properties.map(p => ({ ...p, remodel: p.pid === id('A') ? 2025 : p.pid === id('B') ? 2010 : null }))
  const fixture: Method = { id: 'fixture', description: 'Hand-calculable characteristic sensitivity', parameters: {}, estimate: c => ({ ...unavailableDiagnostics(), status: 'estimated', estimate: c.subject.remodel === 2025 ? 300000 : 200000, range: null }) }
  const r = runBenchmark(d, SYNTHETIC_CONFIG, remodelSensitivityMethods([fixture]), 'assessment'), a = r.methods[0], b = r.methods[1], c = r.comparisons[0]
  expect(a.rows.map(r => r.id)).toEqual(b.rows.map(r => r.id)); expect(c.commonEstimatedTargets).toBe(3)
  expect(c.deltaRightMinusLeft.signedBiasDollars).toBeCloseTo(-100000 / 3)
  expect(c.remodelCohorts.byStratum.find(g => g.stratum === 'at-or-after-cutoff')!.deltaRightMinusLeft.signedBiasDollars).toBe(-100000)
  expect(a.remodelCohorts.conservative).toMatchObject({ fullEligibleTargets: 3, retainedTargets: 2, excludedTargets: 1, unrecordedRetained: 1, estimatesOverFullEligibleTargets: 2 / 3, summary: { coverageRate: 1 } })
  expect(c.remodelCohorts.conservative.commonEstimatedTargets).toBe(2)
  expect(r.classYearInventory).toEqual([{ year: 2025, propertyClass: 'CD', targets: 1, flaggedRemodel: 0, unknownRemodel: 1 }, { year: 2025, propertyClass: 'R1', targets: 2, flaggedRemodel: 1, unknownRemodel: 0 }])
  expect(r.remodelInputAudit.find(x => x.targetId.startsWith(id('B')))!.inputPoolParcelsFlagged).toBe(1)
  expect(r.trackB.feasible).toBe(false)
})
it('masking changes the real regression adjustment when a future target remodel alters effective age', () => {
  const base = syntheticScenario(), target = property('A', { la: 1500, remodel: 2027 }), pool = [], sales = new Map()
  for (let i = 0; i < 50; i++) {
    const p = property(`C${String(i).padStart(3, '0')}`, { la: 1200 + i % 11 * 60, yr: 1910 + i % 17, cond: (['A', 'G', 'VG'] as const)[i % 3] })
    const dt = new Date(Date.UTC(2025, 0, 1)); dt.setUTCMonth(dt.getUTCMonth() - (i % 40 + 1)); const date = dt.toISOString().slice(0, 10)
    const months = (Date.parse('2025-01-01') - Date.parse(date)) / (30.436875 * 86400000)
    const price = Math.round(Math.exp(6 + .85 * Math.log(p.la!) - .001 * (Number(date.slice(0, 4)) - p.yr!) + .08 * (i % 3 + 2) - .003 * months))
    pool.push(p); sales.set(p.pid, [sale(date, price)])
  }
  sales.set(target.pid, [sale('2025-06-01', 500000)])
  const data = { ...base, properties: [target, ...pool], salesByPid: sales }, methods = remodelSensitivityMethods([baselineMethods()[0]])
  const r = runBenchmark(data, SYNTHETIC_CONFIG, methods, 'assessment'), available = r.methods[0].rows[0].prediction, masked = r.methods[1].rows[0].prediction
  expect(available.regime).toBe('regression-adjusted'); expect(masked.regime).toBe('regression-adjusted')
  if (available.status !== 'estimated' || masked.status !== 'estimated') throw new Error('Expected real regression estimates')
  expect(available.estimate).toBeGreaterThan(masked.estimate); expect(r.comparisons[0].commonEstimatedTargets).toBe(1)
})
