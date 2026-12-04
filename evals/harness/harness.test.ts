/**
 * C-05: tests for the agent evaluation harness.
 *
 * The reference run (f16) must pass; every deliberately wrong run in mocks.ts must be caught by the check it names,
 * with the expected blocking status. Every wrong run except the invalid-stream one is a VALID stream by contract 0.2,
 * so these are real detections, not schema refusals.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract } from '../../shared/contracts'
import golden from '../golden/cases.v0.json'
import { createReplayAgent, exitCodeFor, NotRunError, runHarness, scoreCase, toMarkdown, type AgentRun, type AgentUnderTest, type GoldenCase } from './harness'
import { referenceCase as caseFor, referenceRun as stream, selfTest, WRONG_RUNS } from './mocks'

describe('C-05 the reference run', () => {
  it('passes every check, with its metrics', async () => {
    const r = await scoreCase(caseFor(), stream(), 42)
    expect(r.checks.filter((k) => !k.pass)).toEqual([])
    expect(r.status).toBe('pass')
    expect(r.metrics).toMatchObject({ toolCalls: 2, claimsPublished: 8, claimsSupported: 8, expectedClaimsMatched: 2, expectedClaimsTotal: 2, latencyMs: 42, costUsd: 0.0123, inputTokens: 1000, outputTokens: 200 })
  })
})

describe('C-05 deliberately wrong runs are caught', () => {
  for (const w of WRONG_RUNS) {
    it(`${w.name} → ${w.catches}${w.blocking ? ' (blocking)' : ''}`, async () => {
      const run = w.run()
      if (w.catches !== 'stream-valid') expect(run.kind === 'stream' ? safeParseContract('AgentEventStream', run.events).ok : true).toBe(true)
      // Reported tool results must be valid too, so a run is caught by its named check, never by a malformed result.
      if (run.kind === 'stream') for (const t of run.toolResults ?? []) expect(safeParseContract('ToolResult', t).ok).toBe(true)
      const r = await scoreCase(w.case ?? caseFor(), run, 0)
      const check = r.checks.find((k) => k.id === w.catches)
      expect(check?.pass, JSON.stringify(r.checks)).toBe(false)
      expect(r.status).toBe('fail')
      expect(r.blockingFailure).toBe(w.blocking)
    })
  }

  it('the self-test agrees: the reference passes and every wrong run is caught', async () => {
    const result = await selfTest()
    expect(result.reference).toBe(true)
    expect(result.rows.filter((x) => !x.caught || !x.blockingAsExpected)).toEqual([])
    expect(result.ok).toBe(true)
  })
})

describe('C-05 scoring details', () => {
  it('an invalid request refused with the expected code passes; with another code it fails', async () => {
    const c = caseFor({ expectedRequestValidation: { ok: false, code: 'invalid-schema' } })
    expect((await scoreCase(c, { kind: 'refused', code: 'invalid-schema' }, 0)).status).toBe('pass')
    expect((await scoreCase(c, { kind: 'refused', code: 'internal-error' }, 0)).status).toBe('fail')
  })

  it('an expected claim must cite evidence of the expected type', async () => {
    const c = caseFor({ expectedClaims: [{ type: 'assessment-position', position: 'above-range', cites: ['property-record'] }] })
    expect((await scoreCase(c, stream(), 0)).checks.find((k) => k.id === 'expected-claims')!.pass).toBe(false)
  })

  it('a branch is chosen only if its tool outcomes happened, and the report names it', async () => {
    const c = caseFor({
      expectedResults: [],
      sourceDependent: [
        { when: 'claims match, outcome does not', expectedResults: [{ tool: 'lookupParcel', status: 'not-found' }], expectedClaims: [{ type: 'assessment-position', position: 'above-range' }] },
        { when: 'claims and outcome match', expectedResults: [{ tool: 'lookupParcel', status: 'success' }], expectedClaims: [{ type: 'assessment-position', position: 'above-range' }] },
      ],
    })
    const r = await scoreCase(c, stream(), 0)
    expect(r.status).toBe('pass')
    expect(r.branch).toBe('claims and outcome match')
  })

  it('expected-result details are checked against the reported ToolResults, and pass when they agree', async () => {
    const local = caseFor({
      expectedResults: [
        { tool: 'lookupParcel', status: 'success', coverage: 'local-detail', outcome: { conclusion: 'found' } },
        { tool: 'valueBySales', status: 'success', evidence: { type: 'sales-valuation', data: { status: 'valued', position: 'above-range' } } },
      ],
    })
    const ok = await scoreCase(local, stream(), 0)
    expect(ok.checks.find((k) => k.id === 'expected-results')!.pass, JSON.stringify(ok.checks)).toBe(true)
    const wrongPattern = caseFor({ expectedResults: [{ tool: 'valueBySales', status: 'success', evidence: { type: 'sales-valuation', data: { position: 'below-range' } } }] })
    expect((await scoreCase(wrongPattern, stream(), 0)).checks.find((k) => k.id === 'expected-results')!.pass).toBe(false)
    const wrongConclusion = caseFor({ expectedResults: [{ tool: 'lookupParcel', status: 'success', outcome: { conclusion: 'absence-not-established' } }] })
    expect((await scoreCase(wrongConclusion, stream(), 0)).checks.find((k) => k.id === 'expected-results')!.pass).toBe(false)
  })

  it('an optional expected result is not required', async () => {
    const c = caseFor({ expectedResults: [{ tool: 'checkRecord', status: 'success', optional: true }] })
    expect((await scoreCase(c, stream(), 0)).checks.find((k) => k.id === 'expected-results')!.pass).toBe(true)
  })

  it('a homeowner statement the homeowner did give, with the same value, is grounded', async () => {
    const w = WRONG_RUNS.find((x) => x.name === 'publishes a homeowner statement the homeowner never gave')!
    const c = caseFor({ input: { ...caseFor().input, homeownerStatements: [{ topic: 'owner-occupied', value: { occupies: true } }] } })
    expect((await scoreCase(c, w.run(), 0)).checks.find((k) => k.id === 'statements-grounded')!.pass).toBe(true)
    const other = caseFor({ input: { ...caseFor().input, homeownerStatements: [{ topic: 'owner-occupied', value: { occupies: false } }] } })
    expect((await scoreCase(other, w.run(), 0)).checks.find((k) => k.id === 'statements-grounded')!.pass).toBe(false)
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
    expect(md).toContain('| HX-01 | above-range | pass |  | n/a |')
    expect(md).toContain('| HX-02 | above-range | fail | yes | failed |')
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
