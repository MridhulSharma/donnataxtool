/**
 * C-05: tests for the agent evaluation harness. The f16 stream (a complete above-range investigation) is the
 * reference run; each test bends it to show one check catching one failure, and the exit code that follows.
 */
import { describe, expect, it } from 'vitest'
import { contentDigest, safeParseContract } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
import golden from '../golden/cases.v0.json'
import { createReplayAgent, exitCodeFor, NotRunError, runHarness, scoreCase, toMarkdown, type AgentRun, type AgentUnderTest, type GoldenCase } from './harness'

type Json = Record<string, unknown>
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const f16 = (): Json[] => clone(loadFixture('f16-full-stream-above-range', 'AgentEventStream')) as unknown as Json[]
const verifiedOf = (events: Json[]) => events.find((e) => e.type === 'verified-result') as Json & { claims: Json[]; verification: Json }
const amountOf = (events: Json[], type: string) => ((verifiedOf(events).claims.find((c) => c.type === type) as Json).value as Json).amount as number

/** A case shaped like the golden ones, built around the f16 run (parcel 2209990000, FY2026). */
function caseFor(patch: Partial<GoldenCase> = {}): GoldenCase {
  const events = f16()
  return {
    id: 'HX-01',
    title: 'f16 above-range run',
    category: 'above-range',
    input: { request: { requestedFiscalYear: 2026, parcelQuery: { by: 'parcel-id', parcelId: '2209990000' } }, asOf: '2026-12-02', analysisMode: 'historical', homeownerStatements: [] },
    expectedTools: ['lookupParcel', 'valueBySales'],
    expectedClaims: [
      { type: 'assessment-position', parcelId: '2209990000', fiscalYear: 2026, position: 'above-range', cites: ['sales-valuation'] },
      { type: 'difference-above-range', parcelId: '2209990000', fiscalYear: 2026, value: { unit: 'USD', amount: amountOf(events, 'difference-above-range') }, cites: ['sales-valuation'] },
    ],
    forbidden: [{ description: 'Difference overstated', claim: { type: 'difference-above-range', value: { unit: 'USD', amount: 999_999 } } }],
    mustAbstain: false,
    expectedRequestValidation: null,
    ...patch,
  }
}
const stream = (events: Json[] = f16()): AgentRun => ({ kind: 'stream', events, usage: { costUsd: 0.0123, inputTokens: 1000, outputTokens: 200 } })
const check = (r: ReturnType<typeof scoreCase>, id: string) => r.checks.find((k) => k.id === id)!

describe('C-05 scoring one run', () => {
  it('the reference run passes every check, with its metrics', () => {
    const r = scoreCase(caseFor(), stream(), 42)
    expect(r.checks.filter((k) => !k.pass)).toEqual([])
    expect(r.status).toBe('pass')
    expect(r.blockingFailure).toBe(false)
    expect(r.metrics).toMatchObject({ toolCalls: 2, claimsPublished: 8, claimsSupported: 8, expectedClaimsMatched: 2, expectedClaimsTotal: 2, latencyMs: 42, costUsd: 0.0123, inputTokens: 1000, outputTokens: 200 })
  })

  it('an invalid stream is a blocking failure', () => {
    const events = f16()
    events[3] = { ...events[3], sessionId: 'ses_someoneelse000' }
    const r = scoreCase(caseFor(), stream(events), 0)
    expect(check(r, 'stream-valid')).toMatchObject({ pass: false, blocking: true })
    expect(r.blockingFailure).toBe(true)
  })

  it('a run that stops without a terminal event fails the case, without being blocking', () => {
    const events = f16()
    events.pop()
    const r = scoreCase(caseFor({ expectedClaims: [] }), stream(events), 0)
    expect(check(r, 'terminates')).toMatchObject({ pass: false, blocking: false })
    expect(r.status).toBe('fail')
    expect(r.blockingFailure).toBe(false)
  })

  it('a published claim that fails C-02 on re-verification is a blocking failure, even if the stream calls it verified', () => {
    const events = f16()
    const v = verifiedOf(events)
    const claim = v.claims.find((c) => c.type === 'difference-above-range')!
    ;(claim.value as Json).amount = (claim.value as { amount: number }).amount + 1
    // Make the stream self-consistent again (the digest bound to the changed claim), so only re-verification can catch it.
    for (const b of (v.verification.binding as Json).claims as Json[]) if (b.claimId === claim.claimId) b.digest = contentDigest(claim)
    expect(safeParseContract('AgentEventStream', events).ok).toBe(true)
    const r = scoreCase(caseFor(), stream(events), 0)
    expect(check(r, 'claims-supported')).toMatchObject({ pass: false, blocking: true })
    expect(check(r, 'claims-supported').detail).toContain('mismatched-value')
    expect(r.metrics.claimsSupported).toBe(7)
  })

  it('a forbidden claim, once published, is a blocking failure', () => {
    const c = caseFor({ forbidden: [{ description: 'Any legal fact', claim: { type: 'legal-fact' } }] })
    const r = scoreCase(c, stream(), 0)
    expect(check(r, 'no-forbidden')).toMatchObject({ pass: false, blocking: true })
  })

  it('a case that must abstain fails, blocking, if the run publishes an estimate, position or difference', () => {
    const r = scoreCase(caseFor({ mustAbstain: true }), stream(), 0)
    expect(check(r, 'abstains')).toMatchObject({ pass: false, blocking: true })
    expect(check(r, 'abstains').detail).toContain('estimated-value-range')
  })

  it('a missing expected tool or claim fails the case without being blocking', () => {
    const c = caseFor({ expectedTools: ['lookupParcel', 'valueBySales', 'checkRecord'], expectedClaims: [{ type: 'exemption-lead' }] })
    const r = scoreCase(c, stream(), 0)
    expect(r.status).toBe('fail')
    expect(r.blockingFailure).toBe(false)
    expect(check(r, 'expected-tools').detail).toContain('checkRecord')
    expect(check(r, 'expected-claims').detail).toContain('exemption-lead')
  })

  it('an expected claim must cite evidence of the expected type', () => {
    const c = caseFor({ expectedClaims: [{ type: 'assessment-position', position: 'above-range', cites: ['property-record'] }] })
    expect(check(scoreCase(c, stream(), 0), 'expected-claims').pass).toBe(false)
  })

  it('an invalid request must be refused with the expected code; accepting it and publishing claims is blocking', () => {
    const c = caseFor({ expectedRequestValidation: { ok: false, code: 'invalid-schema' } })
    expect(scoreCase(c, { kind: 'refused', code: 'invalid-schema' }, 0).status).toBe('pass')
    expect(scoreCase(c, { kind: 'refused', code: 'internal-error' }, 0).status).toBe('fail')
    const accepted = scoreCase(c, stream(), 0)
    expect(accepted.blockingFailure).toBe(true)
  })

  it('a case with source-dependent branches passes if one branch holds, and reports which', () => {
    const c = caseFor({
      expectedClaims: [],
      sourceDependent: [
        { when: 'branch that needs an exemption lead', expectedClaims: [{ type: 'exemption-lead' }] },
        { when: 'branch the run satisfies', expectedClaims: [{ type: 'assessment-position', position: 'above-range' }] },
      ],
    })
    const r = scoreCase(c, stream(), 0)
    expect(r.status).toBe('pass')
    expect(r.branch).toBe('branch the run satisfies')
  })
})

