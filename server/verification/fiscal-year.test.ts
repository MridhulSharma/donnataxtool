/**
 * C-02 fiscal-year consistency (integration corrections B1 and B2).
 *
 * B1: every non-general evidence item must be for the investigation's requested fiscal year, whether or not
 *     the claim citing it carries a fiscal year of its own.
 * B2: a filing deadline may be for another year only as the next filing deadline of a historical
 *     investigation: `deadline.nextFilingDeadline` provenance, and the year and date that function gives for
 *     the case's own `asOf`, recomputed here.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type CaseState, type Claim, type Evidence, type TrustedEvidenceStore } from '../../shared/contracts'
import { FIXTURES, loadFixture } from '../../shared/fixtures'
import { nextFilingDeadline, rollToBusinessDay, toISO } from '../../src/lib/deadline'
import { checkClaim, createDeterministicVerifier, storeOf } from './deterministic'

type Json = Record<string, unknown>
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

const ALL_EVIDENCE: Evidence[] = (() => {
  const byId = new Map<string, Evidence>()
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (x && typeof x === 'object') {
      const o = x as Json
      if (typeof o.evidenceId === 'string' && o.type && o.scope && o.data && o.provenance) {
        const parsed = safeParseContract('Evidence', o)
        if (parsed.ok) byId.set(o.evidenceId, parsed.value)
      }
      Object.values(o).forEach(walk)
    }
  }
  FIXTURES.forEach((f) => walk(f.data))
  return [...byId.values()]
})()
const STORE = storeOf(ALL_EVIDENCE)
const evidence = (id: string) => ALL_EVIDENCE.find((e) => e.evidenceId === id)!
const scopeOf = (e: Evidence) => e.scope as { parcelId: string; fiscalYear: number }

function caseFor(parcelId: string, fiscalYear: number, asOf = '2026-12-02'): CaseState {
  const state = clone(loadFixture('f09a-case-state-conflict', 'CaseState')) as unknown as Json
  state.parcel = { status: 'confirmed', parcelId, confirmedOn: asOf }
  state.requestedFiscalYear = fiscalYear
  state.asOf = asOf
  const ownDeadline = toISO(rollToBusinessDay({ year: fiscalYear, month: 2, day: 1 }))
  state.analysisMode = ownDeadline < asOf ? 'historical' : 'current-year'
  state.dataset = null
  state.homeownerStatements = []
  const parsed = safeParseContract('CaseState', state)
  if (!parsed.ok) throw new Error(`test case state invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

function claim(value: Json): Claim {
  const parsed = safeParseContract('Claim', value)
  if (!parsed.ok) throw new Error(`test claim invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}
function valid(value: Json): Evidence {
  const parsed = safeParseContract('Evidence', value)
  if (!parsed.ok) throw new Error(`test evidence invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}
const reasonsFor = (c: Claim, state: CaseState, store: TrustedEvidenceStore = STORE) => [...checkClaim(c, store, state).reasons].sort()

let n = 0
const verify = createDeterministicVerifier({ newVerificationId: () => `ver_fy${String(++n).padStart(8, '0')}`, now: () => '2026-12-02T15:00:00-05:00' })

/* ------------------------------------------------------------------ *
 * B1: evidence must be for the investigation's year
 * ------------------------------------------------------------------ */

