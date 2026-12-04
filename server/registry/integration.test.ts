/**
 * End to end through the registry: lookup → the homeowner confirms → every
 * tool → claims checked by C-02 against the registry's own store → prose
 * checked by C-03 with a mock provider → documents.
 *
 * Two cases:
 *   1. GC-01 (historical, FY2026, local extract): the full analysis. Documents
 *      are refused, because FY2026's deadline has passed.
 *   2. FY2027 on 2027-01-05 (current year), a parcel the local extract does not
 *      hold for that year, found in a citywide table (no network: a fake
 *      source). No sales estimate; equity only; documents are built.
 */
import { describe, expect, it } from 'vitest'
import { CONTRACT_VERSION, safeParseContract, type CaseState, type Claim, type Evidence, type VerificationResult } from '../../shared/contracts'
import { createDeterministicVerifier } from '../verification/deterministic'
import { createSemanticCritic, type CriticProvider, type SemanticCriticResult } from '../verification/semantic'
import { createDonnaRegistry, EvidenceLedger, onceDataset, sequentialIds, type CitywideSource, type RegistryOutcome } from '.'
import { RESOURCE_2026, RESOURCE_2027, cityProperty, fakeCitywide, type Json } from './testkit'

const dataset = onceDataset()
let calls = 0
let claims = 0
const callId = () => `call_e2e${String(++calls).padStart(6, '0')}`
const claimId = () => `clm_e2e${String(++claims).padStart(6, '0')}`

const verify = createDeterministicVerifier({ newVerificationId: () => `ver_e2e${String(++claims).padStart(6, '0')}`, now: () => '2026-12-02T15:00:00-05:00' })

const passing: CriticProvider = {
  version: 'mock-pass',
  review: async (requests) => ({ verdicts: requests.map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }),
}
/** A provider that rejects any explanation promising an outcome. */
const strict: CriticProvider = {
  version: 'mock-strict',
  review: async (requests) => ({
    verdicts: requests.map((r) => (/will win|guarantee/i.test(r.untrustedExplanation) ? { claimId: r.claimId, verdict: 'reject', reasons: ['inappropriate-legal-advice'] } : { claimId: r.claimId, verdict: 'pass', reasons: [] })),
  }),
}

/** What A-08 will do with the two layers. Used to prove the combination fits 0.2. */
function assemble(det: VerificationResult, sem: SemanticCriticResult): VerificationResult {
  const status = det.deterministic.status !== 'pass' ? det.deterministic.status : sem.status === 'reject' ? 'reject' : sem.status === 'unavailable' ? 'unavailable' : 'pass'
  const parsed = safeParseContract('VerificationResult', { ...det, status, semantic: { status: sem.status, criticVersion: sem.criticVersion }, findings: [...det.findings, ...sem.findings] })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  return parsed.value
}

/** One investigation, driven as the orchestrator (A-07) will drive it. */
function investigation(ids: { session: string; investigation: string }, citywide: CitywideSource | null, start: Json) {
  const ledger = new EvidenceLedger(sequentialIds(ids.investigation.slice(4, 10)))
  const registry = createDonnaRegistry({ ledger, citywide, dataset })
  let state = {
    contractVersion: CONTRACT_VERSION,
    sessionId: ids.session,
    investigationId: ids.investigation,
    fiscalYearConfirmed: true,
    parcel: { status: 'none' },
    dataset: null,
    homeownerStatements: [],
    unresolvedQuestions: [],
    status: 'collecting',
    ...start,
  } as Json
  const caseState = (): CaseState => {
    const parsed = safeParseContract('CaseState', state)
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
    return parsed.value
  }
  return {
    registry,
    store: () => registry.store(ids.investigation as never),
    caseState,
    async run(tool: string, args: Json): Promise<Extract<RegistryOutcome, { kind: 'result' }>> {
      const o = await registry.execute({ contractVersion: CONTRACT_VERSION, toolCallId: callId(), sessionId: ids.session, investigationId: ids.investigation, tool, args }, caseState())
      if (o.kind !== 'result') throw new Error(`${tool} refused: ${o.code}`)
      return o
    },
    /** The homeowner confirms the parcel; the orchestrator records the dataset the lookup used. */
    confirm(parcelId: string, record: Evidence) {
      if (record.type !== 'property-record') throw new Error('confirm a record')
      state = { ...state, status: 'investigating', parcel: { status: 'confirmed', parcelId, confirmedOn: state.asOf }, dataset: record.provenance.dataset }
    },
  }
}