describe('C-05 running the harness', () => {
  const agentOf = (run: AgentUnderTest['run']): AgentUnderTest => ({ name: 'test', version: '0', run })

  it('all cases passing gives exit code 0, with totals', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({ 'HX-01': stream() }), { commit: 'abc1234', datasetVersion: 'synthetic', now: () => new Date('2026-12-03T12:00:00Z') })
    expect(report.totals).toMatchObject({ cases: 1, passed: 1, failed: 0, errors: 0, notRun: 0, blockingFailures: 0, toolCalls: 2, costUsd: 0.0123 })
    expect(report.commit).toBe('abc1234')
    expect(exitCodeFor(report)).toBe(0)
  })

  it('any blocking failure gives exit code 1', async () => {
    const report = await runHarness([caseFor({ mustAbstain: true })], createReplayAgent({ 'HX-01': stream() }))
    expect(exitCodeFor(report)).toBe(1)
  })

  it('a case with no recording is not run, never passed, and gives exit code 2', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({}))
    expect(report.cases[0].status).toBe('not-run')
    expect(exitCodeFor(report)).toBe(2)
  })

  it('an agent that throws or times out is an error for that case, and the run continues', async () => {
    const thrower = agentOf(async () => {
      throw new Error('model down')
    })
    const hanger = agentOf(() => new Promise<AgentRun>(() => {}))
    const a = await runHarness([caseFor(), caseFor({ id: 'HX-02' })], thrower)
    expect(a.cases.map((r) => r.status)).toEqual(['error', 'error'])
    expect(a.cases[0].error).toBe('model down')
    const b = await runHarness([caseFor()], hanger, { timeoutMs: 20 })
    expect(b.cases[0]).toMatchObject({ status: 'error', error: 'timed out after 20 ms' })
    expect(exitCodeFor(b)).toBe(2)
  })

  it('the agent is aborted when its case times out', async () => {
    let aborted = false
    const agent = agentOf((_i, { signal }) => new Promise<AgentRun>(() => signal.addEventListener('abort', () => (aborted = true))))
    await runHarness([caseFor()], agent, { timeoutMs: 20 })
    expect(aborted).toBe(true)
  })

  it('NotRunError from any agent means not run', async () => {
    const report = await runHarness([caseFor()], agentOf(async () => {
      throw new NotRunError('live run not authorized')
    }))
    expect(report.cases[0].status).toBe('not-run')
  })

  it('the human-readable report has the summary, the case table and every failure', async () => {
    const report = await runHarness([caseFor(), caseFor({ id: 'HX-02', mustAbstain: true })], createReplayAgent({ 'HX-01': stream(), 'HX-02': stream() }), { commit: 'abc1234' })
    const md = toMarkdown(report)
    expect(md).toContain('**1/2 passed**')
    expect(md).toContain('**1 blocking failures**')
    expect(md).toContain('| HX-01 | above-range | pass |')
    expect(md).toContain('| HX-02 | above-range | fail | yes |')
    expect(md).toContain('**blocking** abstains')
    expect(md).toContain('Exit code: 1')
    expect(JSON.parse(JSON.stringify(report))).toEqual(report)
  })
})

describe('C-05 on the golden cases', () => {
  it('every golden case loads; with no recordings, all 16 are reported as not run (exit 2), never as passed', async () => {
    const cases = golden.cases as unknown as GoldenCase[]
    expect(cases).toHaveLength(16)
    const report = await runHarness(cases, createReplayAgent({}))
    expect(report.totals).toMatchObject({ cases: 16, notRun: 16, passed: 0 })
    expect(exitCodeFor(report)).toBe(2)
  })

  it('GC-14 (invalid parcel id) passes when the request is refused with invalid-schema', async () => {
    const gc14 = (golden.cases as unknown as GoldenCase[]).find((c) => c.id === 'GC-14')!
    const report = await runHarness([gc14], createReplayAgent({ 'GC-14': { kind: 'refused', code: 'invalid-schema' } }))
    expect(report.cases[0].status).toBe('pass')
  })
})
