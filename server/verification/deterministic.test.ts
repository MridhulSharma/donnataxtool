/**
 * C-02 tests. The shared fixtures from A-01 are the answer key:
 *   - f12a → f12b and f17b → f17c are the deterministic rejections C-02 must reproduce;
 *   - f14, f17a, f18, f19c and f09b are published results C-02 must pass.
 * Then one test per rejection reason, the legal recomputations, the binding,
 * and failing closed.
 */
import { describe, expect, it } from 'vitest'
import {
  contentDigest,
  safeParseContract,
  type CaseState,
  type Claim,
  type ClaimFinding,
  type Evidence,
  type TrustedEvidenceStore,
  type VerificationResult,
} from '../../shared/contracts'
import { FIXTURES, loadFixture, loadFixtureMany } from '../../shared/fixtures'
import { checkClaim, createDeterministicVerifier, storeOf, supportingTypes, VERIFIER_VERSION, VerifierUnavailableError } from './deterministic'

type Json = Record<string, unknown>
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** Every evidence item in the shared fixtures, by id (an id means the same content everywhere). */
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

/** A confirmed case for one parcel and year, from the shared CaseState fixture. */
function caseFor(parcelId: string, fiscalYear: number, asOf = '2026-12-02'): CaseState {
  const state = clone(loadFixture('f09a-case-state-conflict', 'CaseState')) as unknown as Json
  state.parcel = { status: 'confirmed', parcelId, confirmedOn: asOf }
  state.requestedFiscalYear = fiscalYear
  state.asOf = asOf
  state.analysisMode = fiscalYear >= 2027 || asOf >= '2027-02-02' ? 'current-year' : 'historical'
  state.dataset = null
  state.homeownerStatements = []
  const parsed = safeParseContract('CaseState', state)
  if (!parsed.ok) throw new Error(`test case state invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

let n = 0
const verify = createDeterministicVerifier({ newVerificationId: () => `ver_test${String(++n).padStart(6, '0')}`, now: () => '2026-12-02T15:00:00-05:00' })

/** Run the verifier and insist that what it returns is a valid VerificationResult. */
function run(claims: readonly Claim[], state: CaseState, store: TrustedEvidenceStore = STORE): VerificationResult {
  const result = verify({ claims, store, caseState: state })
  const parsed = safeParseContract('VerificationResult', result)
  expect(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.issues)).toBe(true)
  return result
}
const det = (r: VerificationResult) => r.findings.filter((f) => f.layer === 'deterministic')
const shape = (f: ClaimFinding) => ({ claimId: f.claimId, verdict: f.verdict, reasons: [...f.reasons].sort(), evidenceIds: f.evidenceIds })

/** A claim built from plain data, validated so the verifier sees a well-formed Claim. */
function claim(value: Json): Claim {
  const parsed = safeParseContract('Claim', value)
  if (!parsed.ok) throw new Error(`test claim invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}
const reasonsFor = (c: Claim, state: CaseState, store: TrustedEvidenceStore = STORE) => [...checkClaim(c, store, state).reasons].sort()

/* The published f14 claims, edited one field at a time to make each rejection. */
const F14 = loadFixture('f14-verified-result-event', 'AgentEvent') as unknown as { claims: Json[] }
const f14 = (id: string, patch: Json = {}) => claim({ ...clone(F14.claims.find((c) => c.claimId === id)!), ...patch })
const F14_CASE = caseFor('2209990000', 2026)

describe('C-02 reproduces the A-01 answer key', () => {
  it('f12a → f12b: overstated difference, wrong year and an invented source are rejected; the disclaimer passes', () => {
    const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')
    const expected = (loadFixture('f12b-verification-rejection', 'VerificationResult').findings as ClaimFinding[]).filter((f) => f.layer === 'deterministic')
    const result = run(claims, F14_CASE)
    expect(det(result).map(shape)).toEqual(expected.map(shape))
    expect(result.status).toBe('reject')
    expect(result.deterministic).toEqual({ status: 'reject', verifierVersion: VERIFIER_VERSION })
  })

  it('f17b → f17c: "not found" resting on an unestablished absence is unsupported-conclusion', () => {
    const claims = [loadFixture('f17b-unsupported-not-found-claim', 'Claim')]
    const expected = loadFixture('f17c-not-found-rejection', 'VerificationResult').findings
    expect(det(run(claims, caseFor('0109990020', 2026))).map(shape)).toEqual(expected.map(shape))
  })

  for (const [id, parcel, year] of [
    ['f14-verified-result-event', '2209990000', 2026],
    ['f17a-not-found-verified-result', '0109990000', 2026],
    ['f18-insufficient-sales-verified-result', '2209990030', 2026],
    ['f19c-year-search-unresolved-verified-result', '2209990000', 2027],
    ['f09b-partial-result-conflict', '2209990040', 2026],
  ] as const) {
    it(`${id}: every published claim passes, consulting the same evidence`, () => {
      const event = loadFixture(id, 'AgentEvent') as unknown as { claims: Claim[]; evidence: Evidence[]; verification: VerificationResult }
      const result = run(event.claims, caseFor(parcel, year), storeOf(event.evidence))
      const published = event.verification.findings.filter((f) => f.layer === 'deterministic')
      expect(det(result).map(shape)).toEqual(published.map(shape))
      expect(result.deterministic.status).toBe('pass')
    })
  }
})

describe('C-02: one test per rejection reason', () => {
  it('unknown-evidence + fabricated-source: a well-formed id the store does not hold', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { evidenceIds: ['ev_not_in_store'] }), F14_CASE)).toEqual(['fabricated-source', 'unknown-evidence'])
  })

  it('unknown-evidence + fabricated-source: evidence issued to another investigation', () => {
    const foreign = { ...clone(evidence('ev_f01_record')), investigationId: 'inv_someoneelse' } as Evidence
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f01_record' ? foreign : STORE.get(id)) }
    expect(reasonsFor(f14('clm_f14_assessed'), F14_CASE, store)).toEqual(['fabricated-source', 'unknown-evidence'])
  })

  it('wrong-parcel: the claim names another parcel than the case and its evidence', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { parcelId: '2209990099' }), F14_CASE)).toEqual(['wrong-parcel'])
  })

  it('wrong-parcel: the evidence is for another parcel than the case', () => {
    expect(reasonsFor(f14('clm_f14_assessed'), caseFor('2209990099', 2026))).toContain('wrong-parcel')
  })

  it('wrong-fiscal-year: FY2027 claimed against FY2026 evidence (f12a clm_f12_wrong_year)', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { fiscalYear: 2027, valuationDate: '2026-01-01' }), F14_CASE)).toEqual(['wrong-fiscal-year'])
  })

  it('wrong-parcel: evidence for another parcel, cited by a claim that names no parcel', () => {
    const c = claim({ claimId: 'clm_test_otherparcel', evidenceIds: ['ev_f05_abstention'], type: 'insufficient-evidence', subject: 'sales-valuation', found: 2, needed: 3 })
    expect(reasonsFor(c, F14_CASE)).toEqual(['wrong-parcel'])
  })

  it('wrong-parcel: the claim names another parcel than its evidence, with no parcel confirmed yet', () => {
    const open = clone(caseFor('2209990000', 2026)) as unknown as Json
    open.parcel = { status: 'none' }
    open.status = 'collecting'
    const parsed = safeParseContract('CaseState', open)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(reasonsFor(f14('clm_f14_assessed', { parcelId: '2209990099' }), parsed.value)).toEqual(['wrong-parcel'])
  })

  it('wrong-fiscal-year: the case asks about FY2027, the claim says FY2027, but the evidence is FY2026', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { fiscalYear: 2027, valuationDate: '2026-01-01' }), caseFor('2209990000', 2027))).toEqual(['wrong-fiscal-year'])
    expect(reasonsFor(f14('clm_f14_deadline', { fiscalYear: 2027 }), F14_CASE)).toEqual(['wrong-fiscal-year'])
  })

  it('wrong-fiscal-year: a claim for a year the case did not ask about', () => {
    expect(reasonsFor(f14('clm_f14_assessed'), caseFor('2209990000', 2027))).toContain('wrong-fiscal-year')
  })

  it('mismatched-value: difference above range ≠ evidence aboveRangeBy', () => {
    expect(reasonsFor(f14('clm_f14_difference', { value: { unit: 'USD', amount: 250000 } }), F14_CASE)).toEqual(['mismatched-value'])
  })

  it('mismatched-value: assessed value, estimate bounds, count and confidence', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { value: { unit: 'USD', amount: 1 } }), F14_CASE)).toEqual(['mismatched-value'])
    expect(reasonsFor(f14('clm_f14_range', { low: { unit: 'USD', amount: 1 } }), F14_CASE)).toEqual(['mismatched-value'])
    expect(reasonsFor(f14('clm_f14_count', { value: { unit: 'comparables', count: 99 } }), F14_CASE)).toEqual(['mismatched-value'])
    const range = F14.claims.find((c) => c.claimId === 'clm_f14_range')!
    const other = ['none', 'weak', 'moderate', 'strong'].find((x) => x !== range.confidence)
    expect(reasonsFor(f14('clm_f14_range', { confidence: other }), F14_CASE)).toEqual(['mismatched-value'])
  })

  it('mismatched-value: the $65 transfer fee claimed as the entry fee (f12a clm_f12_invented)', () => {
    expect(reasonsFor(f14('clm_f14_fee', { value: { unit: 'USD', amount: 65 } }), F14_CASE)).toEqual(['mismatched-value'])
  })

  it('mismatched-value: a recorded attribute that differs from the record', () => {
    const c = loadFixture('f09b-partial-result-conflict', 'AgentEvent') as unknown as { claims: Json[] }
    const area = clone(c.claims.find((x) => x.type === 'recorded-attribute')!) as Json
    ;((area.attribute as Json).value as Json).amount = 1100
    expect(reasonsFor(claim(area), caseFor('2209990040', 2026))).toEqual(['mismatched-value'])
  })

  it('invalid-date: a filing deadline that is not the date on the evidence', () => {
    expect(reasonsFor(f14('clm_f14_deadline', { date: '2026-03-15' }), F14_CASE)).toEqual(['invalid-date'])
  })

  it('wrong-fiscal-year: a date that is another fiscal year’s deadline', () => {
    expect(reasonsFor(f14('clm_f14_deadline', { date: '2027-02-01' }), F14_CASE)).toEqual(['wrong-fiscal-year'])
  })

  it('invalid-date: a passed deadline presented as upcoming', () => {
    expect(reasonsFor(f14('clm_f14_deadline', { timing: 'upcoming' }), F14_CASE)).toEqual(['invalid-date'])
  })

  it('invalid-date: a valuation date that is not the record’s', () => {
    expect(reasonsFor(f14('clm_f14_assessed', { valuationDate: '2025-06-01' }), F14_CASE)).toEqual(['invalid-date'])
  })

  it('unsupported-conclusion: above-range position where the evidence is within range', () => {
    const within = evidence('ev_f03_valuation')
    const c = claim({ claimId: 'clm_test_position', evidenceIds: [within.evidenceId], type: 'assessment-position', parcelId: (within.scope as Json).parcelId, fiscalYear: 2026, analysis: 'sales', position: 'above-range' })
    expect(reasonsFor(c, caseFor((within.scope as Json).parcelId as string, 2026))).toEqual(['unsupported-conclusion'])
  })

  it('unsupported-conclusion: an exemption lead resting on record-check evidence', () => {
    const checks = evidence('ev_f08_checks')
    const pid = (checks.scope as Json).parcelId as string
    const c = claim({ claimId: 'clm_test_lead', evidenceIds: ['ev_f08_checks'], type: 'exemption-lead', parcelId: pid, fiscalYear: 2026, leadId: 'residential', status: 'missing', eligibility: 'not-determined' })
    expect(reasonsFor(c, caseFor(pid, 2026))).toEqual(['unsupported-conclusion'])
  })

  it('unsupported-conclusion: a record check, lead or statement topic the evidence does not hold', () => {
    const checks = evidence('ev_f08_checks')
    const pid = (checks.scope as Json).parcelId as string
    const held = new Set(((checks.data as Json).checks as Json[]).map((x) => x.checkId))
    const absent = ['no-area', 'area-outlier', 'condition', 'remodel', 'permit-remodel', 'permit-no-remodel', 'jump', 'no-residential-exemption'].find((x) => !held.has(x))!
    const c = claim({ claimId: 'clm_test_check', evidenceIds: ['ev_f08_checks'], type: 'record-discrepancy', parcelId: pid, fiscalYear: 2026, checkId: absent, characterization: 'question-for-assessor' })
    expect(reasonsFor(c, caseFor(pid, 2026))).toEqual(['unsupported-conclusion'])
  })

  it('unsupported-conclusion: a lead status, statement topic or legal source the evidence does not say', () => {
    const leads = evidence('ev_f10_leads')
    const pid = (leads.scope as Json).parcelId as string
    const held = ((leads.data as Json).leads as Json[]).find((l) => l.leadId === 'residential')!
    const otherStatus = ['applied', 'missing', 'worth-checking'].find((x) => x !== held.status)
    const lead = { claimId: 'clm_test_leadstatus', evidenceIds: ['ev_f10_leads'], type: 'exemption-lead', parcelId: pid, fiscalYear: 2026, leadId: 'residential', eligibility: 'not-determined' }
    expect(reasonsFor(claim({ ...lead, status: held.status }), caseFor(pid, 2026))).toEqual([])
    expect(reasonsFor(claim({ ...lead, status: otherStatus }), caseFor(pid, 2026))).toEqual(['unsupported-conclusion'])

    const f09 = loadFixture('f09b-partial-result-conflict', 'AgentEvent') as unknown as { claims: Json[] }
    const stated = clone(f09.claims.find((x) => x.type === 'homeowner-statement')!)
    expect(reasonsFor(claim({ ...stated, topic: 'purchase' }), caseFor('2209990040', 2026))).toEqual(['unsupported-conclusion'])

    expect(reasonsFor(f14('clm_f14_disclaimer', { legalSourceId: 'legal.CASE_CITATIONS' }), F14_CASE)).toEqual(['unsupported-conclusion'])
  })

  it('insufficient-evidence: an estimate cited to a valuation that abstained', () => {
    const abst = evidence('ev_f05_abstention')
    const pid = (abst.scope as Json).parcelId as string
    const c = claim({ claimId: 'clm_test_estimate', evidenceIds: ['ev_f05_abstention'], type: 'estimated-value-range', parcelId: pid, fiscalYear: 2026, valuationDate: '2025-01-01', low: { unit: 'USD', amount: 1 }, high: { unit: 'USD', amount: 2 }, comparableCount: 2, confidence: 'weak', label: 'estimate' })
    expect(reasonsFor(c, caseFor(pid, 2026))).toEqual(['insufficient-evidence'])
  })

  it('insufficient-evidence: "too few sales" citing a valuation that did value', () => {
    const c = claim({ claimId: 'clm_test_abstain', evidenceIds: ['ev_f02_valuation'], type: 'insufficient-evidence', subject: 'sales-valuation', found: 2, needed: 3 })
    expect(reasonsFor(c, F14_CASE)).toEqual(['insufficient-evidence'])
  })

  it('mismatched-value: "too few sales" with counts that differ from the abstention record', () => {
    const f18 = loadFixture('f18-insufficient-sales-verified-result', 'AgentEvent') as unknown as { claims: Json[] }
    const c = clone(f18.claims[0]) as Json
    c.found = 0
    expect(reasonsFor(claim(c), caseFor('2209990030', 2026))).toEqual(['mismatched-value'])
  })

  it('invalid-schema: a malformed claim is rejected without being checked', () => {
    const bad = { ...clone(F14.claims[0]), value: { unit: 'USD', amount: -5 } } as unknown as Claim
    const result = run([bad], F14_CASE)
    expect(det(result).map(shape)).toEqual([{ claimId: bad.claimId, verdict: 'reject', reasons: ['invalid-schema'], evidenceIds: [] }])
  })
})