const success = (o: Extract<RegistryOutcome, { kind: 'result' }>) => {
  const r = o.result.result
  if (r.status !== 'success') throw new Error(`expected success, got ${JSON.stringify(r)}`)
  return r
}
const first = (o: Extract<RegistryOutcome, { kind: 'result' }>) => {
  const r = success(o)
  if (!('evidence' in r)) throw new Error('no evidence')
  return r.evidence[0]
}
const claim = (fields: Json): Claim => {
  const parsed = safeParseContract('Claim', { claimId: claimId(), ...fields })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues))
  return parsed.value
}

describe('end to end, GC-01: historical FY2026, the local extract', async () => {
  const PID = '2201042000'
  const inv = investigation({ session: 'ses_e2e0000001', investigation: 'inv_e2e0000001' }, null, { requestedFiscalYear: 2026, asOf: '2026-12-02', analysisMode: 'historical' })

  // 1. Find the parcel by address, as a homeowner would. One match: looked up by id, awaiting confirmation.
  const ds = await dataset()
  const looked = await inv.run('lookupParcel', { fiscalYear: 2026, query: { by: 'address', text: ds.byPid.get(PID)!.addr.split(',')[0] } })
  const lookup = success(looked)
  const record = looked.issued.find((e) => e.type === 'property-record')!

  // 2. The homeowner confirms it.
  inv.confirm(PID, record)
  const parcel = { parcelId: PID, fiscalYear: 2026 }

  // 3. Every analysis tool.
  const valuation = first(await inv.run('valueBySales', parcel))
  const equityOutcome = await inv.run('assess', parcel)
  const checks = first(await inv.run('checkRecord', parcel))
  const ranking = success(await inv.run('rankGrounds', parcel))
  const leads = first(await inv.run('exemptionLeads', parcel))
  const fee = first(await inv.run('atbEntryFee', parcel))
  const deadline = first(await inv.run('nextFilingDeadline', {}))
  const timeline = await inv.run('appealTimeline', parcel)

  it('the lookup found the parcel and waited for confirmation', () => {
    expect('match' in lookup && lookup.match === 'single' && lookup.requiresConfirmation).toBe(true)
    expect(record.scope).toEqual({ kind: 'parcel', parcelId: PID, fiscalYear: 2026 })
  })

  it('the analyses are what the golden case expects', () => {
    expect(valuation.type === 'sales-valuation' && valuation.data).toMatchObject({ status: 'valued', range: { low: 901112, high: 972790 }, position: 'above-range', aboveRangeBy: 187310 })
    expect(checks.type === 'record-checks' && checks.data.checks.map((c) => c.checkId)).toEqual(['condition', 'remodel'])
    expect('grounds' in ranking && ranking.inputs).toEqual(expect.arrayContaining([valuation.evidenceId, checks.evidenceId]))
    expect(deadline.type === 'filing-deadline' && [deadline.scope, deadline.data.deadline]).toEqual([{ kind: 'fiscal-year', fiscalYear: 2027 }, '2027-02-01'])
    expect(timeline.result.result.status).toBe('insufficient-evidence')
    expect(['success', 'insufficient-evidence']).toContain(equityOutcome.result.result.status)
  })

  const v = valuation.type === 'sales-valuation' && valuation.data.status === 'valued' ? valuation.data : null
  const good = (): Claim[] => [
    claim({ evidenceIds: [record.evidenceId], type: 'assessed-value', ...parcel, valuationDate: '2025-01-01', value: { unit: 'USD', amount: 1160100 }, explanation: { untrusted: true, text: 'The city assessed the property at $1,160,100 for FY2026, as of January 1, 2025.' } }),
    claim({ evidenceIds: [valuation.evidenceId], type: 'estimated-value-range', ...parcel, valuationDate: '2025-01-01', low: { unit: 'USD', amount: v!.range.low }, high: { unit: 'USD', amount: v!.range.high }, comparableCount: v!.comparableCount, confidence: v!.confidence, label: 'estimate' }),
    claim({ evidenceIds: [valuation.evidenceId], type: 'assessment-position', ...parcel, analysis: 'sales', position: 'above-range' }),
    claim({ evidenceIds: [valuation.evidenceId], type: 'difference-above-range', ...parcel, value: { unit: 'USD', amount: v!.aboveRangeBy } }),
    ...(checks.type === 'record-checks' ? checks.data.checks : []).map((c) => claim({ evidenceIds: [checks.evidenceId], type: 'record-discrepancy', ...parcel, checkId: c.checkId, characterization: 'question-for-assessor' })),
    claim({ evidenceIds: [fee.evidenceId], type: 'appeal-fee', ...parcel, value: { unit: 'USD', amount: fee.type === 'appeal-fee' ? fee.data.amount : -1 }, basis: 'atb-entry-fee-schedule' }),
    claim({ evidenceIds: [deadline.evidenceId], type: 'filing-deadline', fiscalYear: 2027, date: '2027-02-01', dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing: 'upcoming', confirmOnBill: true }),
    claim({ evidenceIds: [timeline.issued[0].evidenceId], type: 'insufficient-evidence', subject: 'appeal-timeline', found: null, needed: null }),
    claim({ evidenceIds: [leads.evidenceId], type: 'exemption-lead', ...parcel, leadId: 'residential', status: leads.type === 'exemption-leads' ? leads.data.leads[0].status : 'applied', eligibility: 'not-determined' }),
  ]

  it('C-02 passes every claim built on the registry’s evidence, reading the registry’s store', () => {
    const det = verify({ claims: good(), store: inv.store(), caseState: inv.caseState() })
    expect(det.deterministic.status).toBe('pass')
    expect(det.findings.every((f) => f.verdict === 'pass')).toBe(true)
    // One claim carries prose, so the result waits for C-03.
    expect(det.status).toBe('unavailable')
  })

  it('C-02 rejects a wrong figure, a made-up id, and FY2026 presented as still open', () => {
    const state = inv.caseState()
    const wrong = claim({ evidenceIds: [record.evidenceId], type: 'assessed-value', ...parcel, valuationDate: '2025-01-01', value: { unit: 'USD', amount: 1100000 } })
    const forged = claim({ evidenceIds: ['ev_forged000001'], type: 'assessed-value', ...parcel, valuationDate: '2025-01-01', value: { unit: 'USD', amount: 1160100 } })
    const stillOpen = claim({ evidenceIds: [deadline.evidenceId], type: 'filing-deadline', fiscalYear: 2026, date: '2027-02-01', dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing: 'upcoming', confirmOnBill: true })
    const det = verify({ claims: [wrong, forged, stillOpen], store: inv.store(), caseState: state })
    const reasons = Object.fromEntries(det.findings.map((f) => [f.claimId, f.reasons]))
    expect(reasons[wrong.claimId]).toContain('mismatched-value')
    expect(reasons[forged.claimId]).toContain('unknown-evidence')
    expect(reasons[stillOpen.claimId]).toContain('wrong-fiscal-year')
  })

  it('C-03 reads the same store: a passing provider completes the verification, an outcome promise is rejected', async () => {
    const claimsToCheck = good()
    const det = verify({ claims: claimsToCheck, store: inv.store(), caseState: inv.caseState() })
    const sem = await createSemanticCritic({ provider: passing, timeoutMs: 500 })({ claims: claimsToCheck, deterministicResult: det, store: inv.store(), caseState: inv.caseState() })
    expect(sem.status).toBe('pass')
    expect(assemble(det, sem).status).toBe('pass')

    const promising = [claim({ evidenceIds: [valuation.evidenceId], type: 'assessment-position', ...parcel, analysis: 'sales', position: 'above-range', explanation: { untrusted: true, text: 'You will win this appeal.' } })]
    const det2 = verify({ claims: promising, store: inv.store(), caseState: inv.caseState() })
    const sem2 = await createSemanticCritic({ provider: strict, timeoutMs: 500 })({ claims: promising, deterministicResult: det2, store: inv.store(), caseState: inv.caseState() })
    expect(sem2.status).toBe('reject')
    expect(assemble(det2, sem2).status).toBe('reject')
  })

  it('another investigation’s store cannot vouch for this one’s evidence', () => {
    const other = investigation({ session: 'ses_e2e0000002', investigation: 'inv_e2e0000002' }, null, { requestedFiscalYear: 2026, asOf: '2026-12-02', analysisMode: 'historical' })
    const det = verify({ claims: good().slice(0, 1), store: other.store(), caseState: inv.caseState() })
    expect(det.findings[0].reasons).toContain('unknown-evidence')
  })

  it('documents are refused: FY2026’s deadline has passed, and a packet would suggest filing for it', async () => {
    for (const tool of ['buildCaseSummary', 'buildEvidencePacket']) {
      const o = await inv.run(tool, { ...parcel, evidenceIds: [record.evidenceId, valuation.evidenceId] })
      expect(o.result.result).toEqual({ status: 'invalid-input', code: 'tool-not-permitted', field: null })
      expect(o.issued).toEqual([])
    }
  })
})

