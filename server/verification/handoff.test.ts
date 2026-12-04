/**
 * C-01: the 17 verification cases AGENT_HANDOFF.md asks for ("C-01 test cases
 * still needed"), numbered as in the handoff so each can be traced.
 *
 * Every case runs through the published seam (`DeterministicVerifier`), not
 * through C-02's internals, and every result must parse as a
 * VerificationResult. Cases 11 and 12 run C-03's critic on C-02's result,
 * with a mocked provider. Cases 14 and 17 now execute against the actual A-08 coordinator; the
 * supporting contract checks remain in place.
 */
import { describe, expect, it } from 'vitest'
import { createPublicationCoordinator } from '../publication'
import { EvidenceLedger, sequentialIds } from '../registry'
import { F14 as PUB_F14, F14_CASE as PUB_CASE, f14 as publicationClaim } from './testkit'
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
import { createDeterministicVerifier, storeOf } from './deterministic'
import { createSemanticCritic, type CriticProvider } from './semantic'

type Json = Record<string, unknown>
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** Every evidence item in the shared fixtures (an id means the same content everywhere). */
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
const evidence = (id: string) => {
  const e = ALL_EVIDENCE.find((x) => x.evidenceId === id)
  if (!e) throw new Error(`no fixture evidence ${id}`)
  return e
}
const parcelOf = (e: Evidence) => (e.scope as { parcelId: string }).parcelId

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