describe('C-02: negative outcomes cite the right evidence', () => {
  it('requested-year-unavailable must state exactly the years the sources hold', () => {
    const o = evidence('ev_f06_outcome')
    const pid = (o.scope as Json).parcelId as string
    const ok = claim({ claimId: 'clm_test_years', evidenceIds: ['ev_f06_outcome'], type: 'parcel-lookup-outcome', parcelId: pid, fiscalYear: 2027, conclusion: 'requested-year-unavailable', availableFiscalYears: [2026] })
    expect(reasonsFor(ok, caseFor(pid, 2027))).toEqual([])
    expect(reasonsFor(claim({ ...ok, availableFiscalYears: [2025] }), caseFor(pid, 2027))).toEqual(['mismatched-value'])
  })

  it('a conclusion stronger than the outcome is unsupported-conclusion (f19b)', () => {
    const o = evidence('ev_f19_outcome')
    const pid = (o.scope as Json).parcelId as string
    const c = claim({ claimId: 'clm_test_overreach', evidenceIds: ['ev_f19_outcome'], type: 'parcel-lookup-outcome', parcelId: pid, fiscalYear: 2027, conclusion: 'requested-year-unavailable', availableFiscalYears: [2026] })
    expect(reasonsFor(c, caseFor(pid, 2027))).toEqual(['unsupported-conclusion'])
  })

  it('no sales coverage: the citywide record with null counts passes; counts are mismatched-value', () => {
    const r = evidence('ev_f07_record')
    const pid = (r.scope as Json).parcelId as string
    const ok = claim({ claimId: 'clm_test_nosales', evidenceIds: ['ev_f07_record'], type: 'insufficient-evidence', subject: 'sales-valuation', found: null, needed: null })
    expect(reasonsFor(ok, caseFor(pid, 2026))).toEqual([])
    expect(reasonsFor(claim({ ...ok, found: 2, needed: 3 }), caseFor(pid, 2026))).toEqual(['mismatched-value'])
  })

  it('"too few sales" citing both the abstention and a no-sales record is mismatched-value, in either order', () => {
    const f18 = loadFixture('f18-insufficient-sales-verified-result', 'AgentEvent') as unknown as { claims: Json[] }
    const abstain = f18.claims.find((c) => c.claimId === 'clm_f18_abstain')!
    const v = evidence('ev_f05_abstention')
    const record = clone(ALL_EVIDENCE.find((e) => e.type === 'property-record' && !e.provenance.dataset.hasSalePrices)!) as unknown as Json
    const scope = v.scope as { parcelId: string; fiscalYear: number }
    const prov = record.provenance as Json
    const noSales = safeParseContract('Evidence', {
      ...record,
      evidenceId: 'ev_test_nosales',
      investigationId: v.investigationId,
      scope: { ...(record.scope as Json), parcelId: scope.parcelId, fiscalYear: scope.fiscalYear },
      data: { ...(record.data as Json), valuationDate: `${scope.fiscalYear - 1}-01-01` },
      provenance: { ...prov, dataset: { ...(prov.dataset as Json), fiscalYear: scope.fiscalYear, valuationDate: `${scope.fiscalYear - 1}-01-01` } },
    })
    if (!noSales.ok) throw new Error(JSON.stringify(noSales.issues))
    const store = storeOf([...ALL_EVIDENCE, noSales.value])
    const state = caseFor(scope.parcelId, scope.fiscalYear)
    expect(reasonsFor(claim(abstain), state, store)).toEqual([])
    for (const evidenceIds of [['ev_f05_abstention', 'ev_test_nosales'], ['ev_test_nosales', 'ev_f05_abstention']]) {
      expect(reasonsFor(claim({ ...clone(abstain), evidenceIds }), state, store), evidenceIds.join()).toEqual(['mismatched-value'])
    }
  })

  it('no sales coverage cannot rest on a record that has sale prices', () => {
    const c = claim({ claimId: 'clm_test_hassales', evidenceIds: ['ev_f01_record'], type: 'insufficient-evidence', subject: 'sales-valuation', found: null, needed: null })
    expect(reasonsFor(c, F14_CASE)).toEqual(['unsupported-conclusion'])
  })

  it('a timeline abstention must cite an awaiting-filing-date timeline', () => {
    const awaiting = evidence('ev_f11a_awaiting')
    const pid = (awaiting.scope as Json).parcelId as string
    const fy = (awaiting.scope as Json).fiscalYear as number
    const ok = claim({ claimId: 'clm_test_awaiting', evidenceIds: ['ev_f11a_awaiting'], type: 'insufficient-evidence', subject: 'appeal-timeline', found: null, needed: null })
    expect(reasonsFor(ok, caseFor(pid, fy))).toEqual([])
    expect(reasonsFor(claim({ ...ok, evidenceIds: ['ev_f11_timeline'] }), caseFor(pid, fy, '2027-01-21'))).toEqual(['unsupported-conclusion'])
  })
})

