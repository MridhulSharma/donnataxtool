/**
 * Alignment between the contracts and the code they describe.
 *
 * The contracts deliberately restate no legal figure. These tests run the
 * real functions in src/lib and check that the closed vocabularies, the
 * tool mapping and every legal figure in the fixtures agree with them, so a
 * change on either side fails here instead of drifting silently.
 */
import { describe, expect, it } from 'vitest'
import { loadLocal } from '../../src/data'
import * as assessModule from '../../src/lib/assess'
import * as caseSummary from '../../src/lib/caseSummary'
import * as deadline from '../../src/lib/deadline'
import * as exemptions from '../../src/lib/exemptions'
import * as legal from '../../src/lib/legal'
import * as packet from '../../src/lib/packet'
import * as recordCheck from '../../src/lib/recordCheck'
import recordCheckSource from '../../src/lib/recordCheck.ts?raw'
import * as triage from '../../src/lib/triage'
import type { Property } from '../../src/lib/types'
import * as valuation from '../../src/lib/valuation'
import {
  EQUITY_MINIMUM_COMPARABLES,
  ExemptionLeadId,
  LegalSourceId,
  ParcelId,
  RecordCheckId,
  SALES_MINIMUM_COMPARABLES,
  ToolName,
  type Evidence,
} from '../contracts'
import { FIXTURES, loadFixture } from '../fixtures'

const subject = (overrides: Partial<Property> = {}): Property => ({
  pid: '2209990000',
  addr: 'synthetic',
  zip: '02134',
  la: 1600,
  areaSrc: 'living',
  yr: 1910,
  lv: null,
  bv: null,
  tv: 1_000_000,
  gt: null,
  ex: 0,
  lu: 'R1',
  luDesc: null,
  fy: 2026,
  src: 'local',
  lot: null,
  cond: null,
  remodel: null,
  beds: null,
  baths: null,
  units: null,
  lat: null,
  lon: null,
  ownerOcc: null,
  ...overrides,
})

const day = (iso: string) => {
  const parsed = deadline.parseISO(iso)
  if (!parsed) throw new Error(`bad date ${iso}`)
  return parsed
}

const evidenceOf = (id: string): Evidence[] => {
  const result = loadFixture(id, 'ToolResult')
  return result.result.status === 'success' && 'evidence' in result.result ? [...result.result.evidence] : []
}

describe('legal sources', () => {
  it('every LegalSourceId names a real export', () => {
    const modules: Record<string, Record<string, unknown>> = { legal, exemptions }
    for (const id of LegalSourceId.options) {
      const [module, symbol, key] = id.split('.')
      const value = modules[module]?.[symbol]
      expect(value, id).toBeDefined()
      if (key) expect((value as Record<string, unknown>)[key], id).toBeDefined()
    }
  })

  it('fixtures cite the date the legal facts were last checked', () => {
    const dates = [...JSON.stringify(FIXTURES).matchAll(/"factsChecked":"([0-9-]+)"/g)].map((m) => m[1])
    expect(dates.length).toBeGreaterThan(0)
    expect(new Set(dates)).toEqual(new Set([legal.FACTS_CHECKED]))
  })
})

describe('tool mapping', () => {
  it('maps every directly backed tool to a real exported function', () => {
    const direct: Partial<Record<ToolName, unknown>> = {
      valueBySales: valuation.valueBySales,
      assess: assessModule.assess,
      checkRecord: recordCheck.checkRecord,
      rankGrounds: triage.rankGrounds,
      exemptionLeads: exemptions.exemptionLeads,
      atbEntryFee: legal.atbEntryFee,
      nextFilingDeadline: deadline.nextFilingDeadline,
      appealTimeline: deadline.appealTimeline,
      buildCaseSummary: caseSummary.buildCaseSummary,
      buildEvidencePacket: packet.buildEvidencePacket,
    }
    for (const fn of Object.values(direct)) expect(typeof fn).toBe('function')
    // lookupParcel has no single function behind it: A-05 composes local.ts and live.ts.
    expect(Object.keys(direct).sort()).toEqual(ToolName.options.filter((t) => t !== 'lookupParcel').sort())
  })

  it('findComps belongs to assess.ts (the equity comparison), not valuation.ts', () => {
    expect('findComps' in valuation).toBe(false)
    expect(typeof assessModule.findComps).toBe('function')
  })

  it('the two analyses have different minimums, and the contracts carry them as data', () => {
    // If either changes, update docs/AGENT_TOOL_MAPPING.md and the fixtures.
    expect(valuation.TUNING.minComps).toBe(3)
    expect(assessModule.MIN_COMPS).toBe(5)
    expect(SALES_MINIMUM_COMPARABLES).toBe(valuation.TUNING.minComps)
    expect(EQUITY_MINIMUM_COMPARABLES).toBe(assessModule.MIN_COMPS)
  })
})

