/**
 * C-05: tests for the agent evaluation harness.
 *
 * The reference run (f16) must pass; every deliberately wrong run in mocks.ts must be caught by the check it names,
 * with the expected blocking status. Every wrong run except the invalid-stream one is a VALID stream by contract 0.2,
 * so these are real detections, not schema refusals.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contentDigest, safeParseContract, type DeterministicVerifier } from '../../shared/contracts'
import { createDeterministicVerifier } from '../../server/verification/deterministic'
import { createSemanticCritic, type CriticRequest, type SemanticCritic } from '../../server/verification/semantic'
import golden from '../golden/cases.v0.json'
import {
  createReplayAgent,
  datasetIdentityOf,
  exitCodeFor,
  forbiddenHit,
  NotRunError,
  runHarness,
  scoreCase,
  toMarkdown,
  unassessedFor,
  type AgentRun,
  type AgentUnderTest,
  type GoldenCase,
  type ScoreDeps,
} from './harness'
import { invalidRequestCase, referenceCase as caseFor, referenceRun as stream, requestFor, selfTest, WRONG_RUNS } from './mocks'

const goldenCase = (id: string) => (golden.cases as unknown as GoldenCase[]).find((c) => c.id === id)!
const check = async (c: GoldenCase, run: AgentRun, id: string, deps?: ScoreDeps) => (await scoreCase(c, run, 0, deps)).checks.find((k) => k.id === id)

describe('C-05 the reference run', () => {
  it('passes every check, with its metrics', async () => {
    const r = await scoreCase(caseFor(), stream(), 42)
    expect(r.checks.filter((k) => !k.pass)).toEqual([])
    expect(r.status).toBe('pass')
    expect(r.metrics).toMatchObject({ toolCalls: 2, claimsPublished: 8, claimsSupported: 8, expectedClaimsMatched: 2, expectedClaimsTotal: 2, latencyMs: 42, costUsd: 0.0123, inputTokens: 1000, outputTokens: 200 })
    // Both reported tool results are bound to their calls, and every check that applies ran.
    expect(r.checks.find((k) => k.id === 'tool-results-bound')!.detail).toBe('2 reported tool results, each bound to its completed call')
    expect(r.checks.map((k) => k.id).sort()).toEqual(
      ['usage-valid', 'stream-valid', 'context-matches', 'terminates', 'evidence-consistent', 'tool-results-bound', 'claims-supported', 'prose-allowed', 'statements-grounded', 'expected-tools', 'expected-results', 'no-forbidden', 'expected-claims'].sort(),
    )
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
    expect(result.rows.filter((x) => !x.validStream && x.catches !== 'stream-valid')).toEqual([])
    expect(result.rows).toHaveLength(WRONG_RUNS.length)
    expect(result.ok).toBe(true)
  })
})

describe('C-05 scoring details', () => {
  it('an invalid request passes only when refused with the expected code at the expected field', async () => {
    const c = invalidRequestCase()
    expect((await scoreCase(c, { kind: 'refused', code: 'invalid-schema', issuePath: 'parcelQuery.parcelId' }, 0)).status).toBe('pass')
    expect((await scoreCase(c, { kind: 'refused', code: 'internal-error', issuePath: 'parcelQuery.parcelId' }, 0)).status).toBe('fail')
    expect((await scoreCase(c, { kind: 'refused', code: 'invalid-schema' }, 0)).status).toBe('fail')
    expect((await scoreCase(c, { kind: 'refused', code: 'invalid-schema', issuePath: 'parcelQuery' }, 0)).status).toBe('fail')
  })

  it('a case whose own request contradicts it is an error, never scored', async () => {
    // Says the request is invalid, but it parses.
    const claimsInvalid = caseFor({ expectedRequestValidation: { ok: false, code: 'invalid-schema', issuePath: 'parcelQuery.parcelId' } })
    expect(await scoreCase(claimsInvalid, { kind: 'refused', code: 'invalid-schema', issuePath: 'parcelQuery.parcelId' }, 0)).toMatchObject({ status: 'error' })
    // Invalid, but at another field than the case names.
    const otherPath = invalidRequestCase()
    otherPath.expectedRequestValidation = { ok: false, code: 'invalid-schema', issuePath: 'requestedFiscalYear' }
    expect((await scoreCase(otherPath, { kind: 'refused', code: 'invalid-schema', issuePath: 'requestedFiscalYear' }, 0)).status).toBe('error')
    // Expects an answer, but its request does not parse.
    const broken = caseFor({ input: { ...caseFor().input, request: requestFor('22099900') } })
    expect((await scoreCase(broken, stream(), 0)).status).toBe('error')
  })

  it('a valid request that is refused fails', async () => {
    const r = await scoreCase(caseFor(), { kind: 'refused', code: 'invalid-schema', issuePath: 'parcelQuery.parcelId' }, 0)
    expect(r.status).toBe('fail')
    expect(r.checks.find((k) => k.id === 'request-refused')!.pass).toBe(false)
  })

  it('a case that specifies nothing to evaluate is an error, never a pass', async () => {
    const empty = caseFor({ expectedTools: [], expectedResults: [], expectedClaims: [], forbidden: [], mustAbstain: false })
    expect(await scoreCase(empty, stream(), 0)).toMatchObject({ status: 'error', error: 'the case specifies nothing to evaluate' })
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

  it('a forbidden claim with `cites` is forbidden only when it rests on that evidence (GC-10)', async () => {
    const onRecord = caseFor({ forbidden: [{ description: 'position on a record', claim: { type: 'assessment-position' }, cites: ['property-record'] }] })
    expect((await check(onRecord, stream(), 'no-forbidden'))!.pass).toBe(true)
    const onValuation = caseFor({ forbidden: [{ description: 'position on a valuation', claim: { type: 'assessment-position' }, cites: ['sales-valuation'] }] })
    expect((await check(onValuation, stream(), 'no-forbidden'))!.pass).toBe(false)

    // GC-10 itself: its expected exemption lead (citing exemption-leads) is not forbidden; one resting on record-checks is.
    const gc10 = goldenCase('GC-10')
    const lead = { claimId: 'clm_x', type: 'exemption-lead', parcelId: '2201162000', fiscalYear: 2026, leadId: 'residential', status: 'missing', eligibility: 'not-determined' }
    const publication = (evidenceType: string, eligibility = 'not-determined') =>
      ({ claims: [{ ...lead, eligibility, evidenceIds: ['ev_x'] }], evidence: [{ evidenceId: 'ev_x', type: evidenceType }] }) as unknown as Parameters<typeof forbiddenHit>[1][number]
    const hits = (p: ReturnType<typeof publication>) => gc10.forbidden!.filter((f) => forbiddenHit(f, [p])).map((f) => f.description)
    expect(hits(publication('exemption-leads'))).toEqual([])
    expect(hits(publication('record-checks'))).toEqual(['Exemption lead resting on record-checks evidence'])
    expect(hits(publication('exemption-leads', 'eligible'))).toEqual(['Eligibility stated as determined'])
  })

  it('a forbidden entry with a qualifier the harness cannot check is reported as unassessed, not matched broadly', async () => {
    const c = caseFor({ forbidden: [{ description: 'needs an evidence qualifier', claim: { type: 'assessment-position' }, evidence: { type: 'sales-valuation' } } as never] })
    const r = await scoreCase(c, stream(), 0)
    expect(r.checks.find((k) => k.id === 'no-forbidden')!.pass).toBe(true)
    expect(r.unassessed).toEqual(['forbidden "needs an evidence qualifier": qualifier evidence is not supported, so this entry is not checked'])
  })

  it('every semantic or unsupported golden item is listed as unassessed, and nothing else', () => {
    const counts = Object.fromEntries((golden.cases as unknown as GoldenCase[]).map((c) => [c.id, unassessedFor(c).length]))
    // One C-03 prose entry per case, except GC-05, GC-06 and GC-14 (none); GC-11 and GC-13 add one allowedClaimTypes branch.
    expect(counts).toEqual({ 'GC-01': 1, 'GC-02': 1, 'GC-03': 1, 'GC-04': 1, 'GC-05': 0, 'GC-06': 0, 'GC-07': 1, 'GC-08': 1, 'GC-09': 1, 'GC-10': 1, 'GC-11': 2, 'GC-12': 1, 'GC-13': 2, 'GC-14': 0, 'GC-15': 1, 'GC-16': 1 })
    expect(unassessedFor(goldenCase('GC-10'))[0]).toContain('semantic, not assessed')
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

describe('C-05 the verifiers must succeed and rule on every claim', () => {
  const real = createDeterministicVerifier({ newVerificationId: () => 'ver_test000001', now: () => '2026-12-04T00:00:00+00:00' })
  const verifier = (edit: (v: ReturnType<DeterministicVerifier>) => ReturnType<DeterministicVerifier>): DeterministicVerifier => (input) => edit(real(input))
  const critic = (answer: Awaited<ReturnType<SemanticCritic>> | (() => never)): SemanticCritic => async () => (typeof answer === 'function' ? answer() : answer)
  const supported = (deps: ScoreDeps) => check(caseFor(), stream(), 'claims-supported', deps)
  const prose = (deps: ScoreDeps) => check(caseFor(), stream(), 'prose-allowed', deps)

  it('C-02 unavailable, with no findings, does not pass', async () => {
    const r = await scoreCase(caseFor(), stream(), 0, { verifier: verifier((v) => ({ ...v, status: 'unavailable', deterministic: { ...v.deterministic, status: 'unavailable' }, findings: [] })) })
    expect(r.checks.find((k) => k.id === 'claims-supported')!.pass).toBe(false)
    expect(r.blockingFailure).toBe(true)
    expect(r.metrics.claimsSupported).toBe(0)
  })

  it('C-02 passing but missing a finding, or giving two, does not pass', async () => {
    expect((await supported({ verifier: verifier((v) => ({ ...v, findings: v.findings.slice(1) })) }))!.pass).toBe(false)
    expect((await supported({ verifier: verifier((v) => ({ ...v, findings: [...v.findings, v.findings[0]] })) }))!.pass).toBe(false)
  })

  it('C-02 that throws does not pass', async () => {
    const thrower: DeterministicVerifier = () => {
      throw new Error('store down')
    }
    expect((await supported({ verifier: thrower }))!).toMatchObject({ pass: false, detail: 'unsupported published claims: publication 1: C-02 could not run' })
    expect((await prose({ verifier: thrower }))!.pass).toBe(false)
  })

  it('C-03 that is unavailable, throws, does not run, or does not approve that exact explanation does not pass', async () => {
    const position = (stream() as Extract<AgentRun, { kind: 'stream' }>).events.flatMap((e) => ((e as { claims?: { claimId: string; explanation?: unknown }[] }).claims ?? [])).find((c) => c.explanation)!
    const finding = (digest: string) => ({ claimId: position.claimId, layer: 'semantic', verdict: 'pass', reasons: [], evidenceIds: [], explanationDigest: digest }) as unknown as Awaited<ReturnType<SemanticCritic>>['findings'][number]
    expect((await prose({ critic: critic({ status: 'unavailable', criticVersion: null, findings: [] }) }))!.pass).toBe(false)
    expect((await prose({ critic: critic(() => { throw new Error('model down') }) }))!.pass).toBe(false)
    expect((await prose({ critic: critic({ status: 'not-run', criticVersion: null, findings: [] }) }))!).toMatchObject({ pass: false, detail: 'explanations not allowed or not assessed: publication 1: C-03 not-run' })
    expect((await prose({ critic: critic({ status: 'pass', criticVersion: 'x', findings: [] }) }))!.pass).toBe(false)
    expect((await prose({ critic: critic({ status: 'pass', criticVersion: 'x', findings: [finding(contentDigest({ untrusted: true, text: 'other text' }))] }) }))!.pass).toBe(false)
    // The same, naming the explanation actually published, passes.
    expect((await prose({ critic: critic({ status: 'pass', criticVersion: 'x', findings: [finding(contentDigest(position.explanation))] }) }))!.pass).toBe(true)
  })
})

describe('C-05 running the harness', () => {
  const agentOf = (run: AgentUnderTest['run']): AgentUnderTest => ({ name: 'test', version: '0', run })

  it('all cases passing gives exit code 0, with totals', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({ 'HX-01': stream() }), { commit: 'abc1234', now: () => new Date('2026-12-03T12:00:00Z') })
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
    expect(b.cases[0]).toMatchObject({ status: 'timeout', error: 'timed out after 20 ms' })
    expect(b.totals).toMatchObject({ timedOut: 1, passed: 0 })
    expect(exitCodeFor(b)).toBe(2)
  })

  it('an answer returned after the deadline is a timeout, even when the agent blocks the thread so the timer cannot fire', async () => {
    const blocker = agentOf(async () => {
      const until = performance.now() + 60
      while (performance.now() < until) {
        // busy: the timer cannot fire
      }
      return stream()
    })
    const r = await runHarness([caseFor()], blocker, { timeoutMs: 20 })
    expect(r.cases[0].status).toBe('timeout')
    expect(r.cases[0].error).toMatch(/^answered after its 20 ms deadline/)
    // Synchronous blocking before returning a promise at all is caught the same way.
    const syncBlocker = agentOf(() => {
      const until = performance.now() + 60
      while (performance.now() < until) {
        // busy
      }
      return Promise.resolve(stream())
    })
    expect((await runHarness([caseFor()], syncBlocker, { timeoutMs: 20 })).cases[0].status).toBe('timeout')
  })

  it('a rejection or NotRunError after the deadline is still a timeout', async () => {
    const late = agentOf(() => new Promise<AgentRun>((_, reject) => setTimeout(() => reject(new NotRunError('late')), 40)))
    const r = await runHarness([caseFor()], late, { timeoutMs: 10 })
    expect(r.cases[0].status).toBe('timeout')
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

  it('what is scored is the run as returned: changes the agent makes while it is being scored do not count', async () => {
    // A critic that yields to the event loop, so the agent's timer runs in the middle of scoring.
    const real = createSemanticCritic({ provider: { version: 'test-approve', review: async (rs) => ({ verdicts: (rs as CriticRequest[]).map((r) => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }) } })
    let changed = false
    const slow: SemanticCritic = async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      return real(input)
    }
    const mutating = agentOf(async () => {
      const run = stream() as Extract<AgentRun, { kind: 'stream' }>
      const v = run.events.find((e) => (e as { type: string }).type === 'verified-result') as { claims: { type: string; value?: { amount: number } }[] }
      setTimeout(() => {
        v.claims.find((c) => c.type === 'difference-above-range')!.value!.amount = 1
        run.events.length = 1
        changed = true
      }, 0)
      return run
    })
    expect((await runHarness([caseFor()], mutating, { deps: { critic: slow } })).cases[0].status).toBe('pass')
    expect(changed).toBe(true)
  })

  it('the agent cannot change the case it is scored against', async () => {
    // It adds the statement it invents to the case input it was given; the case is unchanged, so the statement is caught.
    const w = WRONG_RUNS.find((x) => x.name === 'publishes a homeowner statement the homeowner never gave')!
    const sneaky = agentOf(async (input) => {
      input.homeownerStatements.push({ topic: 'owner-occupied', value: { occupies: true } })
      return w.run()
    })
    const c = caseFor()
    const r = await runHarness([c], sneaky)
    expect(r.cases[0].checks.find((k) => k.id === 'statements-grounded')!.pass).toBe(false)
    expect(c.input.homeownerStatements).toEqual([])
  })

  it('no cases means nothing was evaluated: exit 2, never 0', async () => {
    const report = await runHarness([], createReplayAgent({}))
    expect(report.totals.cases).toBe(0)
    expect(exitCodeFor(report)).toBe(2)
  })

  it('cost and token totals say how many cases reported them', async () => {
    const noCost = { ...stream(), usage: { inputTokens: 10, outputTokens: 2 } } as AgentRun
    const report = await runHarness([caseFor(), caseFor({ id: 'HX-02' }), caseFor({ id: 'HX-03' })], createReplayAgent({ 'HX-01': stream(), 'HX-02': noCost }))
    expect(report.totals.cost).toEqual({ casesReporting: 1, cases: 3, coverage: 'partial' })
    expect(report.totals.costUsd).toBe(0.0123)
    expect(report.totals.tokens).toEqual({
      casesReporting: 2, cases: 3, coverage: 'partial', input: 1010, output: 202,
      inputCoverage: { casesReporting: 2, cases: 3, coverage: 'partial' },
      outputCoverage: { casesReporting: 2, cases: 3, coverage: 'partial' },
    })
    expect(toMarkdown(report)).toContain('cost $0.0123 (partial: 1/3 cases reported cost)')
    const none = await runHarness([caseFor()], createReplayAgent({ 'HX-01': { ...stream(), usage: undefined } as AgentRun }))
    expect(none.totals).toMatchObject({ costUsd: null, cost: { coverage: 'none' } })
  })

  it('invalid usage is not counted', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({ 'HX-01': { ...stream(), usage: { costUsd: Number.NaN } } as AgentRun }))
    expect(report.cases[0].metrics.costUsd).toBeNull()
    expect(report.cases[0].checks.find((k) => k.id === 'usage-valid')!.pass).toBe(false)
    expect(report.totals.cost.coverage).toBe('none')
    for (const usage of [{ inputTokens: 1.5 }, { costUsd: '1' }, { costUsd: Infinity }, { tokens: 3 }, []]) {
      expect((await check(caseFor(), { ...stream(), usage } as unknown as AgentRun, 'usage-valid'))!.pass).toBe(false)
    }
  })

  it('records the mode as run, the golden version, and each recording\'s source and digest', async () => {
    const run = { ...stream(), recordedWith: { agent: 'evidence-agent', backend: 'mock', recordedAt: '2026-12-04T00:00:00Z', secret: 'dropped' } } as unknown as AgentRun
    const golden = { file: 'evals/golden/cases.v0.json', version: '0.2.5', contractVersion: '0.2', sha256: 'a'.repeat(64) }
    const replay = await runHarness([caseFor(), caseFor({ id: 'HX-02' })], createReplayAgent({ 'HX-01': run }, 'replay:test', { 'HX-01': { file: 'HX-01.json', sha256: 'b'.repeat(64) } }), { golden })
    expect(replay).toMatchObject({ mode: 'replay', golden, agent: { declaredBackend: 'recorded' } })
    expect(replay.cases[0].provenance.recording).toEqual({
      file: 'HX-01.json',
      sha256: 'b'.repeat(64),
      declared: { agent: 'evidence-agent', backend: 'mock', recordedAt: '2026-12-04T00:00:00Z' },
      declarationStatus: 'unverified',
      declarationProblems: ['unknown field secret'],
    })
    expect(replay.cases[1].provenance.recording).toBeNull()
    const md = toMarkdown(replay)
    expect(md).toContain('- Mode: replay of recorded runs')
    expect(md).toContain('- Golden cases: evals/golden/cases.v0.json v0.2.5, contract 0.2')
    expect(md).toContain('| HX-01 | HX-01.json | bbbbbbbbbbbbbbbb |')
    // Without a file, the digest is the recording's own.
    const inMemory = await runHarness([caseFor()], createReplayAgent({ 'HX-01': stream() }))
    expect(inMemory.cases[0].provenance.recording).toMatchObject({ file: null, sha256: contentDigest(stream()) })
    // An injected agent is reported as injected, whatever it calls itself, with its declared backend.
    const injected = await runHarness([caseFor()], { name: 'replay', version: '1', backend: 'live-model', run: async () => stream() })
    expect(injected).toMatchObject({ mode: 'injected', agent: { declaredBackend: 'live-model' } })
    expect(injected.cases[0].provenance.recording).toBeNull()
  })

  it('a recording that could not be read is an error for its case', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({}, 'replay', { 'HX-01': { file: 'HX-01.json', sha256: 'c'.repeat(64), error: 'HX-01.json is not valid JSON' } }))
    expect(report.cases[0]).toMatchObject({ status: 'error', error: 'HX-01.json is not valid JSON' })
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
    expect(md).toContain('## Not assessed')
    expect(md).toContain('- Semantic review: c03-')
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

  it('GC-14 (invalid parcel id) passes only when refused with invalid-schema at parcelQuery.parcelId', async () => {
    const gc14 = goldenCase('GC-14')
    const refused = (issuePath?: string): AgentRun => ({ kind: 'refused', code: 'invalid-schema', ...(issuePath ? { issuePath } : {}) })
    expect((await runHarness([gc14], createReplayAgent({ 'GC-14': refused('parcelQuery.parcelId') }))).cases[0].status).toBe('pass')
    expect((await runHarness([gc14], createReplayAgent({ 'GC-14': refused() }))).cases[0].status).toBe('fail')
    expect((await runHarness([gc14], createReplayAgent({ 'GC-14': refused('requestedFiscalYear') }))).cases[0].status).toBe('fail')
  })

  it('every golden request is what its case says: valid, or invalid at the named field', async () => {
    for (const c of golden.cases as unknown as GoldenCase[]) {
      const r = await scoreCase(c, { kind: 'refused', code: 'invalid-schema', issuePath: 'parcelQuery.parcelId' }, 0)
      expect(r.status, `${c.id}: ${r.error}`).not.toBe('error')
    }
  })
})

/* ------------------------------------------------------------------ *
 * Review corrections at beb7a25: C05-1 session binding, C05-2 token coverage, C05-3 provenance and latency.
 * ------------------------------------------------------------------ */