describe('C-02: equity analysis (no shared fixture holds equity evidence, so one is built here)', () => {
  /** A valid equity-comparison record for the f02 parcel, from the f02 valuation's envelope. */
  function equity(data: Json, id = 'ev_test_equity'): Evidence {
    const base = clone(evidence('ev_f02_valuation')) as unknown as Json
    const value = {
      ...base,
      evidenceId: id,
      type: 'equity-comparison',
      provenance: { ...(base.provenance as Json), calculation: 'assess.assess', legalSource: null, inputs: [] },
      limitations: ['synthetic-data', 'equity-not-overvaluation', 'disproportionate-high-legal-bar'],
      data,
    }
    const parsed = safeParseContract('Evidence', value)
    if (!parsed.ok) throw new Error(`test equity evidence invalid: ${JSON.stringify(parsed.issues)}`)
    return parsed.value
  }
  const scored = equity({ status: 'scored', comparableCount: 6, minimumRequired: 5, subjectRate: 70000, medianRate: 60000, rangeLowRate: 55000, rangeHighRate: 65000, ratio: 1.17, outOfLine: true, classWidened: false, poolComplete: true, areaSource: 'living', confidence: 'moderate' })
  const thin = equity({ status: 'insufficient-data', comparableCount: 3, minimumRequired: 5, reason: 'too-few-comparables' }, 'ev_test_equity_thin')
  const store = storeOf([...ALL_EVIDENCE, scored, thin])
  const pos = { claimId: 'clm_test_equity', evidenceIds: ['ev_test_equity'], type: 'assessment-position', parcelId: '2209990000', fiscalYear: 2026, analysis: 'equity' }

  it('position and count are read from the equity record, not the sales valuation', () => {
    expect(reasonsFor(claim({ ...pos, position: 'above-range' }), F14_CASE, store)).toEqual([])
    expect(reasonsFor(claim({ ...pos, position: 'within-range' }), F14_CASE, store)).toEqual(['unsupported-conclusion'])
    const count = { claimId: 'clm_test_eqcount', evidenceIds: ['ev_test_equity'], type: 'comparable-count', parcelId: '2209990000', fiscalYear: 2026, analysis: 'equity' }
    expect(reasonsFor(claim({ ...count, value: { unit: 'comparables', count: 6 } }), F14_CASE, store)).toEqual([])
    expect(reasonsFor(claim({ ...count, value: { unit: 'comparables', count: 7 } }), F14_CASE, store)).toEqual(['mismatched-value'])
  })

  it('an equity position cited to the sales valuation, or to an equity record that abstained, is rejected', () => {
    expect(reasonsFor(claim({ ...pos, evidenceIds: ['ev_f02_valuation'], position: 'above-range' }), F14_CASE, store)).toEqual(['unsupported-conclusion'])
    expect(reasonsFor(claim({ ...pos, evidenceIds: ['ev_test_equity_thin'], position: 'above-range' }), F14_CASE, store)).toEqual(['insufficient-evidence'])
  })

  it('"too few comparables" for equity must state the record’s counts (needed is 5)', () => {
    const c = { claimId: 'clm_test_eqthin', evidenceIds: ['ev_test_equity_thin'], type: 'insufficient-evidence', subject: 'equity-comparison' }
    expect(reasonsFor(claim({ ...c, found: 3, needed: 5 }), F14_CASE, store)).toEqual([])
    expect(reasonsFor(claim({ ...c, found: 2, needed: 5 }), F14_CASE, store)).toEqual(['mismatched-value'])
    expect(reasonsFor(claim({ ...c, evidenceIds: ['ev_test_equity'], found: 3, needed: 5 }), F14_CASE, store)).toEqual(['insufficient-evidence'])
  })
})

