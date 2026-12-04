import { describe, expect, it } from 'vitest'
import {
  AgentEvent, Claim, VerificationResult, contentDigest, safeParseContract,
  type PublicationGate,
} from '../../shared/contracts'
import { createDonnaRegistry, EvidenceLedger, sequentialIds } from '../registry'
import { call, caseState } from '../registry/testkit'
import { createDeterministicVerifier } from '../verification/deterministic'
import { type CriticProvider } from '../verification/semantic'
import { F14, F14_CASE, clone, f14 } from '../verification/testkit'
import { createPublicationCoordinator, publicationGate, type PublicationCandidate } from '.'

const passing: CriticProvider = {
  version: 'test-pass',
  review: async (requests) => ({ verdicts: requests.map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }),
}
let counter = 0
const verifier = () => ({ newVerificationId: () => `ver_publication${++counter}`, now: () => '2026-12-02T20:00:00Z' })

async function setup(explanation?: string, provider = passing) {
  const state = caseState()
  const registry = createDonnaRegistry({ citywide: null, ids: sequentialIds(`pub${++counter}`) })
  const outcome = await registry.execute(call('nextFilingDeadline', {}), state)
  if (outcome.kind !== 'result' || !outcome.issued.length) throw new Error('registry did not issue evidence')
  const evidence = [...outcome.issued]
  const store = registry.store(state.investigationId)
  const claims = [Claim.parse({
    claimId: 'clm_publication0001', evidenceIds: [evidence[0].evidenceId], type: 'filing-deadline',
    fiscalYear: 2027, date: '2027-02-01', timing: 'upcoming',
    dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill',
    timeZone: 'America/New_York', confirmOnBill: true,
    ...(explanation ? { explanation: { untrusted: true, text: explanation } } : {}),
  })]
  const coordinator = createPublicationCoordinator({ investigationId: state.investigationId, store, verifier: verifier(), critic: { provider } })
  const verification = await coordinator.verify({ claims, caseState: state })
  const candidate = { verificationId: verification.verificationId, claims, evidence }
  const trusted: Parameters<PublicationGate>[1] = {
    issued: new Map([[verification.verificationId, verification]]), store,
    published: { verificationIds: new Set(), claimDigests: new Map() }, production: true,
  }
  return { state, store, coordinator, verification, candidate, trusted }
}
const refusal = (reason: string) => ({ ok: false, refusal: reason })

function fixtureCoordinator(mode: 'production' | 'synthetic-test') {
  const state = F14_CASE
  const ledger = new EvidenceLedger(sequentialIds(`synthetic${++counter}`))
  const stage = ledger.stage(state.investigationId, 'call_publication0001' as never)
  const item = clone(F14.evidence.find((e) => e.type === 'property-record')!)
  item.evidenceId = stage.newId()
  ledger.commit(stage, [item])
  const claims = [f14('clm_f14_assessed', { evidenceIds: [item.evidenceId] })]
  const coordinator = createPublicationCoordinator({ investigationId: state.investigationId, store: ledger.view(state.investigationId), verifier: verifier(), critic: { provider: passing }, mode })
  return { coordinator, claims, state, evidence: [item] }
}