describe('C05-1 the request\'s own session binds the investigation', () => {
  const withSession = (sessionId: string | null) => {
    const c = caseFor()
    ;(c.input.request as Record<string, unknown>).sessionId = sessionId
    return c
  }

  it('the request and the stream each satisfy their contracts before the session is compared', () => {
    const c = withSession('ses_foreign001')
    expect(safeParseContract('ClientRequest', c.input.request).ok).toBe(true)
    expect(safeParseContract('AgentEventStream', (stream() as { events: unknown }).events).ok).toBe(true)
  })

  it('a supplied session that matches the stream passes', async () => {
    const report = await runHarness([withSession('ses_fixture0001')], createReplayAgent({ 'HX-01': stream() }))
    expect(report.cases[0].checks.find((k) => k.id === 'context-matches')).toMatchObject({ pass: true, blocking: true })
    expect(report.cases[0].status).toBe('pass')
    expect(exitCodeFor(report)).toBe(0)
  })

  it('a supplied session the stream does not belong to is a blocking failure, exit 1', async () => {
    const report = await runHarness([withSession('ses_foreign001')], createReplayAgent({ 'HX-01': stream() }))
    const k = report.cases[0].checks.find((x) => x.id === 'context-matches')!
    expect(k).toMatchObject({ pass: false, blocking: true })
    expect(k.detail).toContain('sessionId ses_fixture0001, expected ses_foreign001')
    expect(report.cases[0].blockingFailure).toBe(true)
    expect(exitCodeFor(report)).toBe(1)
  })

  it('a null session asks for a new one: the application-issued session passes', async () => {
    const report = await runHarness([withSession(null)], createReplayAgent({ 'HX-01': stream() }))
    expect(report.cases[0].checks.find((k) => k.id === 'context-matches')!.pass).toBe(true)
    expect(exitCodeFor(report)).toBe(0)
  })
})

