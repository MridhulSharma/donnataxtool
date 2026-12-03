/**
 * The assisted-mode reducer, driven by the shared contract fixtures.
 *
 * Fixtures are read through import.meta.glob rather than shared/fixtures'
 * loader so this file compiles under the app's TypeScript settings, and every
 * one is parsed with safeParseContract first: the reducer is only ever handed
 * events that passed the contract.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type AgentEvent } from '../../../shared/contracts'
import { initialState, reduce, reduceAll } from '../state'
import type { InvestigationState } from '../types'

const FIXTURES = import.meta.glob<unknown>('../../../shared/fixtures/*.json', { eager: true, import: 'data' })

function raw(id: string): unknown {
  const data = FIXTURES[`../../../shared/fixtures/${id}.json`]
  if (data === undefined) throw new Error(`missing fixture ${id}`)
  return data
}

function stream(id: string): AgentEvent[] {
  const parsed = safeParseContract('AgentEventStream', raw(id))
  if (!parsed.ok) throw new Error(`${id} does not parse: ${parsed.code}`)
  return parsed.value
}

function event(value: unknown): AgentEvent {
  const parsed = safeParseContract('AgentEvent', value)
  if (!parsed.ok) throw new Error(`event does not parse: ${parsed.code}`)
  return parsed.value
}

const full = stream('f16-full-stream-above-range')
const failure = stream('f15-tool-failure-stream')

/** The full stream applied up to (not including) `index`. */
const upTo = (index: number): InvestigationState => reduceAll(initialState(), full.slice(0, index))

describe('each event type', () => {
  it('investigation-started opens the session with its fiscal year and mode', () => {
    const s = reduce(initialState(), full[0])
    expect(s.phase).toBe('working')
    expect(s.nextSequence).toBe(1)
    expect(s.session).toMatchObject({ requestedFiscalYear: 2026, analysisMode: 'historical', asOf: '2026-12-02' })
    expect(s.closed).toBe(false)
    expect(s.desync).toBeNull()
  })

  it('tool-started adds a running step, tool-completed records its outcome', () => {
    const started = upTo(2)
    expect(full[1].type).toBe('tool-started')
    expect(started.tools).toHaveLength(1)
    expect(started.tools[0].status).toBe('running')

    const completed = reduce(started, full[2])
    expect(full[2].type).toBe('tool-completed')
    expect(completed.tools[0].status).toBe('success')
    expect(completed.tools[0].evidenceIds.length).toBeGreaterThan(0)
  })

  it('evidence-collected adds evidence once per id', () => {
    const before = upTo(3)
    const e = full[3]
    expect(e.type).toBe('evidence-collected')
    const after = reduce(before, e)
    if (e.type !== 'evidence-collected') throw new Error('unreachable')
    expect(after.evidence.map((x) => x.evidenceId)).toEqual(e.evidence.map((x) => x.evidenceId))
    expect(after.result).toBeNull()
  })

  it('verification-started moves to verifying and shows no claims', () => {
    const s = upTo(8)
    expect(full[7].type).toBe('verification-started')
    expect(s.phase).toBe('verifying')
    expect(s.result).toBeNull()
  })

  it('verified-result publishes the claims and closes the session', () => {
    const s = reduceAll(initialState(), full)
    expect(s.phase).toBe('complete')
    expect(s.closed).toBe(true)
    expect(s.result?.kind).toBe('verified')
    expect(s.result?.claims.length).toBeGreaterThan(0)
    expect(s.nextSequence).toBe(full.length)
  })

  it('clarification-required holds the question until work resumes', () => {
    const s = reduce(upTo(2), event(raw('f13-clarification-event')))
    expect(s.phase).toBe('awaiting-clarification')
    expect(s.question?.question.kind).toBeDefined()
    expect(s.closed).toBe(false)
  })

  it('partial-result shows verified claims and stays open', () => {
    const s = reduce(upTo(5), event(raw('f09b-partial-result-conflict')))
    expect(s.phase).toBe('partial')
    expect(s.result?.kind).toBe('partial')
    if (s.result?.kind !== 'partial') throw new Error('unreachable')
    expect(s.result.incomplete.reasons.length).toBeGreaterThan(0)
    expect(s.closed).toBe(false)
  })

  it('investigation-failed records the safe code and closes', () => {
    const s = reduceAll(initialState(), failure)
    expect(s.phase).toBe('failed')
    expect(s.failure).toEqual({ code: 'source-unavailable', retryable: true })
    expect(s.tools[0].status).toBe('execution-error')
    expect(s.closed).toBe(true)
  })

  it('investigation-cancelled records who cancelled and closes', () => {
    const { requestedFiscalYear: _y, analysisMode: _m, asOf: _a, ...base } = full[0] as Extract<
      AgentEvent,
      { type: 'investigation-started' }
    >
    const cancelled = event({
      ...base,
      eventId: 'evt_fixture9001',
      sequence: 1,
      emittedAt: '2026-12-02T15:10:01-05:00',
      type: 'investigation-cancelled',
      by: 'homeowner',
      reason: 'homeowner-request',
    })
    const s = reduce(upTo(1), cancelled)
    expect(s.phase).toBe('cancelled')
    expect(s.cancellation).toEqual({ by: 'homeowner', reason: 'homeowner-request' })
    expect(s.closed).toBe(true)
  })
})

describe('ordering', () => {
  it('a sequence gap desynchronises and applies nothing from the event', () => {
    const before = upTo(2)
    const s = reduce(before, full[3]) // skips sequence 2
    expect(s.desync).toEqual({ reason: 'sequence-gap', expected: 2, received: 3 })
    expect({ ...s, desync: null }).toEqual(before)
  })

  it('a repeated sequence desynchronises', () => {
    const s = reduce(upTo(3), full[1])
    expect(s.desync?.reason).toBe('sequence-repeat')
  })

  it('nothing is applied once desynchronised', () => {
    const broken = reduce(upTo(2), full[3])
    expect(reduce(broken, full[2])).toBe(broken)
  })

  it('a stream that does not begin with investigation-started is refused', () => {
    const s = reduce(initialState(), { ...full[1], sequence: 0 })
    expect(s.desync?.reason).toBe('not-started')
    expect(s.session).toBeNull()
  })

  it('an event after a terminal event is ignored', () => {
    const done = reduceAll(initialState(), full)
    const late = { ...full[7], sequence: full.length } // a well-sequenced event after the close
    expect(reduce(done, late)).toBe(done)
  })

  it('an unknown event type desynchronises rather than throwing', () => {
    const before = upTo(2)
    const unknown = { ...full[1], sequence: 2, type: 'model-thoughts' } as unknown as AgentEvent
    const s = reduce(before, unknown)
    expect(s.desync).toEqual({ reason: 'unknown-event', expected: 2, received: 2 })
    expect(s.tools).toBe(before.tools)
  })

  it('an event for another investigation desynchronises', () => {
    const s = reduce(upTo(1), { ...full[1], investigationId: 'inv_someoneelse' } as AgentEvent)
    expect(s.desync?.reason).toBe('other-investigation')
  })

  it('a tool completion with no matching start desynchronises', () => {
    const s = reduce(upTo(1), { ...full[2], sequence: 1 })
    expect(s.desync?.reason).toBe('unmatched-tool-call')
    expect(s.nextSequence).toBe(1)
  })
})
