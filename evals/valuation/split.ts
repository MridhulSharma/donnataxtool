import type { Property, Sale } from '../../src/lib/types'
import { deepFreeze, FrozenIndex } from '../../server/registry/immutable'
import type { BenchmarkConfig, BenchmarkData, MethodContext, Target } from './types'
import { canonical } from './data'

export const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export function validDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day
}
export function eligibleProperty(p: Property, classes: readonly string[]): boolean {
  return classes.includes(p.lu ?? '') && Number.isFinite(p.la) && p.la! > 200 && (p.areaSrc === 'living' || p.areaSrc === 'gross')
}
export interface Selection {
  targets: Target[]
  exclusions: Record<string, number>
  rawTransactions: number
}
/** Same parcel/date with different prices or screen flags is ambiguous; exclude the whole group.
 * Same date/price/screen repeated under different deed metadata is one target, chosen canonically.
 */
export function selectTargets(data: BenchmarkData, config: BenchmarkConfig, years: readonly number[]): Selection {
  const properties = new Map(data.properties.map(p => [p.pid, p]))
  if (properties.size !== data.properties.length) throw new Error('Duplicate property IDs')
  const exclusions: Record<string, number> = {}
  const exclude = (reason: string, n = 1) => { exclusions[reason] = (exclusions[reason] ?? 0) + n }
  const groups = new Map<string, { pid: string; sale: Sale }[]>()
  let rawTransactions = 0
  for (const [pid, sales] of data.salesByPid) for (const sale of sales) {
    rawTransactions++
    if (!validDay(sale.date)) { exclude('invalid-date'); continue }
    if (!Number.isFinite(sale.price) || sale.price <= 0) { exclude('invalid-price'); continue }
    const key = `${pid}/${sale.date}`, group = groups.get(key) ?? []
    group.push({ pid, sale }); groups.set(key, group)
  }
  const targets: Target[] = []
  for (const [id, group] of [...groups].sort(([a], [b]) => compareText(a, b))) {
    if (new Set(group.map(({ sale }) => `${sale.price}/${sale.armsLength}`)).size !== 1) { exclude('ambiguous-parcel-date', group.length); continue }
    exclude('duplicate-target', group.length - 1)
    const { pid, sale } = [...group].sort((a, b) => compareText(canonical(a.sale), canonical(b.sale)))[0]
    const p = properties.get(pid), year = Number(sale.date.slice(0, 4))
    if (!sale.armsLength) { exclude('not-arms-length'); continue }
    if (!p) { exclude('missing-property'); continue }
    if (!eligibleProperty(p, config.propertyClasses)) { exclude('ineligible-characteristics-or-class'); continue }
    if (!years.includes(year)) { exclude('outside-selected-phase'); continue }
    targets.push({ id, pid, year, cutoff: `${year}-01-01`, transactionDate: sale.date, observedPrice: sale.price })
  }
  // Zero counts add no information; rawTransactions = targets + all exclusions.
  for (const key of Object.keys(exclusions)) if (exclusions[key] === 0) delete exclusions[key]
  targets.sort((a, b) => compareText(a.transactionDate, b.transactionDate) || compareText(a.id, b.id))
  return { targets, exclusions, rawTransactions }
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
    const eligible = (data.salesByPid.get(p.pid) ?? []).filter(s => validDay(s.date) && s.date < target.cutoff && Number.isFinite(s.price) && s.price > 0)
      .map(s => ({ ...s })).sort((a, b) => compareText(b.date, a.date) || compareText(canonical(a), canonical(b)))
    if (eligible.length) sales.push([p.pid, deepFreeze(eligible)])
  }
  return Object.freeze({ cutoff: target.cutoff, subject: deepFreeze(features(subject, target.cutoff)), pool: deepFreeze(pool), salesByPid: new FrozenIndex(sales) })
}
/** Defensive invariant also available to candidate adapters and mutation controls. */
export function assertIsolated(context: MethodContext): void {
  if (context.pool.some(p => p.pid === context.subject.pid) || context.salesByPid.has(context.subject.pid)) throw new Error('Target parcel leaked')
  for (const sales of context.salesByPid.values()) for (const s of sales) {
    if (!validDay(s.date) || s.date >= context.cutoff || !Number.isFinite(s.price) || s.price <= 0) throw new Error('Ineligible transaction leaked')
  }
}
