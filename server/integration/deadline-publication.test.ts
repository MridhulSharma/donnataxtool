/**
 * A-03 round 2: an appeal deadline the facts do not establish can never be
 * published. Real registry issuance, real C-02, real publication coordinator;
 * synthetic demo data and no model calls.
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

async function timeline(received: string | null) {
  const registry = createDemoRegistry({ mode: 'synthetic-demo' })
  const stm = (id: string, topic: string, date: string) => ({ statementId: id, recordedOn: ASOF, parcelId: pid, verification: 'unverified', topic, value: { date } })
  const state = caseState({
    requestedFiscalYear: 2027,
    analysisMode: 'current-year',
    asOf: ASOF,
    dataset: syntheticDemoDataset().ref,
    parcel: { status: 'confirmed', parcelId: pid, confirmedOn: ASOF },
    homeownerStatements: [stm('stm_a03filed01', 'filed-on', '2027-01-20'), ...(received ? [stm('stm_a03denial1', 'written-denial-on', received)] : [])],
  })
  const out = await registry.execute(call('appealTimeline', { parcelId: pid, fiscalYear: 2027 }), state)
  if (out.kind !== 'result') throw new Error('expected a result')
  expect(safeParseContract('ToolResult', out.result).ok).toBe(true)
  const e = out.issued.find((x) => x.type === 'appeal-timeline')
  if (!e || e.type !== 'appeal-timeline' || e.data.status !== 'computed') throw new Error('expected a computed timeline')
  const data = e.data
  const store = registry.store(state.investigationId)
  const claimFor = (milestone: 'atb-petition-deadline' | 'deemed-denial', n: number) => {
    const c = {
      type: 'appeal-timeline',
      claimId: `clm_a03publish${n}`,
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
    createDeterministicVerifier({ newVerificationId: () => 'ver_a03c02check1', now: () => NOW })({ claims: [claim], store, caseState: state })
  const publish = async (claim: Claim) => {
    const coordinator = createPublicationCoordinator({
      investigationId: state.investigationId,
      store,
      mode: 'synthetic-test',
      verifier: { newVerificationId: () => 'ver_a03publish01', now: () => NOW },
      critic: { provider: { version: 'a03-unused', review: async () => { throw new Error('no prose provider expected') } } },
    })
    const verification = await coordinator.verify({ claims: [claim], caseState: state })
    const committed = coordinator.commit({ verificationId: verification.verificationId, claims: [claim], evidence: verification.binding.evidence.map((b) => store.get(b.evidenceId)!) })
    return { verification, committed }
  }
  return { data, claimFor, c02, publish }
}

describe('A-03: appeal-timeline publication through the real coordinator', () => {
  it('no notice reported: the deemed-denial petition date (2027-07-20) is verified and published', async () => {
    const t = await timeline(null)
    expect(t.data).toMatchObject({ deemedDeniedOn: '2027-04-20', writtenDenialOn: null, atbPetitionBy: '2027-07-20', atbCountedFrom: 'deemed-denial' })
    const claim = t.claimFor('atb-petition-deadline', 1)
    expect(t.c02(claim).status).toBe('pass')
    const { verification, committed } = await t.publish(claim)
    expect(verification.status).toBe('pass')
    expect(committed.ok).toBe(true)
  })

  it.each([
    ['received before the deemed-denial date', '2027-03-10'],
    ['received after the deemed-denial date', '2027-05-03'],
  ])('a notice %s keeps the notice and publishes neither milestone', async (_label, received) => {
    const t = await timeline(received)
    expect(t.data).toMatchObject({ writtenDenialOn: received, atbCountedFrom: 'written-denial' })
    for (const [milestone, n] of [['atb-petition-deadline', 2], ['deemed-denial', 3]] as const) {
      const claim = t.claimFor(milestone, n)
      const direct = t.c02(claim)
      expect(direct.status).toBe('reject')
      expect(direct.findings[0].reasons).toContain('unsupported-conclusion')
      const { verification, committed } = await t.publish(claim)
      expect(verification.status).not.toBe('pass')
      expect(committed.ok).toBe(false)
    }
  })

  it('round 1 published 2027-07-20 for a notice received 2027-05-03; that claim is now refused too', async () => {
    const t = await timeline('2027-05-03')
    const stale = { ...(t.claimFor('atb-petition-deadline', 4) as unknown as Record<string, unknown>), date: '2027-07-20', countedFrom: 'deemed-denial' } as unknown as Claim
    expect(t.c02(stale).status).toBe('reject')
    expect((await t.publish(stale)).committed.ok).toBe(false)
  })
})