describe('trusted publication authorization', () => {
  it('publishes a genuinely supported claim through the actual registry, C-02 and C-03', async () => {
    const s = await setup('The filing deadline is February 1, 2027.')
    expect(s.verification.status).toBe('pass')
    expect(s.coordinator.check(s.candidate)).toEqual({ ok: true })
    expect(s.coordinator.history().verificationIds).toEqual([])
    const result = s.coordinator.commit(s.candidate)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(AgentEvent.safeParse({
      contractVersion: '0.2', eventId: 'evt_publication0001', sessionId: s.state.sessionId,
      investigationId: s.state.investigationId, sequence: 1, emittedAt: '2026-12-02T20:00:01Z',
      type: 'verified-result', ...result.publication,
    }).success).toBe(true)
    expect(Object.isFrozen(result.publication.claims[0])).toBe(true)
    expect(Object.isFrozen(result.publication.verification.binding)).toBe(true)
  })

  it('refuses an unknown verification ID', async () => {
    const s = await setup()
    expect(s.coordinator.commit({ ...s.candidate, verificationId: 'ver_unknown0001' as never })).toEqual(refusal('unknown-verification'))
  })

  it('a fabricated schema-valid event with recomputed digests cannot authorize publication', async () => {
    const s = await setup()
    const claims = [Claim.parse({ ...s.candidate.claims[0], date: '2027-02-02' })]
    const fabricated = VerificationResult.parse({
      ...s.verification, verificationId: 'ver_fabricated0001',
      binding: { ...s.verification.binding, claims: claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) })) },
    })
    const event = {
      contractVersion: '0.2', eventId: 'evt_fabricated0001', sessionId: s.state.sessionId,
      investigationId: s.state.investigationId, sequence: 1, emittedAt: '2026-12-02T20:00:01Z',
      type: 'verified-result', claims, evidence: s.candidate.evidence, verification: fabricated,
    }
    expect(safeParseContract('AgentEvent', event).ok).toBe(true)
    expect(s.coordinator.commit({ verificationId: fabricated.verificationId, claims, evidence: event.evidence })).toEqual(refusal('unknown-verification'))
    // Reusing an authentic ID does not make the fabricated binding authoritative either.
    expect(s.coordinator.commit({ ...s.candidate, claims })).toEqual(refusal('binding-mismatch'))
    expect('register' in s.coordinator).toBe(false)
  })

  it('rejects an authentic deterministic rejection', async () => {
    const s = await setup()
    const claims = [Claim.parse({ ...s.candidate.claims[0], date: '2027-02-02' })]
    const v = await s.coordinator.verify({ claims, caseState: s.state })
    expect(v.status).toBe('reject')
    expect(s.coordinator.commit({ ...s.candidate, claims, verificationId: v.verificationId })).toEqual(refusal('binding-mismatch'))
  })

  it('rejects authentic semantic unavailability', async () => {
    const s = await setup('The filing deadline is February 1, 2027.', { version: 'test-down', review: async () => { throw new Error('offline') } })
    expect(s.verification.status).toBe('unavailable')
    expect(s.coordinator.commit(s.candidate)).toEqual(refusal('binding-mismatch'))
  })

  it('rejects authentic deterministic unavailability', async () => {
    const s = await setup()
    const store = { get: () => { throw new Error('down') } }
    const c = createPublicationCoordinator({ investigationId: s.state.investigationId, store, verifier: verifier(), critic: { provider: passing } })
    const v = await c.verify({ claims: s.candidate.claims, caseState: s.state })
    expect(v.status).toBe('unavailable')
    expect(c.commit({ ...s.candidate, verificationId: v.verificationId })).toEqual(refusal('binding-mismatch'))
  })

  it('requires semantic approval even for a schema-valid deterministic-only pass', async () => {
    const s = await setup('The filing deadline is February 1, 2027.')
    const incomplete = VerificationResult.parse({ ...s.verification, status: 'pass', semantic: { status: 'not-run', criticVersion: null }, findings: s.verification.findings.filter((f) => f.layer === 'deterministic') })
    expect(publicationGate(s.candidate, { ...s.trusted, issued: new Map([[incomplete.verificationId, incomplete]]) })).toEqual(refusal('binding-mismatch'))
  })

  it('refuses incomplete deterministic findings and a stale semantic explanation digest', async () => {
    const s = await setup('The filing deadline is February 1, 2027.')
    const incomplete = { ...s.verification, findings: s.verification.findings.filter((f) => f.layer !== 'deterministic') }
    expect(publicationGate(s.candidate, { ...s.trusted, issued: new Map([[s.verification.verificationId, incomplete]]) })).toEqual(refusal('schema-invalid'))
    const stale = clone(s.verification)
    stale.findings.find((f) => f.layer === 'semantic')!.explanationDigest = contentDigest({ untrusted: true, text: 'Different text' })
    expect(VerificationResult.safeParse(stale).success).toBe(true)
    expect(publicationGate(s.candidate, { ...s.trusted, issued: new Map([[stale.verificationId, stale]]) })).toEqual(refusal('binding-mismatch'))
  })

  it('rejects explanation modification after exact semantic approval', async () => {
    const s = await setup('The filing deadline is February 1, 2027.')
    const candidate = clone(s.candidate)
    candidate.claims[0].explanation!.text = 'You will win.'
    expect(s.coordinator.commit(candidate)).toEqual(refusal('binding-mismatch'))
  })

  it('handoff 17: refuses a content binding mismatch, including recomputed candidate digests', async () => {
    const s = await setup()
    const candidate = clone(s.candidate)
    candidate.claims[0] = Claim.parse({ ...candidate.claims[0], timing: 'passed' })
    const fake = clone(s.verification)
    fake.binding.claims[0].digest = contentDigest(candidate.claims[0])
    expect(VerificationResult.safeParse(fake).success).toBe(true)
    expect(s.coordinator.commit(candidate)).toEqual(refusal('binding-mismatch'))
  })

  it('rejects modified candidate evidence and authoritative evidence changed since verification', async () => {
    const s = await setup()
    const candidate = clone(s.candidate)
    candidate.evidence[0].limitations.push('range-not-point-value')
    expect(s.coordinator.commit(candidate)).toEqual(refusal('binding-mismatch'))
    expect(publicationGate(candidate, { ...s.trusted, store: { get: () => candidate.evidence[0] } })).toEqual(refusal('binding-mismatch'))
  })

  it('rejects evidence absent from the actual trusted store', async () => {
    const s = await setup()
    expect(publicationGate(s.candidate, { ...s.trusted, store: { get: () => undefined } })).toEqual(refusal('evidence-not-in-store'))
  })

  it('rejects the wrong investigation and a store returning the wrong evidence identity', async () => {
    const s = await setup()
    const wrong = VerificationResult.parse({ ...s.verification, investigationId: 'inv_other0001' })
    expect(publicationGate(s.candidate, { ...s.trusted, issued: new Map([[wrong.verificationId, wrong]]) })).toEqual(refusal('binding-mismatch'))
    await expect(s.coordinator.verify({ claims: s.candidate.claims, caseState: { ...s.state, investigationId: 'inv_other0001' as never } })).rejects.toThrow()
    expect(publicationGate(s.candidate, { ...s.trusted, store: { get: () => ({ ...s.candidate.evidence[0], evidenceId: 'ev_wrong0001' as never }) } })).toEqual(refusal('binding-mismatch'))
  })

  it.each(['claims', 'evidence'] as const)('rejects duplicate or conflicting %s identities', async (field) => {
    const s = await setup()
    const candidate = clone(s.candidate)
    if (field === 'claims') candidate.claims.push(clone(candidate.claims[0]))
    else candidate.evidence.push(clone(candidate.evidence[0]))
    expect(s.coordinator.commit(candidate)).toEqual(refusal('binding-mismatch'))
    if (field === 'claims') candidate.claims[1] = Claim.parse({ ...candidate.claims[1], timing: 'passed' })
    else candidate.evidence[1].limitations.push('range-not-point-value')
    expect(s.coordinator.commit(candidate)).toEqual(refusal('binding-mismatch'))
  })

  it('requires the entire verified batch, all evidence, and unique citation identities', async () => {
    const s = await setup()
    const claims = [...s.candidate.claims, Claim.parse({ ...s.candidate.claims[0], claimId: 'clm_second0001' })]
    const v = await s.coordinator.verify({ claims, caseState: s.state })
    expect(s.coordinator.commit({ ...s.candidate, verificationId: v.verificationId })).toEqual(refusal('binding-mismatch'))
    expect(s.coordinator.commit({ ...s.candidate, evidence: [] })).toEqual(refusal('binding-mismatch'))
    const duplicate = Claim.parse({ ...s.candidate.claims[0], evidenceIds: [s.candidate.evidence[0].evidenceId, s.candidate.evidence[0].evidenceId] })
    const duplicated = await s.coordinator.verify({ claims: [duplicate], caseState: s.state })
    expect(s.coordinator.commit({ ...s.candidate, claims: [duplicate], verificationId: duplicated.verificationId })).toEqual(refusal('binding-mismatch'))
  })

  it('rejects verification replay and repeated/concurrent commit attempts', async () => {
    const s = await setup()
    const attempts = await Promise.all(Array.from({ length: 8 }, () => Promise.resolve().then(() => s.coordinator.commit(s.candidate))))
    expect(attempts.filter((r) => r.ok)).toHaveLength(1)
    expect(attempts.filter((r) => !r.ok)).toEqual(Array(7).fill(refusal('verification-already-published')))
    expect(s.coordinator.commit(s.candidate)).toEqual(refusal('verification-already-published'))
    expect(s.coordinator.history().verificationIds).toEqual([s.verification.verificationId])
  })

  it('rejects claim-ID reuse with different, independently verified content; permits identical content', async () => {
    const s = await setup()
    expect(s.coordinator.commit(s.candidate).ok).toBe(true)
    const same = await s.coordinator.verify({ claims: s.candidate.claims, caseState: s.state })
    expect(s.coordinator.commit({ ...s.candidate, verificationId: same.verificationId }).ok).toBe(true)
    const claims = [Claim.parse({ ...s.candidate.claims[0], explanation: { untrusted: true, text: 'The filing deadline is February 1, 2027.' } })]
    const v = await s.coordinator.verify({ claims, caseState: s.state })
    expect(v.status).toBe('pass')
    expect(s.coordinator.commit({ ...s.candidate, claims, verificationId: v.verificationId })).toEqual(refusal('claim-id-reused'))
  })

  it('failed authorization leaves history unchanged; snapshots and returned results cannot mutate authority', async () => {
    const s = await setup()
    const before = s.coordinator.history()
    expect(s.coordinator.commit({ ...s.candidate, evidence: [] }).ok).toBe(false)
    expect(s.coordinator.history()).toEqual(before)
    expect(Object.isFrozen(before.verificationIds)).toBe(true)
    expect(() => before.verificationIds.push('ver_injected0001')).toThrow()
    expect(() => { s.verification.status = 'reject' }).toThrow()
    expect(s.coordinator.commit(s.candidate).ok).toBe(true)
    expect(before.verificationIds).toEqual([])
  })

  it('a failure late in a multi-claim batch cannot partially extend existing history', async () => {
    const s = await setup()
    expect(s.coordinator.commit(s.candidate).ok).toBe(true)
    const before = s.coordinator.history()
    const claims = [
      Claim.parse({ ...s.candidate.claims[0], claimId: 'clm_newclaim0001' }),
      Claim.parse({ ...s.candidate.claims[0], explanation: { untrusted: true, text: 'The filing deadline is February 1, 2027.' } }),
    ]
    const v = await s.coordinator.verify({ claims, caseState: s.state })
    expect(v.status).toBe('pass')
    expect(s.coordinator.commit({ ...s.candidate, claims, verificationId: v.verificationId })).toEqual(refusal('claim-id-reused'))
    expect(s.coordinator.history()).toEqual(before)
  })

  it('handoff 14: refuses synthetic-fixture evidence in production', async () => {
    const s = fixtureCoordinator('production')
    const v = await s.coordinator.verify({ claims: s.claims, caseState: s.state })
    expect(v.status).toBe('pass')
    expect(s.coordinator.commit({ verificationId: v.verificationId, claims: s.claims, evidence: s.evidence })).toEqual(refusal('synthetic-data-in-production'))
    expect(s.coordinator.history().verificationIds).toEqual([])
  })

  it('allows synthetic fixtures only with explicit synthetic test mode', async () => {
    const s = fixtureCoordinator('synthetic-test')
    const v = await s.coordinator.verify({ claims: s.claims, caseState: s.state })
    expect(s.coordinator.commit({ verificationId: v.verificationId, claims: s.claims, evidence: s.evidence }).ok).toBe(true)
  })

  it('refuses conflicting concurrently issued verification identities', async () => {
    const s = await setup()
    const c = createPublicationCoordinator({ investigationId: s.state.investigationId, store: s.store, verifier: { ...verifier(), newVerificationId: () => 'ver_collision0001' }, critic: { provider: passing } })
    const results = await Promise.allSettled(Array.from({ length: 2 }, () => c.verify({ claims: s.candidate.claims, caseState: s.state })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
  })

  it('refuses malformed data without executing candidate accessors', async () => {
    const s = await setup()
    let reads = 0
    const candidate = { ...s.candidate, get claims(): PublicationCandidate['claims'] { reads++; throw new Error('untrusted getter') } }
    expect(s.coordinator.commit(candidate)).toEqual(refusal('schema-invalid'))
    expect(reads).toBe(0)
    expect(s.coordinator.commit({ ...s.candidate, verification: s.verification } as PublicationCandidate)).toEqual(refusal('schema-invalid'))
  })

  it('the low-level gate accepts real C-02 results but never records publication', async () => {
    const s = await setup()
    const result = createDeterministicVerifier(verifier())({ claims: s.candidate.claims, store: s.store, caseState: s.state })
    const trusted = { ...s.trusted, issued: new Map([[result.verificationId, result]]) }
    const candidate = { ...s.candidate, verificationId: result.verificationId }
    expect(publicationGate(candidate, trusted)).toEqual({ ok: true })
    expect(publicationGate(candidate, trusted)).toEqual({ ok: true })
    expect(trusted.published.verificationIds.size).toBe(0)
  })
})