describe('end to end, current year FY2027: a citywide record, then documents', async () => {
  const PID = '0303456000'
  const subject = cityProperty(PID, 2027, { tv: 702000, gt: 8700 })
  const neighbours = Array.from({ length: 14 }, (_, i) => cityProperty(`03034570${String(i).padStart(2, '0')}`, 2027, { tv: 560000 + i * 6000, la: 1520 + i * 10 }))
  const source = fakeCitywide({
    resources: [RESOURCE_2026, RESOURCE_2027],
    byParcelId: (r, pid) => (r.fiscalYear === 2027 && pid === PID ? { status: 'found', property: subject } : { status: 'absent' }),
    cohort: () => ({ pool: neighbours, scope: 'same-land-use', complete: true }),
  })
  const inv = investigation({ session: 'ses_e2e0000003', investigation: 'inv_e2e0000003' }, source, { requestedFiscalYear: 2027, asOf: '2027-01-05', analysisMode: 'current-year' })
  // A different parcel looked up before confirmation: its record sits in the same store.
  const stray = (await inv.run('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: '0303456999' } })).issued[0]
  const looked = await inv.run('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: PID } })
  const record = looked.issued.find((e) => e.type === 'property-record')!
  inv.confirm(PID, record)
  const parcel = { parcelId: PID, fiscalYear: 2027 }
  const sales = await inv.run('valueBySales', parcel)
  const equity = first(await inv.run('assess', parcel))

  it('the record is FY2027’s, from the city, without sales; no estimate is produced', () => {
    expect(record.provenance.kind === 'public-record' && record.provenance.dataset).toMatchObject({ source: 'analyze-boston-ckan', fiscalYear: 2027, valuationDate: '2026-01-01' })
    expect(sales.result.result).toEqual({ status: 'unavailable', reason: 'no-sales-coverage', retryable: false, evidenceIds: [] })
    expect(equity.type === 'equity-comparison' && equity.data.status).toBe('scored')
  })

  for (const [tool, kind] of [['buildCaseSummary', 'case-summary'], ['buildEvidencePacket', 'evidence-packet']] as const) {
    it(`${tool}: written by Donna’s code from trusted data, unsigned, no opinion of value, for human review`, async () => {
      const o = await inv.run(tool, { ...parcel, evidenceIds: [record.evidenceId, equity.evidenceId] })
      const r = success(o)
      if (!('document' in r)) throw new Error('expected a document')
      expect(r.document).toMatchObject({ kind, format: 'text/plain', evidenceIds: [record.evidenceId, equity.evidenceId], signatureLeftBlank: true, opinionOfValueLeftBlank: true, requiresHumanReview: true })
      expect(r.document.text).toContain('Sample St')
      expect(r.document.text).not.toMatch(/\bnull\b|\bundefined\b|NaN/)
      if (kind === 'evidence-packet') expect(r.document.text).toContain('FY2027')
      expect(o.issued).toEqual([])
      // Every id the document cites resolves in this investigation's store.
      for (const id of r.document.evidenceIds) expect(inv.store().get(id)).toBeDefined()
    })
  }

  it('a document cannot draw on another parcel’s evidence, an unknown id, or a selection with no record', async () => {
    const strayRun = await inv.run('buildCaseSummary', { ...parcel, evidenceIds: [record.evidenceId, stray.evidenceId] })
    expect(strayRun.result.result).toEqual({ status: 'invalid-input', code: 'parcel-mismatch', field: 'args.evidenceIds.1' })
    const unknown = await inv.run('buildCaseSummary', { ...parcel, evidenceIds: ['ev_notissued0001'] })
    expect(unknown.result.result).toEqual({ status: 'invalid-input', code: 'invalid-schema', field: 'args.evidenceIds.0' })
    const noRecord = await inv.run('buildEvidencePacket', { ...parcel, evidenceIds: [equity.evidenceId] })
    expect(noRecord.result.result).toEqual({ status: 'insufficient-evidence', reason: 'no-evidence-selected', found: null, needed: null, evidenceIds: [] })
  })
})
