import { describe, expect, it } from 'vitest'
import { buildObservations, fitMarketModel, valueBySales } from '../../src/lib/valuation'
import type { Sale, Property } from '../../src/lib/types'
import { isolatedContext, assertIsolated, selectTargets, validDay } from './split'
import { productionPrediction, baselineMethods } from './methods'
import { runBenchmark } from './benchmark'
import { syntheticProperty as property, syntheticSale as sale, syntheticScenario, SYNTHETIC_CONFIG, fixtureId as id } from './synthetic'

function trainingMarket(n: number) {
  const properties: Property[] = [property(id('T'), { la: 1500 })], sales = new Map<string, Sale[]>()
  for (let i = 0; i < n; i++) {
    const p = property(`C${String(i).padStart(3, '0')}`, { la: 1200 + (i % 11) * 60, yr: 1910 + i % 17, cond: (['A', 'G', 'VG'] as const)[i % 3] })
    const date = new Date(Date.UTC(2025, 0, 1)); date.setUTCMonth(date.getUTCMonth() - (i % 40 + 1))
    const day = date.toISOString().slice(0, 10), months = (Date.parse('2025-01-01') - Date.parse(day)) / (30.436875 * 86400000)
    const price = Math.round(Math.exp(6 + .85 * Math.log(p.la!) - .001 * (Number(day.slice(0, 4)) - p.yr!) + .08 * (i % 3 + 2) - .003 * months))
    properties.push(p); sales.set(p.pid, [sale(day, price)])
  }
  sales.set(id('T'), [sale('2025-06-01', 123456)])
  return { ...syntheticScenario(), properties, salesByPid: sales }
}
describe('annual temporal isolation', () => {
  it('strictly excludes cutoff-day and later transactions', () => {
    const data = syntheticScenario()
    data.salesByPid = new Map([[id('C1'), [sale('2024-12-31', 111), sale('2025-01-01', 222), sale('2025-06-01', 333)]]])
    const c = isolatedContext(data, { pid: id('A'), cutoff: '2025-01-01' })
    expect(c.salesByPid.get(id('C1'))?.map(s => s.price)).toEqual([111])
    expect(() => assertIsolated(c)).not.toThrow()
  })
  it('removes the held-out transaction AND all earlier transactions of its parcel from training/pool', () => {
    const data = trainingMarket(40)
    data.salesByPid = new Map([...data.salesByPid, [id('T'), [sale('2024-01-01', 99999999), sale('2025-06-01', 123456)]]])
    const c = isolatedContext(data, { pid: id('T'), cutoff: '2025-01-01' })
    expect(c.salesByPid.has(id('T'))).toBe(false); expect(c.pool.some(p => p.pid === id('T'))).toBe(false)
    expect(buildObservations(c.pool, c.salesByPid, c.cutoff, 'R1')).toHaveLength(40)
  })
  it('regression fitting uses only eligible historical inputs, unaffected by poison future/target prices', () => {
    const data = trainingMarket(50), target = { pid: id('T'), cutoff: '2025-01-01' }
    const clean = productionPrediction(isolatedContext(data, target))
    expect(clean.regime).toBe('regression-adjusted'); expect(clean.trainingCount).toBe(50)
    const entries = [...data.salesByPid].map(([pid, rows]) => [pid, [...rows, sale('2025-02-01', 999999999)]] as const)
    entries.push([id('T'), [sale('2020-01-01', 1), sale('2024-12-31', 999999999), sale('2025-06-01', 999999999)]])
    const poisoned = { ...data, salesByPid: new Map(entries) }
    expect(productionPrediction(isolatedContext(poisoned, target))).toEqual(clean)
    const c = isolatedContext(data, target), expected = fitMarketModel(buildObservations(c.pool, c.salesByPid, c.cutoff, 'R1'))
    expect(clean.coefficients).toEqual(expected.fit?.coefficients)
  })
  it('time-adjustment fitting also remains isolated', () => {
    const data = trainingMarket(20), target = { pid: id('T'), cutoff: '2025-01-01' }
    const clean = productionPrediction(isolatedContext(data, target))
    expect(clean.regime).toBe('time-adjusted'); expect(clean.trainingCount).toBe(20)
    const polluted = { ...data, salesByPid: new Map([...data.salesByPid, [id('T'), Array.from({ length: 50 }, () => sale('2024-12-01', 1))]]) }
    expect(productionPrediction(isolatedContext(polluted, target))).toEqual(clean)
  })
  it('calls the actual production algorithm, preserving its result instead of a reimplementation', () => {
    const c = isolatedContext(trainingMarket(40), { pid: id('T'), cutoff: '2025-01-01' })
    const direct = valueBySales({ subject: { ...c.subject }, pool: c.pool, salesByPid: c.salesByPid, valuationDate: c.cutoff, fiscalYear: 2026 })
    if (direct.status !== 'valued') throw new Error('Expected valued fixture')
    expect(productionPrediction(c)).toMatchObject({ estimate: direct.indicatedValue, range: { low: direct.low, high: direct.high }, regime: direct.model.method })
  })
  it('does not give adapters target prices, dates, addresses, assessed values or mutable maps', () => {
    const data = syntheticScenario(), c = isolatedContext(data, { pid: id('A'), cutoff: '2025-01-01' })
    expect(Object.keys(c).sort()).toEqual(['cutoff', 'pool', 'salesByPid', 'subject'])
    expect(c.subject).toMatchObject({ tv: 0, gt: null, lv: null, bv: null, addr: '' })
    expect('set' in c.salesByPid).toBe(false); expect(Object.isFrozen(c.pool[0])).toBe(true)
    expect(Object.isFrozen(c.salesByPid.values().next().value)).toBe(true)
  })
  it('guards detect deliberate target-parcel leakage and temporal leakage mutations', () => {
    const c = isolatedContext(syntheticScenario(), { pid: id('A'), cutoff: '2025-01-01' })
    expect(() => assertIsolated({ ...c, pool: [...c.pool, { ...c.subject }] })).toThrow('Target parcel leaked')
    expect(() => assertIsolated({ ...c, salesByPid: new Map([...c.salesByPid, [id('C1'), [sale(c.cutoff, 999)] ]]) })).toThrow('Ineligible transaction leaked')
    expect(() => assertIsolated({ ...c, salesByPid: new Map([...c.salesByPid, [id('A'), [sale('2024-01-01', 999)] ]]) })).toThrow('Target parcel leaked')
  })
  it('strict dates reject normalized invalid days and non-January cutoffs', () => {
    expect(validDay('2024-02-29')).toBe(true); expect(validDay('2025-02-29')).toBe(false); expect(validDay('2025-02-30')).toBe(false)
    expect(() => isolatedContext(syntheticScenario(), { pid: id('A'), cutoff: '2025-06-01' })).toThrow('January 1')
  })
})
describe('reproducible evaluation targets', () => {
  it('counts exact duplicates once and excludes contradictory parcel/date targets', () => {
    const d = syntheticScenario(), original = d.salesByPid.get(id('A'))![0]
    d.salesByPid = new Map([...d.salesByPid, [id('A'), [original, original, { ...original }]], [id('B'), [sale('2025-07-01', 400000), sale('2025-07-01', 500000)]]])
    const s = selectTargets(d, SYNTHETIC_CONFIG, [2025])
    expect(s.targets.map(t => t.pid)).toEqual([id('A'), id('E')])
    expect(s.exclusions['duplicate-target']).toBe(2); expect(s.exclusions['ambiguous-parcel-date']).toBe(2)
    expect(s.targets.length + Object.values(s.exclusions).reduce((a, b) => a + b, 0)).toBe(s.rawTransactions)
  })
  it('counts invalid price/date, unscreened and missing-characteristic exclusions explicitly', () => {
    const d = syntheticScenario()
    d.salesByPid = new Map([[id('A'), [sale('2025-05-01', 0), sale('2025-05-02', -1), sale('2025-05-03', NaN), sale('2025-02-30', 200), sale('2025-05-04', 200, false)]], ['missing', [sale('2025-05-05', 200)]]])
    const s = selectTargets(d, SYNTHETIC_CONFIG, [2025])
    expect(s.targets).toEqual([]); expect(s.exclusions).toMatchObject({ 'invalid-price': 3, 'invalid-date': 1, 'not-arms-length': 1, 'missing-property': 1 })
    const p = { ...d, properties: d.properties.map(x => x.pid === id('A') ? { ...x, la: null } : x), salesByPid: new Map([[id('A'), [sale('2025-05-01', 100)] ]]) }
    expect(selectTargets(p, SYNTHETIC_CONFIG, [2025]).exclusions['ineligible-characteristics-or-class']).toBe(1)
  })
  it('ordering and predictions do not change when input order changes', () => {
    const d = syntheticScenario(), reverse = { ...d, properties: [...d.properties].reverse(), salesByPid: new Map([...d.salesByPid].reverse().map(([p, s]) => [p, [...s].reverse()])) }
    expect(selectTargets(reverse, SYNTHETIC_CONFIG, [2025])).toEqual(selectTargets(d, SYNTHETIC_CONFIG, [2025]))
    const a = runBenchmark(d, SYNTHETIC_CONFIG, baselineMethods(), 'assessment'), b = runBenchmark(reverse, SYNTHETIC_CONFIG, baselineMethods(), 'assessment')
    expect(a.methods.map(m => m.rows)).toEqual(b.methods.map(m => m.rows)); expect(a.comparisons).toEqual(b.comparisons)
  })
  it('development and assessment targets remain disjoint with chronological cutoffs', () => {
    const d = syntheticScenario(), dev = selectTargets(d, SYNTHETIC_CONFIG, [2024]), final = selectTargets(d, SYNTHETIC_CONFIG, [2025])
    expect(dev.targets.map(t => t.pid)).toEqual([id('D')]); expect(final.targets.map(t => t.pid)).toEqual([id('A'), id('B'), id('E')])
    expect(final.targets.every(t => t.cutoff === '2025-01-01' && t.transactionDate >= t.cutoff && t.transactionDate < '2026-01-01')).toBe(true)
  })
})
