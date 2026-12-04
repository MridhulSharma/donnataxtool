import type { Property, Sale } from '../../src/lib/types'
import { deepFreeze, FrozenIndex } from '../../server/registry/immutable'
import type { BenchmarkConfig, BenchmarkData, MethodContext, Target } from './types'
import { canonical } from './data'
import { remodelStratum } from './sensitivity'
import { calendarTime, screenParcelSales, usableSalesProperty } from '../../src/lib/salesIntegrity'

export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export function validDay(day: string): boolean {
  return calendarTime(day) !== null
}
export function eligibleProperty(p: Property, classes: readonly string[]): boolean {
  return classes.includes(p.lu ?? '') && usableSalesProperty({ ...p, tv: 0, gt: null, lv: null, bv: null })
}
export interface Selection {
  targets: Target[]
  exclusions: Record<string, number>
  rawTransactions: number
  screeningReasons: Record<string, number>
}
/** Reuse A-04a transaction eligibility. No method-specific target filtering. */
export function selectTargets(data: BenchmarkData, config: BenchmarkConfig, years: readonly number[]): Selection {
  const properties = new Map(data.properties.map(p => [p.pid, p]))
  if (properties.size !== data.properties.length) throw new Error('Duplicate property IDs')
  const exclusions: Record<string, number> = {}, screeningReasons: Record<string, number> = {}
  const exclude = (reason: string, n = 1) => { exclusions[reason] = (exclusions[reason] ?? 0) + n }
  const targets: Target[] = []
  let rawTransactions = 0
  for (const [pid, sales] of [...data.salesByPid].sort(([a], [b]) => compareText(a, b))) {
    const valid: Sale[] = []
    for (const sale of sales) {
      rawTransactions++
      if (!validDay(sale.date)) { exclude('invalid-date'); continue }
      if (!Number.isSafeInteger(sale.price) || sale.price <= 0) { exclude('invalid-price'); continue }
      valid.push(sale)
    }
    const screened = screenParcelSales(valid, '9999-12-31')
    for (const e of screened.excluded) {
      screeningReasons[e.reason] = (screeningReasons[e.reason] ?? 0) + 1
      exclude(e.reason === 'duplicate' ? 'duplicate-target' : e.reason === 'screened-out' ? 'not-arms-length'
        : e.reason === 'invalid-record' ? 'invalid-record' : 'ambiguous-parcel-date')
    }
    const p = properties.get(pid)
    for (const sale of screened.eligible) {
      const year = Number(sale.date.slice(0, 4))
      if (!p) { exclude('missing-property'); continue }
      if (!eligibleProperty(p, config.propertyClasses)) { exclude('ineligible-characteristics-or-class'); continue }
      if (!years.includes(year)) { exclude('outside-selected-phase'); continue }
      targets.push({ id: `${pid}/${sale.date}`, pid, year, cutoff: `${year}-01-01`, transactionDate: sale.date, observedPrice: sale.price, propertyClass: p.lu!, remodelStratum: remodelStratum(p, `${year}-01-01`) })
    }
  }
  targets.sort((a, b) => compareText(a.transactionDate, b.transactionDate) || compareText(a.id, b.id))
  return { targets, exclusions, screeningReasons, rawTransactions }
}

/** Financial/assessment fields are not predictors. Preserve only available characteristics. */
function features(p: Property, cutoff: string): Property {
  return {
    pid: p.pid, addr: '', zip: p.zip, la: p.la, areaSrc: p.areaSrc, yr: p.yr,
    lu: p.lu, luDesc: null, lot: p.lot, cond: p.cond, remodel: p.remodel, beds: p.beds,
    baths: p.baths, units: p.units, lat: p.lat, lon: p.lon,
    tv: 0, lv: null, bv: null, gt: null, ex: null, ownerOcc: null, src: 'local', fy: Number(cutoff.slice(0, 4)) + 1,
  }
}
/** This is the ONLY data passed to method adapters: no held-out labels or later transactions.
 * Removing the whole target parcel is essential: production excludes it as a comp, not in model training.
 */
export function isolatedContext(data: BenchmarkData, target: Pick<Target, 'pid' | 'cutoff'>): MethodContext {
  if (!validDay(target.cutoff) || !target.cutoff.endsWith('-01-01')) throw new Error('Annual January 1 cutoff required')
  const subject = data.properties.find(p => p.pid === target.pid)
  if (!subject) throw new Error('Target property missing')
  const pool = data.properties.filter(p => p.pid !== target.pid).map(p => features(p, target.cutoff)).sort((a, b) => compareText(a.pid, b.pid))
  const sales: [string, readonly Sale[]][] = []
  for (const p of pool) {
    const eligible = (data.salesByPid.get(p.pid) ?? []).filter(s => validDay(s.date) && s.date < target.cutoff && Number.isSafeInteger(s.price) && s.price > 0)
      .map(s => ({ ...s })).sort((a, b) => compareText(b.date, a.date) || compareText(canonical(a), canonical(b)))
    if (eligible.length) sales.push([p.pid, deepFreeze(eligible)])
  }
  return Object.freeze({ cutoff: target.cutoff, subject: deepFreeze(features(subject, target.cutoff)), pool: deepFreeze(pool), salesByPid: new FrozenIndex(sales) })
}
/** Defensive invariant also available to candidate adapters and mutation controls. */
export function assertIsolated(context: MethodContext): void {
  if (context.pool.some(p => p.pid === context.subject.pid) || context.salesByPid.has(context.subject.pid)) throw new Error('Target parcel leaked')
  for (const sales of context.salesByPid.values()) for (const s of sales) {
    if (!validDay(s.date) || s.date >= context.cutoff || !Number.isSafeInteger(s.price) || s.price <= 0) throw new Error('Ineligible transaction leaked')
  }
}