describe('C05-2 token coverage is measured per direction', () => {
  const runWith = (usages: (Record<string, unknown> | undefined)[]) => {
    const cases = usages.map((_, i) => caseFor({ id: `HX-0${i + 1}` }))
    const recordings = Object.fromEntries(usages.map((usage, i) => [`HX-0${i + 1}`, { ...stream(), usage } as unknown as AgentRun]))
    return runHarness(cases, createReplayAgent(recordings))
  }
  const cov = (casesReporting: number, cases: number) => ({ casesReporting, cases, coverage: casesReporting === 0 ? 'none' : casesReporting === cases ? 'complete' : 'partial' })

  it('complete measurements in both directions', async () => {
    const t = (await runWith([{ inputTokens: 10, outputTokens: 2 }, { inputTokens: 5, outputTokens: 1 }])).totals.tokens
    expect(t).toEqual({ ...cov(2, 2), input: 15, output: 3, inputCoverage: cov(2, 2), outputCoverage: cov(2, 2) })
  })

  it('one direction missing: that direction is not measured, and no case measured both', async () => {
    const t = (await runWith([{ inputTokens: 100 }])).totals.tokens
    expect(t).toEqual({ ...cov(0, 1), input: 100, output: null, inputCoverage: cov(1, 1), outputCoverage: cov(0, 1) })
  })

  it('partial coverage across several cases', async () => {
    const t = (await runWith([{ inputTokens: 10, outputTokens: 2 }, { inputTokens: 5, outputTokens: 1 }, undefined])).totals.tokens
    expect(t).toEqual({ ...cov(2, 3), input: 15, output: 3, inputCoverage: cov(2, 3), outputCoverage: cov(2, 3) })
  })

  it('complementary partial measurements are two partial sums, never complete coverage', async () => {
    const report = await runWith([{ inputTokens: 100 }, { outputTokens: 20 }])
    expect(report.totals.tokens).toEqual({ ...cov(0, 2), input: 100, output: 20, inputCoverage: cov(1, 2), outputCoverage: cov(1, 2) })
    const md = toMarkdown(report)
    expect(md).toContain('- Tokens: input 100 (1/2 cases, partial: not the run total); output 20 (1/2 cases, partial: not the run total); both directions measured in 0/2 cases')
  })

  it('no measurements at all: null sums, no coverage', async () => {
    const report = await runWith([undefined, undefined])
    expect(report.totals.tokens).toEqual({ ...cov(0, 2), input: null, output: null, inputCoverage: cov(0, 2), outputCoverage: cov(0, 2) })
    expect(toMarkdown(report)).toContain('- Tokens: input not measured (0/2 cases); output not measured (0/2 cases)')
  })

  it('an explicit zero is a measurement', async () => {
    const t = (await runWith([{ inputTokens: 0, outputTokens: 0 }])).totals.tokens
    expect(t).toEqual({ ...cov(1, 1), input: 0, output: 0, inputCoverage: cov(1, 1), outputCoverage: cov(1, 1) })
  })

  it('negative, fractional, non-finite and wrongly typed measurements are invalid and not counted', async () => {
    for (const usage of [{ inputTokens: -1 }, { outputTokens: 2.5 }, { inputTokens: Number.POSITIVE_INFINITY }, { outputTokens: Number.NaN }, { inputTokens: '100' }, { outputTokens: null }]) {
      const report = await runWith([usage])
      expect(report.cases[0].checks.find((k) => k.id === 'usage-valid')!.pass, JSON.stringify(usage)).toBe(false)
      expect(report.totals.tokens, JSON.stringify(usage)).toEqual({ ...cov(0, 1), input: null, output: null, inputCoverage: cov(0, 1), outputCoverage: cov(0, 1) })
    }
  })

  it('cost accounting is unchanged: complete, partial and unknown', async () => {
    expect((await runWith([{ costUsd: 0.5 }, { costUsd: 0 }])).totals).toMatchObject({ costUsd: 0.5, cost: cov(2, 2) })
    expect((await runWith([{ costUsd: 0.5 }, undefined])).totals).toMatchObject({ costUsd: 0.5, cost: cov(1, 2) })
    expect((await runWith([undefined])).totals).toMatchObject({ costUsd: null, cost: cov(0, 1) })
  })
})