it('a supported subset of a rejected batch needs its own fresh verification and commit', async () => {
  const s = await setup()
  const bad = Claim.parse({ ...s.candidate.claims[0], claimId: 'clm_reducedbad0001', date: '2027-02-02' })
  const batch = await s.coordinator.verify({ claims: [...s.candidate.claims, bad], caseState: s.state })
  expect(batch.status).toBe('reject')
  expect(s.coordinator.commit({ ...s.candidate, verificationId: batch.verificationId })).toEqual(refusal('binding-mismatch'))
  expect(s.coordinator.history().verificationIds).toEqual([])
  const reduced = await s.coordinator.verify({ claims: s.candidate.claims, caseState: s.state })
  expect(reduced.status).toBe('pass')
  expect(s.coordinator.commit({ ...s.candidate, verificationId: reduced.verificationId }).ok).toBe(true)
  expect(s.coordinator.history().verificationIds).toEqual([reduced.verificationId])
})

it('per-verification critic controls do not replace factory defaults for subsequent calls', async () => {
  const s = await setup('The filing deadline is February 1, 2027.')
  const down = await s.coordinator.verify({ claims: s.candidate.claims, caseState: s.state }, {
    provider: { version: 'override-down', review: async () => { throw new Error('unavailable') } }, timeoutMs: 100,
  })
  expect(down.status).toBe('unavailable')
  const restored = await s.coordinator.verify({ claims: s.candidate.claims, caseState: s.state })
  expect(restored.status).toBe('pass'); expect(restored.semantic.criticVersion).toContain('test-pass')
})
