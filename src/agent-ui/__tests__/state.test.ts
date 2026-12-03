/**
 * The assisted-mode reducer. Events are built by ./support/events and parsed
 * against the real contract, so the reducer is only handed values the
 * contract accepts.
 */
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../../shared/contracts'
import { initialState, reduce, reduceAll } from '../state'
import type { InvestigationState } from '../types'
import {
  cancelled,
  clarification,
  evidenceCollected,
  failed,
  fullStream,
  partialResult,
  started,
  toolCompleted,
  toolStarted,
} from './support/events'

const full = fullStream()

/** The full stream applied up to (not including) `index`. */
const upTo = (index: number): InvestigationState => reduceAll(initialState(), full.slice(0, index))

describe('each event type', () => {
  it('investigation-started opens the session with its fiscal year and mode', () => {
    const s = reduce(initialState(), started(0))
    expect(s.phase).toBe('working')
    expect(s.nextSequence).toBe(1)
    expect(s.session).toMatchObject({ requestedFiscalYear: 2026, analysisMode: 'historical', asOf: '2026-12-02' })
    expect(s.closed).toBe(false)
    expect(s.desync).toBeNull()
  })

  it('tool-started adds a running step', () => {
    const s = reduce(upTo(1), toolStarted(1))
    expect(s.tools).toHaveLength(1)
    expect(s.tools[0].status).toBe('running')
  })

  it('tool-completed records the outcome and evidence ids', () => {
    const s = reduce(upTo(2), toolCompleted(2))
    expect(s.tools[0].status).toBe('success')
    expect(s.tools[0].evidenceIds).toEqual(['ev_test_permits'])
  })

  it('evidence-collected adds evidence once per id', () => {
    const once = reduce(upTo(3), evidenceCollected(3))
    expect(once.evidence.map((x) => x.evidenceId)).toEqual(['ev_test_permits'])
    const twice = reduce(once, evidenceCollected(4))
    expect(twice.evidence).toHaveLength(1)
    expect(once.result).toBeNull()
  })

  it('verification-started moves to verifying and shows no claims', () => {
    const s = upTo(7)
    expect(full[6].type).toBe('verification-started')
    expect(s.phase).toBe('verifying')
    expect(s.result).toBeNull()
  })

  it('verified-result publishes the claims and closes the session', () => {
    const s = reduceAll(initialState(), full)
    expect(s.phase).toBe('complete')
    expect(s.closed).toBe(true)
    expect(s.result?.kind).toBe('verified')
    expect(s.result?.claims).toHaveLength(1)
    expect(s.evidence.map((e) => e.evidenceId)).toEqual(['ev_test_permits', 'ev_test_legal'])
    expect(s.nextSequence).toBe(full.length)
  })

  it('clarification-required holds the question until work resumes', () => {
    const asked = reduce(upTo(2), clarification(2))
    expect(asked.phase).toBe('awaiting-clarification')
    expect(asked.question?.question.kind).toBe('choose-parcel')
    expect(asked.question?.candidates).toHaveLength(2)
    expect(asked.closed).toBe(false)

    const resumed = reduce(asked, toolStarted(3, 'call_test000003', 'valueBySales'))
    expect(resumed.question).toBeNull()
    expect(resumed.phase).toBe('working')
  })

  it('partial-result shows verified claims, counts the rest, and stays open', () => {
    const s = reduce(upTo(1), partialResult(1))
    expect(s.phase).toBe('partial')
    if (s.result?.kind !== 'partial') throw new Error('expected a partial result')
    expect(s.result.incomplete).toEqual({ reasons: ['claims-withheld'], withheldClaimCount: 2 })
    expect(s.closed).toBe(false)
  })

  it('investigation-failed records the safe code and closes', () => {
    const s = reduce(upTo(1), failed(1))
    expect(s.phase).toBe('failed')
    expect(s.failure).toEqual({ code: 'source-unavailable', retryable: true })
    expect(s.closed).toBe(true)
  })

  it('investigation-cancelled records who cancelled and closes', () => {
    const s = reduce(upTo(1), cancelled(1))
    expect(s.phase).toBe('cancelled')
    expect(s.cancellation).toEqual({ by: 'homeowner', reason: 'homeowner-request' })
    expect(s.closed).toBe(true)
  })
})

describe('ordering', () => {
  it('a sequence gap desynchronises and applies nothing from the event', () => {
    const before = upTo(2)
    const s = reduce(before, evidenceCollected(3)) // skips sequence 2
    expect(s.desync).toEqual({ reason: 'sequence-gap', expected: 2, received: 3 })
    expect({ ...s, desync: null }).toEqual(before)
  })

  it('a repeated sequence desynchronises', () => {
    const s = reduce(upTo(3), toolStarted(1))
    expect(s.desync?.reason).toBe('sequence-repeat')
  })

  it('nothing is applied once desynchronised', () => {
    const broken = reduce(upTo(2), evidenceCollected(3))
    expect(reduce(broken, toolCompleted(2))).toBe(broken)
  })

  it('a stream that does not begin with investigation-started is refused', () => {
    const s = reduce(initialState(), toolStarted(0))
    expect(s.desync?.reason).toBe('not-started')
    expect(s.session).toBeNull()
  })

  it('an event after a terminal event is ignored', () => {
    const done = reduceAll(initialState(), full)
    const late = failed(full.length) // correctly sequenced, but the session is closed
    expect(reduce(done, late)).toBe(done)
  })

  it('an unknown event type desynchronises rather than throwing', () => {
    const before = upTo(2)
    const unknown = { ...toolStarted(2), type: 'model-thoughts' } as unknown as AgentEvent
    const s = reduce(before, unknown)
    expect(s.desync).toEqual({ reason: 'unknown-event', expected: 2, received: 2 })
    expect(s.tools).toBe(before.tools)
  })

  it('an event for another investigation desynchronises', () => {
    const s = reduce(upTo(1), { ...toolStarted(1), investigationId: 'inv_someoneelse' } as AgentEvent)
    expect(s.desync?.reason).toBe('other-investigation')
  })

  it('a tool completion with no matching start desynchronises', () => {
    const s = reduce(upTo(1), toolCompleted(1))
    expect(s.desync?.reason).toBe('unmatched-tool-call')
    expect(s.nextSequence).toBe(1)
  })
})
