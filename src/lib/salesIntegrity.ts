/** Integrity only: no empirical price, age, distance or name-based screening. */
import type { Property, Sale } from './types'

/** Exact ISO day; never trims, truncates timestamps or normalizes impossible days. */
export function calendarTime(value: string): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const year = Number(value.slice(0, 4))
  if (year < 1) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date.getTime() : null
}

export function usableSalesProperty(p: Property): boolean {
  const optionalYear = (v: number | null) => v === null || (Number.isSafeInteger(v) && v > 0 && v <= 9999)
  return typeof p.pid === 'string' && /^[0-9]{10}$/.test(p.pid)
    && typeof p.lu === 'string' && p.lu.length > 0 && p.lu.trim() === p.lu
    && Number.isFinite(p.la) && (p.la ?? 0) > 200 && (p.la ?? 0) <= Number.MAX_SAFE_INTEGER
    && (p.areaSrc === 'living' || p.areaSrc === 'gross')
    && Number.isSafeInteger(p.fy) && p.fy > 0 && p.fy <= 9999
    && Number.isSafeInteger(p.tv) && p.tv >= 0
    && (p.gt === null || (Number.isFinite(p.gt) && p.gt >= 0 && p.gt <= Number.MAX_SAFE_INTEGER))
    && optionalYear(p.yr) && optionalYear(p.remodel)
    && (p.cond === null || ['P', 'F', 'A', 'G', 'VG', 'E'].includes(p.cond))
    && (p.lat === null || (Number.isFinite(p.lat) && Math.abs(p.lat) <= 90))
    && (p.lon === null || (Number.isFinite(p.lon) && Math.abs(p.lon) <= 180))
    && (p.src === 'local' || p.src === 'live')
}

export type SaleExclusion = 'invalid-record' | 'after-cutoff' | 'duplicate' | 'conflicting-transaction' | 'ambiguous-transaction' | 'screened-out'
export interface SalesScreen {
  eligible: Sale[]
  excluded: { sale: Sale; reason: SaleExclusion }[]
}

/**
 * No deed/transaction identifier survives the current payload. Parcel + day is
 * therefore an ambiguity bucket, not proof of transaction identity. Copies with
 * the same day/price are screened together. Multiple eligible prices on one day
 * are withheld rather than chosen by order; separately priced, already excluded
 * transfers do not discredit an otherwise eligible sale.
 * Different days remain distinct transactions (including repeat sales).
 */
export function screenParcelSales(sales: readonly Sale[], cutoff: string): SalesScreen {
  const result: SalesScreen = { eligible: [], excluded: [] }
  const end = calendarTime(cutoff)
  const groups = new Map<string, Sale[]>()
  for (const sale of sales) {
    const day = calendarTime(sale.date)
    if (end === null || day === null || !Number.isSafeInteger(sale.price) || sale.price <= 0
      || typeof sale.armsLength !== 'boolean'
      || !(sale.docType === null || typeof sale.docType === 'string')
      || !(sale.note === null || typeof sale.note === 'string')) {
      result.excluded.push({ sale, reason: 'invalid-record' })
    } else if (day > end) result.excluded.push({ sale, reason: 'after-cutoff' })
    else {
      const key = JSON.stringify([sale.date, sale.price])
      const group = groups.get(key) ?? []
      group.push(sale)
      groups.set(key, group)
    }
  }
  for (const [, rows] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const key = (s: Sale) => JSON.stringify([s.price, s.docType, s.armsLength, s.note])
    const copies = [...rows].sort((a, b) => key(a).localeCompare(key(b)))
    const unique = [...new Map(copies.map(s => [key(s), s])).values()]
    const superseded = (s: Sale) => !s.armsLength && s.note === 'Superseded by another record of the same transfer'
    const active = unique.filter(s => !superseded(s))
    // Only an explicitly superseded copy may yield to an otherwise identical
    // price/deed record. Other conflicts, including source classifications, fail closed.
    const winner = unique.length === 1 ? unique[0] : active.length === 1 && unique.every(s => s.price === active[0].price && s.docType === active[0].docType)
      ? active[0] : null
    if (!winner) {
      result.excluded.push(...copies.map(sale => ({ sale, reason: 'conflicting-transaction' as const })))
      continue
    }
    let kept = false
    for (const sale of copies) {
      if (!kept && key(sale) === key(winner)) {
        kept = true
        if (sale.armsLength) result.eligible.push(sale)
        else result.excluded.push({ sale, reason: 'screened-out' })
      } else result.excluded.push({ sale, reason: 'duplicate' })
    }
  }
  const byDay = new Map<string, Sale[]>()
  for (const sale of result.eligible) {
    const group = byDay.get(sale.date) ?? []
    group.push(sale)
    byDay.set(sale.date, group)
  }
  result.eligible = []
  for (const group of byDay.values()) {
    if (group.length === 1) result.eligible.push(group[0])
    else result.excluded.push(...group.map(sale => ({ sale, reason: 'ambiguous-transaction' as const })))
  }
  return result
}

/** Inclusive calendar-month lookback, clamping month-end to the target month. */
export function inSaleWindow(date: string, cutoff: string, months: number): boolean {
  const end = calendarTime(cutoff)
  const day = calendarTime(date)
  if (end === null || day === null || !Number.isSafeInteger(months) || months < 0) return false
  const start = new Date(end)
  const originalDay = start.getUTCDate()
  start.setUTCDate(1)
  start.setUTCMonth(start.getUTCMonth() - months)
  const monthEnd = new Date(start.getTime())
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1)
  monthEnd.setUTCDate(0)
  start.setUTCDate(Math.min(originalDay, monthEnd.getUTCDate()))
  return day >= start.getTime() && day <= end
}
