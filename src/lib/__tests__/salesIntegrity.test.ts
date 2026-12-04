import { describe, expect, it } from 'vitest'
import { calendarTime, inSaleWindow, screenParcelSales } from '../salesIntegrity'
import { buildObservations, fitMarketModel, valueBySales } from '../valuation'
import type { Property, Sale } from '../types'
import { widen } from '../../data'
import parcels from '../../data/parcels.json'

const base = widen(parcels.parcels[0] as Parameters<typeof widen>[0], 2026, parcels.luDesc)
const property = (pid: string, over: Partial<Property> = {}): Property => ({
  ...base, pid, la: 1500, areaSrc: 'living', tv: 800000, yr: 1920, remodel: null,
  cond: 'A', lu: 'R1', lat: null, lon: null, ...over,
})
const sale = (over: Partial<Sale> = {}): Sale => ({ date: '2024-06-01', price: 600000,
  armsLength: true, docType: 'DEED', note: null, ...over })
const cutoff = '2025-01-01'
const obs = (sales: Sale[], over: Partial<Property> = {}) => buildObservations(
  [property('0000000001', over)], new Map([['0000000001', sales]]), cutoff, 'R1')
const run = (sales: Sale[], over: Partial<Property> = {}) => valueBySales({
  subject: property('0000000000'), pool: [1, 2, 3].map(n => property(String(n).padStart(10, '0'), over)),
  salesByPid: new Map([1, 2, 3].map(n => [String(n).padStart(10, '0'), sales])),
  valuationDate: cutoff, fiscalYear: 2026,
})

describe('sales integrity and temporal boundaries', () => {
  it.each(['2024-02-30', '2023-02-29', '2024-04-31', '2024-13-01', '2024-00-01',
    '2024-01-00', '0000-01-01', '2024-1-01', ' 2024-01-01', '2024-01-01T00:00:00Z', 'bad'])('rejects %s', date => {
    expect(calendarTime(date)).toBeNull()
    expect(obs([sale({ date })])).toHaveLength(0)
  })
  it.each(['2024-02-29', '2000-02-29', '2024-12-31', cutoff])('preserves exact valid day %s', date => {
    expect(new Date(calendarTime(date)!).toISOString().slice(0, 10)).toBe(date)
    expect(obs([sale({ date })])).toHaveLength(1)
  })
  it.each([0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects unusable price %s in every window', price => {
    expect(obs([sale({ price })])).toHaveLength(0)
    expect(run([sale({ price, date: '2022-01-02' })]).status).toBe('insufficient-sales')
  })
  it('keeps cutoff day but rejects the following day', () => {
    expect(obs([sale({ date: cutoff }), sale({ date: '2025-01-02' })])).toHaveLength(1)
  })
  it('invalid cutoff abstains', () => {
    expect(buildObservations([property('0000000042')], new Map([['0000000042', [sale()]]]), '2025-02-30', 'R1')).toEqual([])
  })
  it.each([{ pid: 'bad' }, { pid: '123456789' }, { la: 0 }, { la: -100 }, { la: Infinity }, { yr: NaN }, { remodel: -1 },
    { lat: 91 }, { lon: Infinity }, { gt: Infinity }, { gt: -1 }, { areaSrc: null }, { lu: null }])('withholds invalid property %j', over => {
    expect(obs([sale()], over as Partial<Property>)).toEqual([])
  })
  it('does not widen into invalid records', () => {
    expect(run([sale({ date: '2022-02-30' })]).status).toBe('insufficient-sales')
  })
})

describe('transaction identity without source deed IDs', () => {
  it('deduplicates exact copies before model training', () => {
    const observations = obs(Array.from({ length: 100 }, () => sale()))
    expect(observations).toHaveLength(1)
    expect(fitMarketModel(observations).trainingCount).toBe(1)
  })
  it('does not let duplicate pool rows multiply observations', () => {
    const p = property('0000000042')
    expect(buildObservations([p, p], new Map([['0000000042', [sale()]]]), cutoff, 'R1')).toHaveLength(1)
  })
  it('withholds conflicting property snapshots', () => {
    expect(buildObservations([property('0000000042'), property('0000000042', { yr: 2000 })], new Map([['0000000042', [sale()]]]), cutoff, 'R1')).toEqual([])
  })
  it.each([sale({ price: 650000 }), sale({ armsLength: false, note: 'Foreclosure deed' }), sale({ docType: 'UNIT DEED' })])('withholds ambiguous same-day transaction %j', other => {
    expect(obs([sale(), other])).toEqual([])
    expect(obs([other, sale()])).toEqual([])
  })
  it('prefers a passing copy only to an explicitly superseded same-price/deed copy', () => {
    const old = sale({ armsLength: false, note: 'Superseded by another record of the same transfer' })
    expect(obs([old, sale()])).toHaveLength(1)
    expect(obs([sale(), old])).toHaveLength(1)
  })
  it('retains legitimate repeat transactions on different days for training', () => {
    expect(obs([sale(), sale({ date: '2023-06-01', price: 550000 })])).toHaveLength(2)
  })
  it('cannot manufacture three comparable parcels from one repeated transaction', () => {
    const p = property('0000000042')
    const result = valueBySales({ subject: property('0000000043'), pool: Array(30).fill(p),
      salesByPid: new Map([['0000000042', Array(30).fill(sale())]]), valuationDate: cutoff, fiscalYear: 2026 })
    expect(result).toMatchObject({ status: 'insufficient-sales', found: 1, needed: 3 })
  })
  it('conflicts cannot manufacture sufficient coverage', () => {
    expect(run([sale(), sale({ price: 650000 })])).toMatchObject({ status: 'insufficient-sales', found: 0 })
  })
  it('retains source exclusions without name-based classification', () => {
    const result = screenParcelSales([sale({ armsLength: false, note: 'Source does not confirm the price' })], cutoff)
    expect(result.eligible).toEqual([])
    expect(result.excluded[0].reason).toBe('screened-out')
    expect(screenParcelSales([sale({ note: 'Possible name overlap, unconfirmed' })], cutoff).eligible).toHaveLength(1)
  })
  it('returns stable values and comparable ordering when input is reversed', () => {
    const pool = Array.from({ length: 12 }, (_, i) => property(String(i).padStart(10, '0')))
    const entries = pool.map((p, i) => [p.pid, [sale({ price: 500000 + 1000 * i }), sale({ date: '2023-06-01', price: 450000 + 1000 * i })]] as [string, Sale[]])
    const go = (ps: Property[], es: [string, Sale[]][]) => valueBySales({ subject: property('0000000044'), pool: ps, salesByPid: new Map(es), valuationDate: cutoff, fiscalYear: 2026 })
    expect(go(pool, entries)).toEqual(go([...pool].reverse(), [...entries].reverse().map(([pid, sales]) => [pid, [...sales].reverse()])))
  })
})