describe('C-02: deadlines, timelines and fees are recomputed from src/lib', () => {
  it('the next filing deadline (FY2027, 2027-02-01) passes when the case is on 2026-12-02', () => {
    const d = evidence('ev_f11_deadline')
    const c = claim({ claimId: 'clm_test_next', evidenceIds: ['ev_f11_deadline'], type: 'filing-deadline', fiscalYear: 2027, date: '2027-02-01', dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing: 'upcoming', confirmOnBill: true })
    expect((d.data as Json).deadline).toBe('2027-02-01')
    expect(reasonsFor(c, caseFor('2209990000', 2026))).toEqual([])
    // Evidence computed on another day than the case's asOf is stale.
    expect(reasonsFor(c, caseFor('2209990000', 2026, '2026-12-20'))).toEqual(['invalid-date'])
  })

  it('evidence whose deadline disagrees with the law is caught, even if the claim copies it', () => {
    const bent = clone(evidence('ev_f14_deadline')) as unknown as Json
    ;(bent.data as Json).deadline = '2026-02-03'
    ;(bent.data as Json).nominal = '2026-02-03'
    ;(bent.data as Json).rolled = false
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f14_deadline' ? (bent as unknown as Evidence) : STORE.get(id)) }
    expect(reasonsFor(f14('clm_f14_deadline', { date: '2026-02-03' }), F14_CASE, store)).toContain('invalid-date')
  })

  it('timeline milestones are counted from the filing date, never from February 1', () => {
    const t = evidence('ev_f11_timeline')
    const pid = (t.scope as Json).parcelId as string
    const state = caseFor(pid, 2027, '2027-01-21')
    const base = { evidenceIds: ['ev_f11_timeline'], type: 'appeal-timeline', parcelId: pid, fiscalYear: 2027, timeZone: 'America/New_York' }
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_dd', milestone: 'deemed-denial', date: '2027-04-20', countedFrom: 'filing-date' }), state)).toEqual([])
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_atb', milestone: 'atb-petition-deadline', date: '2027-07-20', countedFrom: 'deemed-denial' }), state)).toEqual([])
    // Counted from February 1 instead of the filing date: 2027-05-01.
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_feb', milestone: 'deemed-denial', date: '2027-05-01', countedFrom: 'filing-date' }), state)).toEqual(['invalid-date'])
  })

  it('A-03: with a RECEIVED denial on the timeline, no appeal milestone is verified', () => {
    // G.L. c. 59, s. 65 counts from the date of the decision. Contract 0.2 records the day
    // the denial was received, which can be later, so the receipt-counted petition date can
    // be too late, and the deemed-denial date presumes an inaction the notice contradicts.
    const t = evidence('ev_f11_timeline')
    const pid = (t.scope as Json).parcelId as string
    const bent = clone(t) as unknown as Json
    const data = bent.data as Json
    data.writtenDenialOn = '2027-03-01'
    data.atbPetitionBy = '2027-06-01'
    data.atbCountedFrom = 'written-denial'
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f11_timeline' ? (bent as unknown as Evidence) : STORE.get(id)) }
    const state = caseFor(pid, 2027, '2027-03-10')
    const base = { evidenceIds: ['ev_f11_timeline'], type: 'appeal-timeline', parcelId: pid, fiscalYear: 2027, timeZone: 'America/New_York' }
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_rcvd', milestone: 'atb-petition-deadline', date: '2027-06-01', countedFrom: 'written-denial' }), state, store)).toEqual(['unsupported-conclusion'])
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_dd2', milestone: 'deemed-denial', date: '2027-04-20', countedFrom: 'filing-date' }), state, store)).toEqual(['unsupported-conclusion'])
  })

  it('A-03: the petition date moves past a Sunday or legal holiday (G.L. c. 4, s. 9), and C-02 recomputes it', () => {
    const t = evidence('ev_f11_timeline')
    const pid = (t.scope as Json).parcelId as string
    const bent = clone(t) as unknown as Json
    const data = bent.data as Json
    // Filed 2027-01-05: deemed denied 2027-04-05; three months later is Monday 2027-07-05,
    // the observed Independence Day, so the last day is Tuesday 2027-07-06.
    data.filedOn = '2027-01-05'
    data.deemedDeniedOn = '2027-04-05'
    data.atbPetitionBy = '2027-07-06'
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f11_timeline' ? (bent as unknown as Evidence) : STORE.get(id)) }
    const state = caseFor(pid, 2027, '2027-01-21')
    const base = { evidenceIds: ['ev_f11_timeline'], type: 'appeal-timeline', parcelId: pid, fiscalYear: 2027, timeZone: 'America/New_York', milestone: 'atb-petition-deadline', countedFrom: 'deemed-denial' }
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_jul6', date: '2027-07-06' }), state, store)).toEqual([])
    // The unadjusted holiday is refused, in the claim and in the evidence.
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_jul5', date: '2027-07-05' }), state, store)).toEqual(['invalid-date'])
    data.atbPetitionBy = '2027-07-05'
    expect(reasonsFor(claim({ ...base, claimId: 'clm_test_jul5b', date: '2027-07-05' }), state, store)).toEqual(['invalid-date'])
  })

  it('timeline evidence that disagrees with the law is caught, even if the claim copies it', () => {
    const t = evidence('ev_f11_timeline')
    const pid = (t.scope as Json).parcelId as string
    const bent = clone(t) as unknown as Json
    ;(bent.data as Json).deemedDeniedOn = '2027-05-01'
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f11_timeline' ? (bent as unknown as Evidence) : STORE.get(id)) }
    const c = claim({ claimId: 'clm_test_benttimeline', evidenceIds: ['ev_f11_timeline'], type: 'appeal-timeline', parcelId: pid, fiscalYear: 2027, milestone: 'deemed-denial', date: '2027-05-01', countedFrom: 'filing-date', timeZone: 'America/New_York' })
    expect(reasonsFor(c, caseFor(pid, 2027, '2027-01-21'), store)).toEqual(['invalid-date'])
  })

  it('the fee is recomputed with atbEntryFee, so fee evidence that disagrees with the law is caught', () => {
    const bent = clone(evidence('ev_f14_fee')) as unknown as Json
    ;(bent.data as Json).amount = 65
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f14_fee' ? (bent as unknown as Evidence) : STORE.get(id)) }
    expect(reasonsFor(f14('clm_f14_fee', { value: { unit: 'USD', amount: 65 } }), F14_CASE, store)).toEqual(['mismatched-value'])
  })
})