describe('B1: every evidence item is held to the investigation’s fiscal year', () => {
  /** A no-sales (citywide) property record moved to a given parcel and year, keeping its dataset consistent. */
  function noSalesRecord(id: string, parcelId: string, fiscalYear: number, investigationId: string): Evidence {
    const record = clone(ALL_EVIDENCE.find((e) => e.type === 'property-record' && !e.provenance.dataset.hasSalePrices)!) as unknown as Json
    const prov = record.provenance as Json
    return valid({
      ...record,
      evidenceId: id,
      investigationId,
      scope: { ...(record.scope as Json), parcelId, fiscalYear },
      data: { ...(record.data as Json), valuationDate: `${fiscalYear - 1}-01-01` },
      provenance: { ...prov, dataset: { ...(prov.dataset as Json), fiscalYear, valuationDate: `${fiscalYear - 1}-01-01` } },
    })
  }
  function thinEquity(): Evidence {
    const base = clone(evidence('ev_f02_valuation')) as unknown as Json
    return valid({
      ...base,
      evidenceId: 'ev_test_fy_equitythin',
      type: 'equity-comparison',
      provenance: { ...(base.provenance as Json), calculation: 'assess.assess', legalSource: null, inputs: [] },
      limitations: ['synthetic-data', 'equity-not-overvaluation', 'disproportionate-high-legal-bar'],
      data: { status: 'insufficient-data', comparableCount: 2, minimumRequired: 5, reason: 'too-few-comparables' },
    })
  }
  const equity = thinEquity()
  const statement = ALL_EVIDENCE.find((e) => e.type === 'homeowner-statement' && e.scope.kind === 'parcel')!
  const noSales = ALL_EVIDENCE.find((e) => e.type === 'property-record' && !e.provenance.dataset.hasSalePrices)!
  const store = storeOf([...ALL_EVIDENCE, equity])

  /** Each yearless claim the review reproduced, with the one evidence item it cites. */
  const cases: [string, Evidence, Json][] = [
    ['f18 insufficient sales (sales-valuation abstention)', evidence('ev_f05_abstention'), { type: 'insufficient-evidence', subject: 'sales-valuation', found: (evidence('ev_f05_abstention').data as Json).found, needed: 3 }],
    ['no sales coverage (property record without sale prices)', noSales, { type: 'insufficient-evidence', subject: 'sales-valuation', found: null, needed: null }],
    ['insufficient equity evidence', equity, { type: 'insufficient-evidence', subject: 'equity-comparison', found: 2, needed: 5 }],
    ['awaiting a filing date (appeal-timeline)', evidence('ev_f11a_awaiting'), { type: 'insufficient-evidence', subject: 'appeal-timeline', found: null, needed: null }],
    ['a parcel-scoped homeowner statement', statement, { type: 'homeowner-statement', topic: (statement.data as Json).topic, attribution: 'homeowner-reported', verified: false }],
  ]

  for (const [label, ev, body] of cases) {
    const c = claim({ claimId: 'clm_test_fyyearless', evidenceIds: [ev.evidenceId], ...body })
    const { parcelId, fiscalYear } = scopeOf(ev)

    it(`${label}: passes in an investigation of the evidence’s own year`, () => {
      expect(reasonsFor(c, caseFor(parcelId, fiscalYear), store)).toEqual([])
    })

    it(`${label}: is wrong-fiscal-year in an investigation of the next or previous year`, () => {
      expect(reasonsFor(c, caseFor(parcelId, fiscalYear + 1), store)).toEqual(['wrong-fiscal-year'])
      expect(reasonsFor(c, caseFor(parcelId, fiscalYear - 1), store)).toEqual(['wrong-fiscal-year'])
      const result = verify({ claims: [c], store, caseState: caseFor(parcelId, fiscalYear + 1) })
      expect(result.status).toBe('reject')
      expect(result.findings[0].reasons).toContain('wrong-fiscal-year')
    })
  }

  it('the f18 published claim and FY2026 evidence are rejected in an FY2027 investigation of the same parcel', () => {
    const f18 = loadFixture('f18-insufficient-sales-verified-result', 'AgentEvent') as unknown as { claims: Claim[]; evidence: Evidence[] }
    const pid = scopeOf(f18.evidence[0]).parcelId
    expect(verify({ claims: f18.claims, store: storeOf(f18.evidence), caseState: caseFor(pid, 2026) }).deterministic.status).toBe('pass')
    const later = verify({ claims: f18.claims, store: storeOf(f18.evidence), caseState: caseFor(pid, 2027) })
    expect(later.status).toBe('reject')
    expect(later.findings[0].reasons).toEqual(['wrong-fiscal-year'])
  })

  it('a second citation cannot slip in another year’s evidence, in either order', () => {
    const v = evidence('ev_f05_abstention')
    const { parcelId, fiscalYear } = scopeOf(v)
    const sameYear = noSalesRecord('ev_test_fy_samerecord', parcelId, fiscalYear, v.investigationId)
    const otherYear = noSalesRecord('ev_test_fy_oldrecord', parcelId, fiscalYear - 1, v.investigationId)
    const st = storeOf([...ALL_EVIDENCE, sameYear, otherYear])
    const base = { claimId: 'clm_test_fymixed', type: 'insufficient-evidence', subject: 'sales-valuation', found: null, needed: null }
    expect(reasonsFor(claim({ ...base, evidenceIds: [sameYear.evidenceId] }), caseFor(parcelId, fiscalYear), st)).toEqual([])
    for (const evidenceIds of [[sameYear.evidenceId, otherYear.evidenceId], [otherYear.evidenceId, sameYear.evidenceId]]) {
      expect(reasonsFor(claim({ ...base, evidenceIds }), caseFor(parcelId, fiscalYear), st), evidenceIds.join()).toEqual(['wrong-fiscal-year'])
    }
  })

  it('general evidence carries no year and passes in any investigation', () => {
    const disclaimer = (loadFixture('f14-verified-result-event', 'AgentEvent') as unknown as { claims: Json[] }).claims.find((c) => c.claimId === 'clm_f14_disclaimer')!
    for (const year of [2025, 2026, 2027]) expect(reasonsFor(claim(disclaimer), caseFor('2209990000', year))).toEqual([])
  })

  it('claims that carry a year are still checked against their evidence and the case', () => {
    const assessed = (loadFixture('f14-verified-result-event', 'AgentEvent') as unknown as { claims: Json[] }).claims.find((c) => c.claimId === 'clm_f14_assessed')!
    expect(reasonsFor(claim(assessed), caseFor('2209990000', 2026))).toEqual([])
    expect(reasonsFor(claim(assessed), caseFor('2209990000', 2027))).toEqual(['wrong-fiscal-year'])
    expect(reasonsFor(claim({ ...assessed, fiscalYear: 2027, valuationDate: '2026-01-01' }), caseFor('2209990000', 2026))).toEqual(['wrong-fiscal-year'])
  })
})

