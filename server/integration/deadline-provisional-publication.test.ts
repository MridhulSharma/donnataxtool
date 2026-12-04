/**
 * A-03 round 3: a provisional ATB petition date (a plain Saturday, or a
 * Suffolk-only holiday) is never verified or published as THE last day.
 * Contract 0.2 cannot mark a milestone provisional, so C-02 refuses the
 * petition-deadline claim; the deemed-denial milestone is unaffected.
 * Real registry issuance, real C-02, real publication coordinator; synthetic
 * demo data and no model calls.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type Claim } from '../../shared/contracts'
import { createDemoRegistry, DEMO_PARCELS, syntheticDemoDataset } from '../demo'
import { createPublicationCoordinator } from '../publication'
import { call, caseState } from '../registry/testkit'
import { createDeterministicVerifier } from '../verification/deterministic'

const ASOF = '2027-05-10'
const NOW = '2027-05-10T12:00:00-04:00'
const pid = DEMO_PARCELS.aboveRange

async function timeline(filedOn: string) {
  const registry = createDemoRegistry({ mode: 'synthetic-demo' })
  const state = caseState({
    requestedFiscalYear: 2027,
    analysisMode: 'current-year',
    asOf: ASOF,
    dataset: syntheticDemoDataset().ref,
    parcel: { status: 'confirmed', parcelId: pid, confirmedOn: ASOF },
    homeownerStatements: [{ statementId: 'stm_a03r3filed1', recordedOn: ASOF, parcelId: pid, verification: 'unverified', topic: 'filed-on', value: { date: filedOn } }],
  })
  const out = await registry.execute(call('appealTimeline', { parcelId: pid, fiscalYear: 2027 }), state)
  if (out.kind !== 'result') throw new Error('expected a result')
  const e = out.issued.find((x) => x.type === 'appeal-timeline')
  if (!e || e.type !== 'appeal-timeline' || e.data.status !== 'computed') throw new Error('expected a computed timeline')
  expect(safeParseContract('Evidence', e).ok).toBe(true)
  const data = e.data
  const store = registry.store(state.investigationId)
  const claimFor = (milestone: 'atb-petition-deadline' | 'deemed-denial', n: number) => {
    const c = {
      type: 'appeal-timeline',
      claimId: `clm_a03r3claim${n}`,
      evidenceIds: [e.evidenceId],
      parcelId: pid,
      fiscalYear: 2027,
      milestone,
      date: milestone === 'deemed-denial' ? data.deemedDeniedOn : data.atbPetitionBy,
      countedFrom: milestone === 'deemed-denial' ? 'filing-date' : data.atbCountedFrom,
      timeZone: 'America/New_York',
    }
    expect(safeParseContract('Claim', c).ok).toBe(true)
    return c as unknown as Claim
  }
  const c02 = (claim: Claim) =>
    createDeterministicVerifier({ newVerificationId: () => 'ver_a03r3check1', now: () => NOW })({ claims: [claim], store, caseState: state })
  const publish = async (claim: Claim) => {
    const coordinator = createPublicationCoordinator({
      investigationId: state.investigationId,
      store,
      mode: 'synthetic-test',
      verifier: { newVerificationId: () => 'ver_a03r3publ01', now: () => NOW },
      critic: { provider: { version: 'a03r3-unused', review: async () => { throw new Error('no prose provider expected') } } },
    })
    const verification = await coordinator.verify({ claims: [claim], caseState: state })
    const committed = coordinator.commit({ verificationId: verification.verificationId, claims: [claim], evidence: verification.binding.evidence.map((b) => store.get(b.evidenceId)!) })
    return { verification, committed }
  }
  return { data, claimFor, c02, publish }
}

describe('A-03 round 3: provisional petition dates through the real coordinator', () => {
  it.each([
    // Filed 2026-12-05: deemed denied 2027-03-05; three months end on a plain Saturday.
    ['plain Saturday', '2026-12-05', '2027-03-05', '2027-06-05'],
    // Filed 2026-12-17: deemed denied 2027-03-17; three months end on Bunker Hill Day.
    ['Suffolk-only holiday', '2026-12-17', '2027-03-17', '2027-06-17'],
  ])('%s: the petition date is refused, the deemed-denial date still publishes', async (_label, filedOn, deemedOn, atbOn) => {
    const t = await timeline(filedOn)
    expect(t.data).toMatchObject({ filedOn, deemedDeniedOn: deemedOn, atbPetitionBy: atbOn, atbCountedFrom: 'deemed-denial', writtenDenialOn: null })

    const atb = t.claimFor('atb-petition-deadline', 1)
    const direct = t.c02(atb)
    expect(direct.status).toBe('reject')
    expect(direct.findings[0].reasons).toContain('unsupported-conclusion')
    const refused = await t.publish(atb)
    expect(refused.verification.status).not.toBe('pass')
    expect(refused.committed.ok).toBe(false)

    const deemed = t.claimFor('deemed-denial', 2)
    expect(t.c02(deemed).status).toBe('pass')
    const published = await t.publish(deemed)
    expect(published.verification.status).toBe('pass')
    expect(published.committed.ok).toBe(true)
  })

  it('an established petition date (filed 2027-01-20 → 2027-07-20) still verifies and publishes', async () => {
    const t = await timeline('2027-01-20')
    const claim = t.claimFor('atb-petition-deadline', 3)
    expect(t.c02(claim).status).toBe('pass')
    expect((await t.publish(claim)).committed.ok).toBe(true)
  })
})