describe('inclusive calendar windows', () => {
  it.each([
    ['2024-01-01', '2025-01-01', 12, true],
    ['2023-12-31', '2025-01-01', 12, false],
    ['2023-02-28', '2024-02-29', 12, true],
    ['2023-02-27', '2024-02-29', 12, false],
    ['2024-02-29', '2024-03-31', 1, true],
    ['2024-02-28', '2024-03-31', 1, false],
  ] as const)('%s relative to %s / %s months', (date, end, months, included) => {
    expect(inSaleWindow(date, end, months)).toBe(included)
  })
  it('does not widen past twelve months merely because the interval spans a leap day', () => {
    expect(run([sale({ date: '2024-01-01' })])).toMatchObject({ status: 'valued', windowMonths: 12 })
  })
  it('includes the six-calendar-year training boundary', () => {
    const observations = obs([sale({ date: '2019-01-01' })])
    expect(fitMarketModel(observations, cutoff).trainingCount).toBe(1)
    expect(fitMarketModel(obs([sale({ date: '2018-12-31' })]), cutoff).trainingCount).toBe(0)
  })
})


describe('direct model callers', () => {
  it('cannot duplicate already built observations to inflate training coverage', () => {
    const built = obs([sale()])
    expect(fitMarketModel(Array(100).fill(built[0]), cutoff).trainingCount).toBe(1)
  })
  it('cannot supply conflicting prices for the same parcel and day', () => {
    const built = obs([sale()])[0]
    expect(fitMarketModel([built, { ...built, sale: { ...built.sale, price: 900000 } }], cutoff).trainingCount).toBe(0)
  })
  it('cannot use negative months or screened-out sales', () => {
    const built = obs([sale()])[0]
    expect(fitMarketModel([{ ...built, monthsBefore: -1 }], cutoff).trainingCount).toBe(0)
    expect(fitMarketModel([{ ...built, sale: { ...built.sale, armsLength: false } }], cutoff).trainingCount).toBe(0)
  })
})


describe('separately classified transfers on the same day', () => {
  it('does not let a distinct screened-out nominal transfer discredit the eligible sale', () => {
    const nominal = sale({ price: 1, armsLength: false, note: 'Nominal transfer, not a market sale' })
    expect(obs([nominal, sale()])).toHaveLength(1)
    expect(obs([sale(), nominal])).toHaveLength(1)
    const screened = screenParcelSales([nominal, sale()], cutoff)
    expect(screened.excluded).toEqual([{ sale: nominal, reason: 'screened-out' }])
  })
  it('reports multiple eligible same-day prices as ambiguous, without classifying either as non-arm’s-length', () => {
    const first = sale()
    const second = sale({ price: 650000 })
    const result = screenParcelSales([first, second], cutoff)
    expect(result.eligible).toEqual([])
    expect(result.excluded.map(e => e.reason)).toEqual(['ambiguous-transaction', 'ambiguous-transaction'])
    expect([first.armsLength, second.armsLength]).toEqual([true, true])
  })
})


describe('case year and malformed-row ordering', () => {
  it('withholds wrong-year comparable properties', () => {
    expect(run([sale()], { fy: 2025 })).toMatchObject({ status: 'insufficient-sales', found: 0 })
  })
  it('refuses to value a subject from another assessment year', () => {
    expect(valueBySales({ subject: property('0000000000', { fy: 2025 }),
      pool: [1, 2, 3].map(i => property(String(i).padStart(10, '0'))),
      salesByPid: new Map([1, 2, 3].map(i => [String(i).padStart(10, '0'), [sale()]])),
      valuationDate: cutoff, fiscalYear: 2026 })).toMatchObject({ status: 'insufficient-sales', found: 0 })
  })
  it('an invalid NaN property row cannot shadow a valid null-valued optional attribute', () => {
    const good = obs([sale()], { yr: null })[0]
    const bad = { ...good, property: { ...good.property, yr: NaN } }
    expect(fitMarketModel([good, bad], cutoff)).toEqual(fitMarketModel([bad, good], cutoff))
    expect(fitMarketModel([bad, good], cutoff).trainingCount).toBe(1)
  })
})