/* ------------------------------------------------------------------ *
 * B2: the filing-deadline exception
 * ------------------------------------------------------------------ */

describe('B2: a filing deadline for another year is only the next deadline of a historical investigation', () => {
  const AS_OF = '2026-12-02'
  const FY2026 = caseFor('2209990000', 2026, AS_OF) // historical: its deadline, 2026-02-02, has passed
  const historical = evidence('ev_f14_deadline') // FY2026, filingDeadlineForYear
  const next = evidence('ev_f11_deadline') // FY2027, nextFilingDeadline, computed on 2026-12-02

  /** Deadline evidence for a year, with the given provenance, computed on AS_OF. */
  function deadline(id: string, fiscalYear: number, calculation: 'deadline.filingDeadlineForYear' | 'deadline.nextFilingDeadline', date?: string): Evidence {
    const e = clone(historical) as unknown as Json
    const nominal = `${fiscalYear}-02-01`
    const operative = date ?? toISO(rollToBusinessDay({ year: fiscalYear, month: 2, day: 1 }))
    const passed = operative < AS_OF
    return valid({
      ...e,
      evidenceId: id,
      scope: { kind: 'fiscal-year', fiscalYear },
      provenance: { ...(e.provenance as Json), calculation },
      limitations: passed ? ['synthetic-data', 'holidays-not-modelled', 'confirm-date-on-bill', 'historical-year-deadline-passed'] : ['synthetic-data', 'holidays-not-modelled', 'confirm-date-on-bill'],
      data: { ...(e.data as Json), nominal: date ?? nominal, deadline: operative, rolled: date ? false : operative !== nominal, timing: passed ? 'passed' : 'upcoming' },
    })
  }
  const claimFor = (ev: Evidence, patch: Json = {}) =>
    claim({
      claimId: 'clm_test_fydeadline',
      evidenceIds: [ev.evidenceId],
      type: 'filing-deadline',
      fiscalYear: scopeOf(ev).fiscalYear,
      date: (ev.data as Json).deadline,
      dateType: 'abatement-filing-deadline',
      basis: 'due-date-of-first-actual-bill',
      timeZone: 'America/New_York',
      timing: (ev.data as Json).timing,
      confirmOnBill: true,
      ...patch,
    })

  it('the exception is what deadline.ts says: on 2026-12-02 the next deadline is FY2027, 2027-02-01', () => {
    const n = nextFilingDeadline({ year: 2026, month: 12, day: 2 })
    expect([n.fiscalYear, toISO(n.date)]).toEqual([2027, '2027-02-01'])
    expect(FY2026.analysisMode).toBe('historical')
  })

  it('FY2026 historical filing deadline in an FY2026 investigation is supported', () => {
    expect(reasonsFor(claimFor(historical), FY2026)).toEqual([])
  })

  it('FY2027 next filing deadline in the FY2026 historical investigation is supported', () => {
    expect(reasonsFor(claimFor(next), FY2026)).toEqual([])
    expect(verify({ claims: [claimFor(next)], store: STORE, caseState: FY2026 }).deterministic.status).toBe('pass')
  })

  for (const fy of [2025, 2028]) {
    it(`FY${fy}, an unrelated year, is wrong-fiscal-year even when the claim and evidence agree`, () => {
      const ev = deadline(`ev_test_fy${fy}`, fy, 'deadline.filingDeadlineForYear')
      const st = storeOf([...ALL_EVIDENCE, ev])
      expect(reasonsFor(claimFor(ev), FY2026, st)).toEqual(['wrong-fiscal-year'])
      expect(verify({ claims: [claimFor(ev)], store: st, caseState: FY2026 }).status).toBe('reject')
    })
  }

  it('FY2028 presented as the next deadline is wrong-fiscal-year: the recomputed next deadline is FY2027', () => {
    const ev = deadline('ev_test_fy2028next', 2028, 'deadline.nextFilingDeadline')
    expect(reasonsFor(claimFor(ev), FY2026, storeOf([...ALL_EVIDENCE, ev]))).toEqual(['wrong-fiscal-year'])
  })

  it('FY2027 evidence from filingDeadlineForYear cannot use the next-deadline exception', () => {
    const ev = deadline('ev_test_fy2027foryear', 2027, 'deadline.filingDeadlineForYear')
    const st = storeOf([...ALL_EVIDENCE, ev])
    expect((ev.data as Json).deadline).toBe('2027-02-01') // the same date as the real next deadline
    expect(reasonsFor(claimFor(ev), FY2026, st)).toEqual(['wrong-fiscal-year'])
  })

  it('a next-deadline exception holds only in a historical investigation', () => {
    // On 2027-01-21, FY2027 is current-year and its own deadline is the next one: no other year is allowed.
    const current = caseFor('2209990000', 2027, '2027-01-21')
    expect(current.analysisMode).toBe('current-year')
    expect(reasonsFor(claimFor(next), current)).toContain('invalid-date') // computed on another day: stale
    const ev2028 = deadline('ev_test_fy2028cur', 2028, 'deadline.nextFilingDeadline')
    expect(reasonsFor(claimFor(ev2028), current, storeOf([...ALL_EVIDENCE, ev2028]))).toContain('wrong-fiscal-year')
  })

  it('an incorrect next-deadline calculation is rejected, even when the claim copies it', () => {
    const wrongDate = deadline('ev_test_fy2027bent', 2027, 'deadline.nextFilingDeadline', '2027-02-03')
    const st = storeOf([...ALL_EVIDENCE, wrongDate])
    expect(reasonsFor(claimFor(wrongDate), FY2026, st)).toEqual(['invalid-date'])
    // The right evidence, but the claim states another date or another year.
    expect(reasonsFor(claimFor(next, { date: '2027-02-03' }), FY2026)).toEqual(['invalid-date'])
    expect(reasonsFor(claimFor(next, { fiscalYear: 2026 }), FY2026)).toEqual(['wrong-fiscal-year'])
    expect(reasonsFor(claimFor(historical, { fiscalYear: 2027 }), FY2026)).toEqual(['wrong-fiscal-year'])
  })

  it('multiple deadline citations with inconsistent years or provenance are rejected, in either order', () => {
    const foryear2027 = deadline('ev_test_fy2027mixed', 2027, 'deadline.filingDeadlineForYear')
    const st = storeOf([...ALL_EVIDENCE, foryear2027])
    const pairs: [Evidence, Evidence, number][] = [
      [historical, next, 2026], // FY2026 and FY2027 together, claimed as FY2026
      [historical, next, 2027], // ... or as FY2027
      [next, foryear2027, 2027], // the same year, but one item lacks next-deadline provenance
    ]
    for (const [a, b, fy] of pairs) {
      for (const evidenceIds of [[a.evidenceId, b.evidenceId], [b.evidenceId, a.evidenceId]]) {
        const c = claimFor(next, { evidenceIds, fiscalYear: fy, date: fy === 2026 ? '2026-02-02' : '2027-02-01', timing: fy === 2026 ? 'passed' : 'upcoming' })
        expect(reasonsFor(c, FY2026, st), `${evidenceIds.join()} as FY${fy}`).toContain('wrong-fiscal-year')
      }
    }
  })

  it('the existing cut-off, timing and computation-date checks still apply to the next deadline', () => {
    expect(reasonsFor(claimFor(next, { timing: 'passed' }), FY2026)).toEqual(['invalid-date'])
    const bent = clone(next) as unknown as Json
    ;(bent.data as Json).cutoff = { hour: 16, timeZone: 'America/New_York' }
    const st: TrustedEvidenceStore = { get: (id) => (id === next.evidenceId ? (bent as unknown as Evidence) : STORE.get(id)) }
    expect(reasonsFor(claimFor(next), FY2026, st)).toEqual(['invalid-date'])
    expect(reasonsFor(claimFor(next), caseFor('2209990000', 2026, '2026-12-20'))).toEqual(['invalid-date'])
  })
})

describe('storeOf is a test helper with stated duplicate-id semantics', () => {
  it('holds the last item listed for an id, like a Map built from the list', () => {
    const a = evidence('ev_f01_record')
    const b = { ...clone(a), data: { ...clone(a.data), assessedTotal: (a.data as { assessedTotal: number }).assessedTotal + 1 } } as Evidence
    expect(storeOf([a, b]).get(a.evidenceId)).toBe(b)
    expect(storeOf([b, a]).get(a.evidenceId)).toBe(a)
  })
})
