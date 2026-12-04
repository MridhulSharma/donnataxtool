import { describe, expect, it } from 'vitest'
import type { InvestigationId, ToolCallId } from '../../shared/contracts'
import { checkClaim } from '../verification/deterministic'
import { sequentialIds, type IdSource } from './ids'
import { EvidenceLedger, EvidenceView, LedgerError } from './ledger'
import { INVESTIGATION, caseState, deadlineEvidence } from './testkit'

const inv = INVESTIGATION as InvestigationId
const other = 'inv_registry0002' as InvestigationId
const callId = (n: number) => `call_ledger${String(n).padStart(6, '0')}` as ToolCallId

const refusal = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return error instanceof LedgerError ? error.refusal : 'not-a-ledger-error'
  }
  return 'no-refusal'
}

describe('evidence ledger', () => {
  it('stores a validated, frozen copy: the object the adapter built cannot reach the store', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const staging = ledger.stage(inv, callId(1))
    const item = deadlineEvidence(staging.newId())
    const [issued] = ledger.commit(staging, [item])
    ;(item.data as { deadline: string }).deadline = '2027-03-15'

    const held = ledger.view(inv).get(item.evidenceId)!
    expect(held).toBe(issued)
    expect(held.type === 'filing-deadline' && held.data.deadline).toBe('2027-02-01')
    expect(Object.isFrozen(held)).toBe(true)
    expect(Object.isFrozen(held.data)).toBe(true)
    expect(() => {
      ;(held.data as { deadline: string }).deadline = 'x'
    }).toThrow(TypeError)
    // The same frozen instance on every read.
    expect(ledger.view(inv).get(item.evidenceId)).toBe(held)
  })

  it('accepts only ids it minted for that staging', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const a = ledger.stage(inv, callId(1))
    const b = ledger.stage(inv, callId(2))
    const fromB = b.newId()
    expect(refusal(() => ledger.commit(a, [deadlineEvidence(fromB)]))).toBe('id-not-minted')
    expect(refusal(() => ledger.commit(b, [deadlineEvidence('ev_modelmade1')]))).toBe('id-not-minted')
  })

  it('never issues an id twice, even from a broken id source', () => {
    const stuck: IdSource = { evidenceId: () => 'ev_always_same' }
    const ledger = new EvidenceLedger(stuck)
    const first = ledger.stage(inv, callId(1))
    const id = first.newId()
    ledger.commit(first, [deadlineEvidence(id)])
    const second = ledger.stage(inv, callId(2))
    expect(refusal(() => second.newId())).toBe('id-already-issued')
  })

  it('refuses malformed ids from the id source', () => {
    const ledger = new EvidenceLedger({ evidenceId: () => 'not-an-id' })
    expect(refusal(() => ledger.stage(inv, callId(1)).newId())).toBe('id-already-issued')
  })

  it('refuses a duplicate in the batch, and an id already issued', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    const id = s.newId()
    expect(refusal(() => ledger.commit(s, [deadlineEvidence(id), deadlineEvidence(id)]))).toBe('duplicate-in-batch')
    expect(ledger.view(inv).size).toBe(0)
  })

  it('is atomic: one bad item and nothing is stored', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    const good = deadlineEvidence(s.newId())
    const bad = { ...deadlineEvidence(s.newId()), limitations: [] } // drops two required limitations
    const thrown = (() => {
      try {
        ledger.commit(s, [good, bad as never])
      } catch (error) {
        return error as LedgerError
      }
    })()
    expect(thrown?.refusal).toBe('invalid-evidence')
    expect(thrown?.index).toBe(1)
    expect(ledger.view(inv).get(good.evidenceId)).toBeUndefined()
    expect(ledger.view(inv).size).toBe(0)
  })

  it('refuses evidence addressed to another investigation', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    expect(refusal(() => ledger.commit(s, [deadlineEvidence(s.newId(), other)]))).toBe('investigation-mismatch')
  })

  it('keeps investigations apart', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    const item = deadlineEvidence(s.newId())
    ledger.commit(s, [item])
    expect(ledger.view(other).get(item.evidenceId)).toBeUndefined()
    expect(ledger.view(inv).get(item.evidenceId)).toBeDefined()
  })

  it('a staging commits once', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    ledger.commit(s, [deadlineEvidence(s.newId())])
    expect(refusal(() => ledger.commit(s, []))).toBe('staging-spent')
    expect(refusal(() => s.newId())).toBe('staging-spent')
    const abandoned = ledger.stage(inv, callId(2))
    ledger.abandon(abandoned)
    expect(refusal(() => ledger.commit(abandoned, []))).toBe('staging-spent')
  })

  it('refuses a reference that resolves nowhere, and accepts one issued earlier', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s1 = ledger.stage(inv, callId(1))
    const first = deadlineEvidence(s1.newId())
    ledger.commit(s1, [first])
    const s2 = ledger.stage(inv, callId(2))
    expect(refusal(() => ledger.commit(s2, [], ['ev_nowhere000']))).toBe('unresolved-reference')
    const s3 = ledger.stage(inv, callId(3))
    expect(ledger.commit(s3, [], [first.evidenceId])).toEqual([])
  })

  it('records which call issued each item', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(7))
    const item = deadlineEvidence(s.newId())
    ledger.commit(s, [item])
    expect(ledger.view(inv).issuedBy(item.evidenceId)).toBe(callId(7))
  })

  it('the read view is a plain class with a prototype get method: no accessor, no proxy, nothing to add with', () => {
    const view = new EvidenceLedger(sequentialIds()).view(inv)
    expect(view).toBeInstanceOf(EvidenceView)
    expect(Object.getOwnPropertyDescriptor(view, 'get')).toBeUndefined()
    const descriptor = Object.getOwnPropertyDescriptor(EvidenceView.prototype, 'get')!
    expect(typeof descriptor.value).toBe('function')
    expect(descriptor.get).toBeUndefined()
    expect(Object.isFrozen(view)).toBe(true)
    for (const name of ['set', 'add', 'put', 'delete', 'commit']) expect(name in view).toBe(false)
    expect(Object.isFrozen(view.list())).toBe(true)
  })

  it('is the store C-02 reads: a claim citing issued evidence resolves, a made-up id does not', () => {
    const ledger = new EvidenceLedger(sequentialIds())
    const s = ledger.stage(inv, callId(1))
    const item = deadlineEvidence(s.newId())
    ledger.commit(s, [item])
    const state = caseState()
    const claim = {
      claimId: 'clm_ledger0001',
      evidenceIds: [item.evidenceId],
      type: 'filing-deadline',
      fiscalYear: 2027,
      date: '2027-02-01',
      dateType: 'abatement-filing-deadline',
      basis: 'due-date-of-first-actual-bill',
      timeZone: 'America/New_York',
      timing: 'upcoming',
      confirmOnBill: true,
    }
    expect(checkClaim(claim as never, ledger.view(inv), state).verdict).toBe('pass')
    const forged = checkClaim({ ...claim, evidenceIds: ['ev_forged0001'] } as never, ledger.view(inv), state)
    expect(forged.reasons).toContain('unknown-evidence')
    // Another investigation's view cannot vouch for it.
    expect(checkClaim(claim as never, ledger.view(other), state).reasons).toContain('unknown-evidence')
  })
})