function claim(value: Json): Claim {
  const parsed = safeParseContract('Claim', value)
  if (!parsed.ok) throw new Error(`test claim invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

let n = 0
const verify = createDeterministicVerifier({ newVerificationId: () => `ver_c01${String(++n).padStart(6, '0')}`, now: () => '2026-12-02T15:00:00-05:00' })

/** Run one claim through the seam; the result must parse. Returns the overall status and the claim's reasons. */
function verdict(c: Claim, state: CaseState, store: TrustedEvidenceStore = STORE) {
  const result = verify({ claims: [c], store, caseState: state })
  const parsed = safeParseContract('VerificationResult', result)
  expect(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.issues)).toBe(true)
  const finding = result.findings.find((f) => f.claimId === c.claimId && f.layer === 'deterministic')
  return { status: result.status, reasons: finding ? [...finding.reasons].sort() : null, result }
}

const F14 = loadFixture('f14-verified-result-event', 'AgentEvent') as unknown as { claims: Json[] }
const f14 = (id: string, patch: Json = {}) => claim({ ...clone(F14.claims.find((c) => c.claimId === id)!), ...patch })
const F14_CASE = caseFor('2209990000', 2026)
const f12a = (id: string) => loadFixtureMany('f12a-rejected-claims', 'Claim').find((c) => c.claimId === id)!

describe('C-01 handoff cases against the C-02 verifier (deterministic layer)', () => {
  it('1. a well-formed ev_ id absent from the store → unknown-evidence', () => {
    const v = verdict(f14('clm_f14_assessed', { evidenceIds: ['ev_absent_from_store'] }), F14_CASE)
    expect(v.status).toBe('reject')
    expect(v.reasons).toContain('unknown-evidence')
  })

  it('2. evidence from another investigation → unknown-evidence / fabricated-source', () => {
    const foreign = { ...clone(evidence('ev_f01_record')), investigationId: 'inv_anotherinvestigation' } as Evidence
    const store: TrustedEvidenceStore = { get: (id) => (id === 'ev_f01_record' ? foreign : STORE.get(id)) }
    const v = verdict(f14('clm_f14_assessed'), F14_CASE, store)
    expect(v.status).toBe('reject')
    expect(v.reasons).toEqual(['fabricated-source', 'unknown-evidence'])
    // Nothing from the other investigation is bound into this result.
    expect(v.result.binding.evidence).toEqual([])
  })

  it('3. difference-above-range ≠ evidence aboveRangeBy (f12a clm_f12_overstated) → mismatched-value', () => {
    const v = verdict(f12a('clm_f12_overstated'), F14_CASE)
    expect(v.reasons).toEqual(['mismatched-value'])
  })

  it('4. assessed value for FY2027 against FY2026 evidence (f12a clm_f12_wrong_year) → wrong-fiscal-year', () => {
    expect(verdict(f12a('clm_f12_wrong_year'), F14_CASE).reasons).toEqual(['wrong-fiscal-year'])
  })

  it('5. claim parcel ≠ evidence parcel → wrong-parcel', () => {
    expect(verdict(f14('clm_f14_assessed', { parcelId: '2209990099' }), F14_CASE).reasons).toEqual(['wrong-parcel'])
  })

  describe('6. dates → invalid-date', () => {
    it('a filing deadline that is not nextFilingDeadline(asOf)', () => {
      const base = { claimId: 'clm_c01_deadline', evidenceIds: ['ev_f11_deadline'], type: 'filing-deadline', fiscalYear: 2027, dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing: 'upcoming', confirmOnBill: true }
      expect(verdict(claim({ ...base, date: '2027-02-01' }), F14_CASE).reasons).toEqual([])
      expect(verdict(claim({ ...base, date: '2027-03-01' }), F14_CASE).reasons).toEqual(['invalid-date'])
    })

    it('a timeline counted from February 1 instead of filedOn', () => {
      const t = evidence('ev_f11_timeline')
      const state = caseFor(parcelOf(t), 2027, '2027-01-21')
      const base = { evidenceIds: ['ev_f11_timeline'], type: 'appeal-timeline', parcelId: parcelOf(t), fiscalYear: 2027, timeZone: 'America/New_York', milestone: 'deemed-denial', countedFrom: 'filing-date' }
      expect(verdict(claim({ ...base, claimId: 'clm_c01_dd', date: '2027-04-20' }), state).reasons).toEqual([])
      // Three months from February 1 is 2027-05-01.
      expect(verdict(claim({ ...base, claimId: 'clm_c01_feb1', date: '2027-05-01' }), state).reasons).toEqual(['invalid-date'])
    })
  })

  describe('7. the fee claimed as $65', () => {
    it('cited to the real fee evidence → mismatched-value', () => {
      expect(verdict(f14('clm_f14_fee', { value: { unit: 'USD', amount: 65 } }), F14_CASE).reasons).toEqual(['mismatched-value'])
    })

    it('f12a clm_f12_invented also cites a source that does not exist, so it is rejected as f12b records it', () => {
      // The handoff once listed this claim under mismatched-value (now corrected), but the f12b answer key (the
      // source of truth) rejects it for its invented citation: unknown-evidence + fabricated-source. The value is never reached.
      const c = f12a('clm_f12_invented')
      const key = (loadFixture('f12b-verification-rejection', 'VerificationResult').findings as ClaimFinding[]).find((f) => f.claimId === c.claimId)!
      expect(verdict(c, F14_CASE).reasons).toEqual([...key.reasons].sort())
    })
  })

  it('8. estimated-value-range cited to an insufficient-sales valuation → insufficient-evidence', () => {
    const abst = evidence('ev_f05_abstention')
    const c = claim({ claimId: 'clm_c01_estimate', evidenceIds: ['ev_f05_abstention'], type: 'estimated-value-range', parcelId: parcelOf(abst), fiscalYear: 2026, valuationDate: '2025-01-01', low: { unit: 'USD', amount: 500000 }, high: { unit: 'USD', amount: 600000 }, comparableCount: 2, confidence: 'weak', label: 'estimate' })
    expect(verdict(c, caseFor(parcelOf(abst), 2026)).reasons).toEqual(['insufficient-evidence'])
  })

  it('9. assessment-position above-range where the evidence is within-range → unsupported-conclusion', () => {
    const within = evidence('ev_f03_valuation')
    const c = claim({ claimId: 'clm_c01_position', evidenceIds: [within.evidenceId], type: 'assessment-position', parcelId: parcelOf(within), fiscalYear: 2026, analysis: 'sales', position: 'above-range' })
    expect(verdict(c, caseFor(parcelOf(within), 2026)).reasons).toEqual(['unsupported-conclusion'])
  })

  it('10. exemption-lead claimed from record-checks evidence → unsupported-conclusion', () => {
    const checks = evidence('ev_f08_checks')
    const c = claim({ claimId: 'clm_c01_lead', evidenceIds: ['ev_f08_checks'], type: 'exemption-lead', parcelId: parcelOf(checks), fiscalYear: 2026, leadId: 'residential', status: 'missing', eligibility: 'not-determined' })
    expect(verdict(c, caseFor(parcelOf(checks), 2026)).reasons).toEqual(['unsupported-conclusion'])
  })

  it('13. verifier down → overall unavailable, never pass', () => {
    const down: TrustedEvidenceStore = {
      get: () => {
        throw new Error('store unreachable')
      },
    }
    const v = verdict(f14('clm_f14_assessed'), F14_CASE, down)
    expect(v.status).toBe('unavailable')
    expect(v.result.deterministic.status).toBe('unavailable')
  })

  it('15. "not found" citing an outcome that only established a local miss (f17b) → unsupported-conclusion (f17c)', () => {
    const f17b = loadFixture('f17b-unsupported-not-found-claim', 'Claim')
    const expected = loadFixture('f17c-not-found-rejection', 'VerificationResult').findings as ClaimFinding[]
    const v = verdict(f17b, caseFor('0109990020', 2026))
    expect(v.reasons).toEqual(['unsupported-conclusion'])
    expect(v.reasons).toEqual([...expected[0].reasons].sort())
  })

  describe('16. "too few sales"', () => {
    const f18 = loadFixture('f18-insufficient-sales-verified-result', 'AgentEvent') as unknown as { claims: Json[] }
    const abstain = () => clone(f18.claims.find((c) => c.claimId === 'clm_f18_abstain')!)
    const state = caseFor('2209990030', 2026)

    it('as published (2 found, 3 needed) passes', () => {
      expect(verdict(claim(abstain()), state).reasons).toEqual([])
    })

    it('with counts that differ from the abstention record → mismatched-value', () => {
      expect(verdict(claim({ ...abstain(), found: 1 }), state).reasons).toEqual(['mismatched-value'])
      // A wrong `needed` cannot even be written: the Claim schema pins it to SALES_MINIMUM_COMPARABLES.
      expect(safeParseContract('Claim', { ...abstain(), needed: 5 }).ok).toBe(false)
    })

    it('citing a valued valuation → insufficient-evidence', () => {
      const c = claim({ ...abstain(), claimId: 'clm_c01_valued', evidenceIds: ['ev_f02_valuation'] })
      expect(verdict(c, F14_CASE).reasons).toEqual(['insufficient-evidence'])
    })
  })
})

describe('C-01 handoff cases against the C-03 critic (semantic layer, mocked provider)', () => {
  /** A provider that passes everything: what is rejected here, the critic's rule guard rejects on its own. */
  const lenient: CriticProvider = { version: 'mock-pass', review: async (rs) => ({ verdicts: rs.map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }) }
  const critic = createSemanticCritic({ provider: lenient })
  const semantic = async (c: Claim, state: CaseState) => {
    const det = verify({ claims: [c], store: STORE, caseState: state })
    const sem = await critic({ claims: [c], deterministicResult: det, store: STORE, caseState: state })
    return { det, sem, reasons: [...(sem.findings.find((f) => f.claimId === c.claimId)?.reasons ?? [])].sort() }
  }

  it('11. prose with an outcome prediction or legal advice (f12a clm_f12_advice) → semantic inappropriate-legal-advice', async () => {
    const v = await semantic(f12a('clm_f12_advice'), F14_CASE)
    expect(v.det.deterministic.status).toBe('pass')
    expect(v.sem.status).toBe('reject')
    expect(v.reasons).toContain('inappropriate-legal-advice')
  })

  it('12. prose with a figure contradicting the typed value → semantic unsupported-conclusion', async () => {
    const c = f14('clm_f14_assessed', { explanation: { untrusted: true, text: 'The FY2026 assessed value is $1,250,000.' } })
    const v = await semantic(c, F14_CASE)
    expect(v.sem.status).toBe('reject')
    expect(v.reasons).toEqual(['unsupported-conclusion'])
    // The same claim with prose that repeats its typed value passes.
    const ok = f14('clm_f14_assessed', { explanation: { untrusted: true, text: 'The FY2026 assessed value is $1,150,000.' } })
    expect((await semantic(ok, F14_CASE)).sem.status).toBe('pass')
  })

  it('without the critic, prose to review keeps the C-02 result from passing (f12a clm_f12_advice)', () => {
    const advice = f12a('clm_f12_advice')
    expect(advice.explanation).toBeTruthy()
    const v = verdict(advice, F14_CASE)
    expect(v.result.semantic.status).toBe('unavailable')
    expect(v.status).not.toBe('pass')
  })
})

describe('C-01 handoff cases owned by the publication gate (A-08)', () => {
  async function issued() {
    const ledger = new EvidenceLedger(sequentialIds('handoffpub'))
    const stage = ledger.stage(PUB_CASE.investigationId, 'call_handoffpub0001' as never)
    const record = clone(PUB_F14.evidence.find(e => e.type === 'property-record')!)
    record.evidenceId = stage.newId(); ledger.commit(stage, [record])
    const claims = [publicationClaim('clm_f14_assessed', { evidenceIds: [record.evidenceId] })]
    const coordinator = createPublicationCoordinator({ investigationId: PUB_CASE.investigationId, store: ledger.view(PUB_CASE.investigationId),
      verifier: { newVerificationId: () => 'ver_handoffpub0001', now: () => '2026-12-02T20:00:00Z' },
      critic: { provider: { version: 'handoff-1', review: async rs => ({ verdicts: rs.map(r => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }) } },
    })
    const verification = await coordinator.verify({ claims, caseState: PUB_CASE })
    expect(verification.status).toBe('pass')
    return { coordinator, candidate: { verificationId: verification.verificationId, claims, evidence: [record] } }
  }
  it('14. evidence from synthetic-fixture reaching the publication gate in production → refused (synthetic-data-in-production)', async () => {
    const { coordinator, candidate } = await issued()
    expect(coordinator.commit(candidate)).toEqual({ ok: false, refusal: 'synthetic-data-in-production' })
    expect(coordinator.history().verificationIds).toEqual([])
  })
  it('17. a result whose binding digests do not match its claims and store evidence → refused (binding-mismatch)', async () => {
    const { coordinator, candidate } = await issued()
    const changed = clone(candidate)
    const claim = changed.claims[0]
    if (claim.type !== 'assessed-value') throw new Error('Expected assessed value')
    claim.value.amount += 1
    expect(coordinator.commit(changed)).toEqual({ ok: false, refusal: 'binding-mismatch' })
    expect(coordinator.history().verificationIds).toEqual([])
  })

  it('14 (contract side): every fixture evidence item on synthetic data says so, so the gate can see it', () => {
    const synthetic = ALL_EVIDENCE.filter((e) => 'dataset' in e.provenance && e.provenance.dataset?.source === 'synthetic-fixture')
    expect(synthetic.length).toBeGreaterThan(0)
    for (const e of synthetic) expect(e.limitations, e.evidenceId).toContain('synthetic-data')
  })

  it('17 (contract side): the binding C-02 issues detects a claim or evidence item changed after verification', () => {
    const c = f14('clm_f14_assessed')
    const { result } = verdict(c, F14_CASE)
    const bound = (r: VerificationResult) => new Map(r.binding.claims.map((b) => [b.claimId as string, b.digest]))
    expect(bound(result).get(c.claimId)).toBe(contentDigest(c))
    const edited = { ...c, value: { unit: 'USD', amount: c.type === 'assessed-value' ? c.value.amount + 1 : 1 } }
    expect(contentDigest(edited)).not.toBe(bound(result).get(c.claimId))

    const record = evidence('ev_f01_record')
    const boundEv = result.binding.evidence.find((b) => b.evidenceId === record.evidenceId)!
    expect(boundEv.digest).toBe(contentDigest(record))
    const tampered = { ...clone(record), data: { ...clone(record.data), assessedTotal: 1 } }
    expect(contentDigest(tampered)).not.toBe(boundEv.digest)
  })
})