describe('C-02: the result', () => {
  it('binds every submitted claim and every consulted evidence item by digest', () => {
    const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')
    const result = run(claims, F14_CASE)
    expect(result.binding.claims).toEqual(claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) })))
    const consulted = [...new Set(det(result).flatMap((f) => f.evidenceIds))]
    expect(result.binding.evidence.map((b) => b.evidenceId).sort()).toEqual([...consulted].sort())
    for (const b of result.binding.evidence) expect(b.digest).toBe(contentDigest(STORE.get(b.evidenceId)!))
  })

  it('with prose to review, the semantic layer is unavailable until C-03 rules, so the result cannot pass', () => {
    const disclaimer = f14('clm_f14_disclaimer', { explanation: { untrusted: true, text: 'This is legal information, not legal advice.' } })
    const result = run([disclaimer], F14_CASE)
    expect(result.deterministic.status).toBe('pass')
    expect(result.semantic).toEqual({ status: 'unavailable', criticVersion: null })
    expect(result.status).toBe('unavailable')
  })

  it('with no prose, the semantic layer is not-run and a clean result passes', () => {
    const result = run([f14('clm_f14_assessed')], F14_CASE)
    expect(result.semantic).toEqual({ status: 'not-run', criticVersion: null })
    expect(result.status).toBe('pass')
  })

  it('a claim citing two records that disagree is rejected in either citation order', () => {
    const record = evidence('ev_f01_record') as unknown as Json
    const other = safeParseContract('Evidence', { ...clone(record), evidenceId: 'ev_f01_record_other', data: { ...(record.data as Json), assessedTotal: 999_000 } })
    if (!other.ok) throw new Error(JSON.stringify(other.issues))
    const store = storeOf([...ALL_EVIDENCE, other.value])
    for (const evidenceIds of [['ev_f01_record', 'ev_f01_record_other'], ['ev_f01_record_other', 'ev_f01_record']]) {
      expect(reasonsFor(f14('clm_f14_assessed', { evidenceIds }), F14_CASE, store), evidenceIds.join()).toEqual(['mismatched-value'])
    }
    // Two citations of records that agree still pass.
    const twin = safeParseContract('Evidence', { ...clone(record), evidenceId: 'ev_f01_record_twin' })
    if (!twin.ok) throw new Error(JSON.stringify(twin.issues))
    expect(reasonsFor(f14('clm_f14_assessed', { evidenceIds: ['ev_f01_record', 'ev_f01_record_twin'] }), F14_CASE, storeOf([...ALL_EVIDENCE, twin.value]))).toEqual([])
  })

  it('a batch that consults more evidence than one message may bind (50) is unavailable, and still parses', () => {
    const record = evidence('ev_f01_record') as unknown as Json
    const copies = Array.from({ length: 51 }, (_, i) => {
      const parsed = safeParseContract('Evidence', { ...clone(record), evidenceId: `ev_copy_${String(i).padStart(4, '0')}` })
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
      return parsed.value
    })
    const store = storeOf([...ALL_EVIDENCE, ...copies])
    const claims = [0, 1, 2].map((k) =>
      f14('clm_f14_assessed', { claimId: `clm_batch_${k}000`, evidenceIds: copies.slice(k * 17, k * 17 + 17).map((e) => e.evidenceId) }),
    )
    const result = run(claims, F14_CASE, store) // run() insists the result parses
    expect(result.status).toBe('unavailable')
    expect(result.deterministic.status).toBe('unavailable')
    // At the limit (50 items) the same batch passes.
    const fifty = run([...claims.slice(0, 2), f14('clm_f14_assessed', { claimId: 'clm_batch_2000', evidenceIds: copies.slice(34, 50).map((e) => e.evidenceId) })], F14_CASE, store)
    expect(fifty.status).toBe('pass')
    expect(fifty.binding.evidence).toHaveLength(50)
  })

  it('fails closed: if the store throws, the result is unavailable, never pass', () => {
    const broken: TrustedEvidenceStore = {
      get: () => {
        throw new Error('store down')
      },
    }
    const result = run([f14('clm_f14_assessed')], F14_CASE, broken)
    expect(result.status).toBe('unavailable')
    expect(result.deterministic.status).toBe('unavailable')
    expect(result.findings).toEqual([])
  })

  it('a deterministic rejection is never outweighed: one bad claim rejects the whole result', () => {
    const result = run([f14('clm_f14_assessed'), f14('clm_f14_difference', { value: { unit: 'USD', amount: 1 } })], F14_CASE)
    expect(result.status).toBe('reject')
  })

  it('is deterministic: the same input gives the same findings and binding', () => {
    const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')
    const a = run(claims, F14_CASE)
    const b = run(claims, F14_CASE)
    expect(b.findings).toEqual(a.findings)
    expect(b.binding).toEqual(a.binding)
  })

  it('every claim type has supporting evidence types the contract defines', () => {
    const types = new Set(ALL_EVIDENCE.map((e) => e.type))
    for (const c of [...F14.claims, ...loadFixtureMany('f12a-rejected-claims', 'Claim')]) {
      for (const t of supportingTypes(c as Claim)) expect(types.has(t) || t === 'equity-comparison', t).toBe(true)
    }
  })
})