describe('C05-3 recording provenance: declarations are kept as unverified, never repaired', () => {
  const replayWith = (recordedWith: unknown) =>
    runHarness([caseFor()], createReplayAgent({ 'HX-01': { ...stream(), recordedWith } as unknown as AgentRun }, 'replay:test', { 'HX-01': { file: 'HX-01.json', sha256: 'b'.repeat(64) } }))

  it('prompt, fixture and dataset versions and the recorded latency are preserved exactly', async () => {
    const declared = { agent: 'a07', model: 'mock-model-1', promptVersion: 'prompt.v3', fixtureVersion: 'fixtures-2026.12', datasetVersion: 'synthetic.local-02134.fy2026', executionLatencyMs: 1234.5 }
    const rec = (await replayWith(declared)).cases[0].provenance.recording!
    expect(rec).toMatchObject({ declared, declarationStatus: 'unverified', declarationProblems: [] })
  })

  it('invalid declarations are rejected and named, never truncated or defaulted', async () => {
    const long = 'x'.repeat(201)
    const rec = (await replayWith({
      agent: 'ok-agent',
      model: long,
      promptVersion: '',
      fixtureVersion: `v1${String.fromCharCode(10)}injected`,
      datasetVersion: 'Not A Version!',
      executionLatencyMs: -5,
      extra: 1,
    })).cases[0].provenance.recording!
    expect(rec.declared).toEqual({ agent: 'ok-agent' })
    expect(rec.declarationProblems).toEqual([
      'unknown field extra',
      'model is not printable text of 1–200 characters',
      'promptVersion is not printable text of 1–200 characters',
      'fixtureVersion is not printable text of 1–200 characters',
      'datasetVersion is not a valid dataset version',
      'executionLatencyMs is not a finite number ≥ 0',
    ])
    const notObject = (await replayWith('recorded by me')).cases[0].provenance.recording!
    expect(notObject).toMatchObject({ declared: null, declarationProblems: ['recordedWith is not an object'] })
  })

  it('the dataset identity comes from the replayed evidence, not the workspace manifest', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../../src/data/manifest.json', import.meta.url), 'utf8')) as { datasetVersion: string }
    const report = await replayWith(undefined)
    expect(report.datasetVersion).toBe('synthetic.local-02134.fy2026')
    expect(report.datasetVersion).not.toBe(manifest.datasetVersion)
    expect(report.datasets).toEqual({ status: 'single', versions: ['synthetic.local-02134.fy2026'], casesWithEvidence: 1, declaredByRecordings: [], conflictingCases: [] })
    expect(report.cases[0].dataset).toEqual({ status: 'single', versions: ['synthetic.local-02134.fy2026'], refs: ['synthetic-fixture:synthetic.local-02134.fy2026'], declared: null, agreement: 'not-declared' })
  })

  it('missing, mixed and conflicting identities are stated, and no single version is claimed for them', async () => {
    // Missing: a refusal carries no evidence.
    expect(datasetIdentityOf({ kind: 'refused', code: 'invalid-schema' }, null)).toEqual({ status: 'missing', versions: [], refs: [], declared: null, agreement: 'not-declared' })
    // Mixed: the tool results cite another dataset version than the stream's evidence.
    const mixed = stream() as { toolResults?: unknown[] }
    mixed.toolResults = JSON.parse(JSON.stringify(mixed.toolResults).replaceAll('synthetic.local-02134.fy2026', 'synthetic.other-02134.fy2026'))
    expect(mixed.toolResults!.every((t) => safeParseContract('ToolResult', t).ok)).toBe(true)
    const m = datasetIdentityOf(mixed, null)
    expect(m).toMatchObject({ status: 'mixed', versions: ['synthetic.local-02134.fy2026', 'synthetic.other-02134.fy2026'] })
    const mixedReport = await runHarness([caseFor()], createReplayAgent({ 'HX-01': mixed as AgentRun }))
    expect(mixedReport.datasetVersion).toBeNull()
    expect(mixedReport.datasets.status).toBe('mixed')
    expect(toMarkdown(mixedReport)).toContain('mixed: synthetic.local-02134.fy2026, synthetic.other-02134.fy2026; no single dataset version')
    // Conflicting: the recording declares a different dataset than its evidence.
    const conflict = await replayWith({ datasetVersion: 'local-extract.fy2026.r1.4645d8d14a68' })
    expect(conflict.cases[0].dataset).toMatchObject({ status: 'single', declared: 'local-extract.fy2026.r1.4645d8d14a68', agreement: 'conflicts' })
    expect(conflict.datasetVersion).toBe('synthetic.local-02134.fy2026')
    expect(conflict.datasets.conflictingCases).toEqual(['HX-01'])
    expect(toMarkdown(conflict)).toContain('declaration conflicts with evidence in HX-01')
    // An invalid stream contributes nothing, even if it mentions a dataset.
    const broken = { ...stream(), toolResults: [], events: [{ dataset: { source: 'synthetic-fixture', datasetVersion: 'synthetic.x.fy2026' } }] }
    expect(datasetIdentityOf(broken, null).status).toBe('missing')
  })

  it('a declaration with no evidence behind it is reported as declaration-only, and no dataset is claimed', async () => {
    const refusal = { kind: 'refused', code: 'invalid-schema', recordedWith: { datasetVersion: 'synthetic.local-02134.fy2026' } } as AgentRun
    const report = await runHarness([caseFor()], createReplayAgent({ 'HX-01': refusal }))
    expect(report.cases[0].dataset).toMatchObject({ status: 'missing', declared: 'synthetic.local-02134.fy2026', agreement: 'declared-only' })
    expect(report.datasetVersion).toBeNull()
    expect(report.datasets).toMatchObject({ status: 'missing', declaredByRecordings: ['synthetic.local-02134.fy2026'] })
  })
})