describe('closed vocabularies match the code', () => {
  it('RecordCheckId lists exactly the checks recordCheck.ts can raise', () => {
    const ids = new Set([...recordCheckSource.matchAll(/\bid: '([a-z-]+)'/g)].map((m) => m[1]))
    expect(ids).toEqual(new Set(RecordCheckId.options))
  })

  it('ExemptionLeadId lists exactly the leads exemptionLeads returns', () => {
    const ids = exemptions.exemptionLeads(subject()).map((l) => l.id)
    expect(new Set(ids)).toEqual(new Set(ExemptionLeadId.options))
  })

  it('ParcelId accepts every parcel id in the local extract', async () => {
    const { records } = await loadLocal()
    expect(records.length).toBeGreaterThan(0)
    expect(records.filter((r) => !ParcelId.safeParse(r.pid).success).map((r) => r.pid)).toEqual([])
  })

  it('no fixture parcel id belongs to a real parcel in the local extract', async () => {
    const { records } = await loadLocal()
    const real = new Set(records.map((r) => r.pid))
    const ids = new Set<string>()
    const walk = (v: unknown): void => {
      if (typeof v === 'string' && /^[0-9]{10}$/.test(v)) ids.add(v)
      else if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') Object.values(v).forEach(walk)
    }
    FIXTURES.forEach((f) => walk(f.data))
    expect(ids.size).toBeGreaterThan(10)
    expect([...ids].filter((id) => real.has(id))).toEqual([])
  })

  it('the local extract values its fiscal year on the January 1 before it', async () => {
    const { vintage } = await loadLocal()
    expect(vintage.valuationDate).toBe(`${vintage.fy - 1}-01-01`)
  })
})

describe('fixture figures come from the real functions', () => {
  it('valuation minimums are TUNING.minComps', () => {
    for (const id of ['f02-valuation-above-range', 'f03-valuation-within-range', 'f04-valuation-below-range']) {
      const [e] = evidenceOf(id)
      expect(e.type === 'sales-valuation' && e.data.minimumRequired).toBe(valuation.TUNING.minComps)
    }
    const abstain = loadFixture('f05a-valuation-insufficient-sales', 'ToolResult')
    expect(abstain.result.status === 'insufficient-evidence' && abstain.result.needed).toBe(valuation.TUNING.minComps)
    const record = loadFixture('f05b-valuation-abstention-evidence', 'Evidence')
    expect(record.type === 'sales-valuation' && record.data.minimumRequired).toBe(valuation.TUNING.minComps)
  })

  it('the next filing deadline is nextFilingDeadline(asOf), cut off at the legal hour', () => {
    const [e] = evidenceOf('f11b-next-filing-deadline')
    if (e.type !== 'filing-deadline' || e.scope.kind !== 'fiscal-year') throw new Error('unexpected fixture')
    const real = deadline.nextFilingDeadline(day(e.data.computedFrom))
    expect(e.data.deadline).toBe(deadline.toISO(real.date))
    expect(e.data.nominal).toBe(deadline.toISO(real.nominal))
    expect(e.data.rolled).toBe(real.rolled)
    expect(e.scope.fiscalYear).toBe(real.fiscalYear)
    expect(e.data.cutoff.hour).toBe(legal.FILING_CUTOFF_HOUR_ET)
    expect(e.data.cutoff.timeZone).toBe(deadline.BOSTON_TZ)
  })

  it('a past year’s deadline is February 1 rolled to a business day', () => {
    const event = loadFixture('f14-verified-result-event', 'AgentEvent')
    if (event.type !== 'verified-result') throw new Error('unexpected fixture')
    const e = event.evidence.find((x) => x.type === 'filing-deadline')
    if (!e || e.type !== 'filing-deadline' || e.scope.kind !== 'fiscal-year') throw new Error('missing deadline')
    const nominal = { year: e.scope.fiscalYear, month: 2, day: 1 }
    expect(e.data.nominal).toBe(deadline.toISO(nominal))
    expect(e.data.deadline).toBe(deadline.toISO(deadline.rollToBusinessDay(nominal)))
    // FY2026's February 1 was a Sunday.
    expect(e.data.deadline).toBe('2026-02-02')
  })

  it('the appeal timeline is appealTimeline(filedOn)', () => {
    const [e] = evidenceOf('f11c-timeline-from-filing-date')
    if (e.type !== 'appeal-timeline' || e.data.status !== 'computed') throw new Error('unexpected fixture')
    const real = deadline.appealTimeline({ filedOn: day(e.data.filedOn) })
    expect(e.data.deemedDeniedOn).toBe(deadline.toISO(real.deemedDeniedOn!))
    expect(e.data.atbPetitionBy).toBe(deadline.toISO(real.atbPetitionBy!))
    expect(e.data.atbCountedFrom).toBe(real.atbCountedFrom)
  })

  it('the entry fee is atbEntryFee(assessed value), and never the $65 transfer fee', () => {
    const event = loadFixture('f14-verified-result-event', 'AgentEvent')
    if (event.type !== 'verified-result') throw new Error('unexpected fixture')
    const fee = event.evidence.find((x) => x.type === 'appeal-fee')
    if (!fee || fee.type !== 'appeal-fee') throw new Error('missing fee')
    expect(fee.data.amount).toBe(legal.atbEntryFee(fee.data.assessedValue).amount)
    expect(fee.data.amount).not.toBe(legal.ATB_MUNICIPAL_TRANSFER_FEE)
  })

  it('a jump’s percentage is computed as recordCheck.ts computes it', () => {
    const [e] = evidenceOf('f08-record-discrepancy')
    if (e.type !== 'record-checks') throw new Error('unexpected fixture')
    for (const c of e.data.checks) {
      if (c.checkId === 'jump') expect(c.changePercent).toBe(Math.round(((c.toValue - c.fromValue) / c.fromValue) * 100))
    }
  })

  it('FY2026 is historical on 2026-12-02: the next deadline belongs to FY2027', () => {
    const state = loadFixture('f09a-case-state-conflict', 'CaseState')
    const next = deadline.nextFilingDeadline(day(state.asOf))
    expect(state.requestedFiscalYear).toBe(2026)
    expect(next.fiscalYear).toBe(2027)
    expect(state.analysisMode).toBe(next.fiscalYear === state.requestedFiscalYear ? 'current-year' : 'historical')
  })
})