describe('C-02: fail closed, and the input preconditions', () => {
  const ok = { newVerificationId: () => 'ver_precond0001', now: () => '2026-12-02T15:00:00-05:00' }
  const input = (claims: readonly Claim[], store: TrustedEvidenceStore = STORE) => ({ claims, store, caseState: F14_CASE })

  it('a digest that fails while checking (evidence that is not plain data) gives unavailable, never pass', () => {
    const cyclic = clone(evidence('ev_f01_record')) as unknown as Json
    cyclic.self = cyclic
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f01_record' ? (cyclic as unknown as Evidence) : STORE.get(id)) }
    const result = createDeterministicVerifier(ok)(input([f14('clm_f14_assessed')], store))
    expect(safeParseContract('VerificationResult', result).ok).toBe(true)
    expect(result.status).toBe('unavailable')
    expect(result.findings).toEqual([])
  })

  const BROKEN: [string, () => unknown][] = [
    ['the id source throws', () => createDeterministicVerifier({ ...ok, newVerificationId: () => { throw new Error('ids down') } })(input([f14('clm_f14_assessed')]))],
    ['the clock throws', () => createDeterministicVerifier({ ...ok, now: () => { throw new Error('clock down') } })(input([f14('clm_f14_assessed')]))],
    ['the clock returns something that is not an instant', () => createDeterministicVerifier({ ...ok, now: () => 'yesterday' })(input([f14('clm_f14_assessed')]))],
    ['the id source returns something that is not a ver_ id', () => createDeterministicVerifier({ ...ok, newVerificationId: () => 'nope' })(input([f14('clm_f14_assessed')]))],
    ['the batch is empty', () => createDeterministicVerifier(ok)(input([]))],
    ['the batch has more than 50 claims', () => createDeterministicVerifier(ok)(input(Array.from({ length: 51 }, (_, i) => f14('clm_f14_assessed', { claimId: `clm_many_${String(i).padStart(4, '0')}` }))))],
    ['a claim cannot be digested (not plain data)', () => {
      const cyclic = clone(F14.claims[0]) as Json
      cyclic.self = cyclic
      return createDeterministicVerifier(ok)(input([cyclic as unknown as Claim]))
    }],
    ['a claim has no valid id', () => createDeterministicVerifier(ok)(input([{ ...clone(F14.claims[0]), claimId: 'not-an-id' } as unknown as Claim]))],
  ]
  for (const [what, call] of BROKEN) {
    it(`when ${what}, it throws VerifierUnavailableError: no result exists, and nothing can pass`, () => {
      expect(call).toThrow(VerifierUnavailableError)
    })
  }

  it('a claim that is plain data but malformed is not a precondition failure: it is rejected as invalid-schema', () => {
    const bad = { ...clone(F14.claims[0]), value: { unit: 'USD', amount: -5 } } as unknown as Claim
    const result = createDeterministicVerifier(ok)(input([bad]))
    expect(result.status).toBe('reject')
    expect(result.findings[0].reasons).toEqual(['invalid-schema'])
  })
})