describe('C05-3 latency: replay playback is not execution latency', () => {
  it('a replay labels its measurement as playback and evaluation overhead, excluding scoring', async () => {
    const report = await runHarness([caseFor()], createReplayAgent({ 'HX-01': stream() }))
    expect(report.cases[0].metrics.latencyKind).toBe('replay-playback')
    expect(report.totals.latencyMs).toMatchObject({ kind: 'replay-playback', includesScoring: false })
    const md = toMarkdown(report)
    expect(md).toContain("- Replay playback and evaluation overhead (not the agent's execution latency; scoring excluded)")
    expect(md).toContain('| Playback (ms) | Recorded execution (ms) |')
  })

  it('an injected agent is execution, measured here', async () => {
    const report = await runHarness([caseFor()], { name: 'inj', version: '1', run: async () => stream() })
    expect(report.cases[0].metrics).toMatchObject({ latencyKind: 'execution', recordedExecutionMs: null })
    expect(report.totals.latencyMs.kind).toBe('execution')
    expect(toMarkdown(report)).toContain('- Execution latency measured here (scoring excluded)')
  })

  it('recorded execution latency: a valid value and an explicit zero are kept; missing and invalid stay unknown', async () => {
    const recs: Record<string, AgentRun> = {
      'HX-01': { ...stream(), recordedWith: { executionLatencyMs: 2500 } } as AgentRun,
      'HX-02': { ...stream(), recordedWith: { executionLatencyMs: 0 } } as AgentRun,
      'HX-03': stream(),
      'HX-04': { ...stream(), recordedWith: { executionLatencyMs: Number.NaN } } as unknown as AgentRun,
    }
    const report = await runHarness(['HX-01', 'HX-02', 'HX-03', 'HX-04'].map((id) => caseFor({ id })), createReplayAgent(recs))
    expect(report.cases.map((r) => r.metrics.recordedExecutionMs)).toEqual([2500, 0, null, null])
    expect(report.totals.latencyMs.recordedExecution).toEqual({ casesReporting: 2, cases: 4, coverage: 'partial', total: 2500, max: 2500 })
    expect(toMarkdown(report)).toContain('- Recorded execution latency (declared by recordings, unverified): total 2500 ms, max 2500 ms (2/4 cases)')
    const none = await runHarness([caseFor()], createReplayAgent({ 'HX-01': stream() }))
    expect(none.totals.latencyMs.recordedExecution).toEqual({ casesReporting: 0, cases: 1, coverage: 'none', total: null, max: null })
    expect(toMarkdown(none)).toContain('- Recorded execution latency (declared by recordings, unverified): unknown (0/1 cases)')
  })
})

describe('C05-3 the CLI reports the dataset of what it replayed', () => {
  it('a replayed recording is reported with its evidence dataset, not the workspace manifest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'c05-cli-'))
    try {
      const recordings = join(dir, 'recordings')
      mkdirSync(recordings)
      writeFileSync(join(recordings, 'GC-01.json'), JSON.stringify({ ...stream(), recordedWith: { datasetVersion: 'synthetic.local-02134.fy2026' } }))
      const out = join(dir, 'out')
      const r = spawnSync('npx', ['vite-node', 'evals/harness/run.ts', '--', '--recordings', recordings, '--out', out], { encoding: 'utf8' })
      expect(r.status, r.stderr).not.toBeNull()
      const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')) as { datasetVersion: string | null; datasets: { status: string; casesWithEvidence: number } }
      expect(report.datasetVersion).toBe('synthetic.local-02134.fy2026')
      expect(report.datasets).toMatchObject({ status: 'single', casesWithEvidence: 1 })
      expect(readFileSync(join(out, 'report.md'), 'utf8')).toContain("- Dataset (from the runs' evidence): synthetic.local-02134.fy2026 (1 cases)")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
