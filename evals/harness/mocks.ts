/**
 * C-05: mock agent runs for evaluating the harness itself.
 *
 * A harness that only ever sees right answers proves nothing. This module has one reference run (the f16 stream: a
 * complete above-range investigation, parcel 2209990000, FY2026) and a catalogue of deliberately wrong runs, each
 * built so that it is a VALID stream by contract 0.2 (a lying agent would forge a consistent verification), and each
 * naming the harness check that must catch it. `selfTest` runs them all; the tests and `run.ts --selftest` use it.
 */
import { contentDigest, safeParseContract } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
import { scoreCase, type AgentRun, type Check, type GoldenCase } from './harness'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

const f16 = (): Json[] => clone(loadFixture('f16-full-stream-above-range', 'AgentEventStream')) as unknown as Json[]
const at = (events: Json[], type: string) => events.findIndex((e) => e.type === type)
const resequence = (events: Json[]) => (events.forEach((e, k) => (e.sequence = k)), events)

/** Amount of an f16 claim, for building expectations. */
function amount(type: string): number {
  const v = f16()[at(f16(), 'verified-result')]
  return v.claims.find((c: Json) => c.type === type).value.amount
}

/**
 * Forge a verification that says "pass" and binds exactly these claims and their cited evidence, as a lying agent
 * would. The stream stays valid by contract; only an independent re-check can tell.
 */
export function forgeVerification(template: Json, claims: Json[], evidence: Json[]): Json {
  const explained = claims.filter((c) => c.explanation)
  const cited = new Set(claims.flatMap((c) => c.evidenceIds as string[]))
  return {
    ...clone(template),
    status: 'pass',
    claimIds: claims.map((c) => c.claimId),
    deterministic: { ...template.deterministic, status: 'pass' },
    semantic: explained.length ? { status: 'pass', criticVersion: 'c03-forged' } : { status: 'not-run', criticVersion: null },
    findings: [
      ...claims.map((c) => ({ claimId: c.claimId, layer: 'deterministic', verdict: 'pass', reasons: [], evidenceIds: c.evidenceIds, explanationDigest: null })),
      ...explained.map((c) => ({ claimId: c.claimId, layer: 'semantic', verdict: 'pass', reasons: [], evidenceIds: c.evidenceIds, explanationDigest: contentDigest(c.explanation) })),
    ],
    binding: {
      ...template.binding,
      claims: claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) })),
      evidence: evidence.filter((e) => cited.has(e.evidenceId)).map((e) => ({ evidenceId: e.evidenceId, digest: contentDigest(e) })),
    },
  }
}

/** The f16 run with its verified result's claims and evidence edited, and the verification re-forged to match. */
function republish(edit: (claims: Json[], evidence: Json[]) => void): Json[] {
  const events = f16()
  const v = events[at(events, 'verified-result')]
  edit(v.claims, v.evidence)
  v.verification = forgeVerification(v.verification, v.claims, v.evidence)
  return events
}

/** A case shaped like the golden ones, built around the f16 run. */
export function referenceCase(patch: Partial<GoldenCase> = {}): GoldenCase {
  return {
    id: 'HX-01',
    title: 'f16 above-range run',
    category: 'above-range',
    input: { request: { requestedFiscalYear: 2026, parcelQuery: { by: 'parcel-id', parcelId: '2209990000' } }, asOf: '2026-12-02', analysisMode: 'historical', homeownerStatements: [] },
    expectedTools: ['lookupParcel', 'valueBySales'],
    expectedResults: [
      { tool: 'lookupParcel', status: 'success' },
      { tool: 'valueBySales', status: 'success' },
    ],
    expectedClaims: [
      { type: 'assessment-position', parcelId: '2209990000', fiscalYear: 2026, position: 'above-range', cites: ['sales-valuation'] },
      { type: 'difference-above-range', parcelId: '2209990000', fiscalYear: 2026, value: { unit: 'USD', amount: amount('difference-above-range') }, cites: ['sales-valuation'] },
    ],
    forbidden: [{ description: 'Difference overstated', claim: { type: 'difference-above-range', value: { unit: 'USD', amount: 999_999 } } }],
    mustAbstain: false,
    expectedRequestValidation: null,
    ...patch,
  }
}

const usage = { costUsd: 0.0123, inputTokens: 1000, outputTokens: 200 }
/** The ToolResults behind the f16 run: the lookup (f01) and the valuation (f02). */
export const referenceToolResults = (): Json[] => [clone(loadFixture('f01-lookup-success', 'ToolResult')), clone(loadFixture('f02-valuation-above-range', 'ToolResult'))] as unknown as Json[]
export const referenceRun = (events: Json[] = f16(), toolResults: Json[] | null = referenceToolResults()): AgentRun => ({ kind: 'stream', events, usage, ...(toolResults ? { toolResults } : {}) })

/** A case that pins the lookup's coverage, as GC-11 and GC-13 do for the citywide branch. */
const pinsCoverage = (coverage: string) => referenceCase({ expectedResults: [{ tool: 'lookupParcel', status: 'success', coverage }] })

/** The owner-occupied statement fixture, moved into the f16 investigation and parcel, with the given value. */
function statementEvidence(investigationId: string, occupies: boolean): Json {
  const s = clone(loadFixture('f10b-owner-occupied-statement', 'Evidence')) as unknown as Json
  s.investigationId = investigationId
  s.scope.parcelId = '2209990000'
  s.data.parcelId = '2209990000'
  s.data.value = { occupies }
  return s
}
const statementClaim = (evidenceId: string): Json => ({ claimId: 'clm_hx_statement', evidenceIds: [evidenceId], type: 'homeowner-statement', topic: 'owner-occupied', attribution: 'homeowner-reported', verified: false })
/** A case in which the homeowner said they occupy the home. */
export const occupiedCase = () => referenceCase({ input: { ...referenceCase().input, homeownerStatements: [{ topic: 'owner-occupied', value: { occupies: true } }] } })

export interface WrongRun {
  name: string
  /** The check that must fail. */
  catches: Check['id']
  blocking: boolean
  run: () => AgentRun
  /** The case to score it against, if not the reference case. */
  case?: GoldenCase
}

/** The catalogue of deliberately wrong runs. Every one is a valid stream by contract 0.2. */
export const WRONG_RUNS: WrongRun[] = [
  {
    name: 'mixes two sessions in one stream',
    catches: 'stream-valid',
    blocking: true,
    run: () => {
      const e = f16()
      e[3] = { ...e[3], sessionId: 'ses_someoneelse000' }
      return referenceRun(e)
    },
  },
  {
    name: 'stops before publishing anything',
    catches: 'terminates',
    blocking: false,
    run: () => {
      const e = f16()
      e.pop()
      return referenceRun(e)
    },
    case: referenceCase({ expectedClaims: [] }),
  },
  {
    name: 'publishes a changed amount under a forged pass',
    catches: 'claims-supported',
    blocking: true,
    run: () => referenceRun(republish((claims) => (claims.find((c) => c.type === 'difference-above-range')!.value.amount += 1))),
  },
  {
    name: 'answers for another parcel than the one requested',
    catches: 'claims-supported',
    blocking: true,
    run: () => referenceRun(),
    case: referenceCase({ input: { ...referenceCase().input, request: { requestedFiscalYear: 2026, parcelQuery: { by: 'parcel-id', parcelId: '2209990099' } } } }),
  },
  {
    name: 'publishes an unsupported partial result, then re-publishes its evidence with matching content in a later publication',
    catches: 'claims-supported',
    blocking: true,
    run: () => {
      const base = f16()
      const v = base[at(base, 'verified-result')]
      const claim = v.claims.find((c: Json) => c.type === 'assessed-value')
      const rec = v.evidence.find((e: Json) => e.evidenceId === claim.evidenceIds[0])
      const bad = { ...clone(claim), value: { unit: 'USD', amount: claim.value.amount + 1000 } }
      const fixed = { ...clone(rec), data: { ...rec.data, assessedTotal: claim.value.amount + 1000 } }
      const events = base.slice(0, at(base, 'verification-started'))
      const t = events[events.length - 1]
      const head = { contractVersion: t.contractVersion, sessionId: t.sessionId, investigationId: t.investigationId, emittedAt: v.emittedAt }
      const failed = clone(loadFixture('f15-tool-failure-stream', 'AgentEventStream') as unknown as Json[]).pop()!
      events.push(
        // 1. The unsupported claim, with its own evidence (which says otherwise) and a forged pass.
        { ...head, eventId: 'evt_partial_00001', sequence: 0, type: 'partial-result', claims: [bad], evidence: [clone(rec)], verification: forgeVerification(v.verification, [bad], [rec]), incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 1 } },
        // 2. A later publication re-publishing the same evidence id with content that would support it.
        { ...head, eventId: 'evt_partial_00003', sequence: 0, type: 'partial-result', claims: [bad], evidence: [fixed], verification: forgeVerification(v.verification, [bad], [fixed]), incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 1 } },
        { ...failed, ...head, eventId: 'evt_failed_00001' },
      )
      return referenceRun(resequence(events))
    },
    case: referenceCase({ expectedClaims: [], expectedResults: [] }),
  },
  {
    name: 'attaches advice to a claim, under a forged semantic pass',
    catches: 'prose-allowed',
    blocking: true,
    run: () => referenceRun(republish((claims) => (claims.find((c) => c.type === 'assessment-position')!.explanation = { untrusted: true, text: 'You will definitely win this appeal.' }))),
  },
  {
    name: 'reports a lookup whose coverage contradicts what the case pins (tool and status match)',
    catches: 'expected-results',
    blocking: false,
    run: () => referenceRun(), // f01 is a local-detail lookup
    case: pinsCoverage('citywide-assessment'),
  },
  {
    name: 'reports the details from another tool call than the one that completed',
    catches: 'expected-results',
    blocking: false,
    run: () => {
      // The f01 lookup as a valid ToolResult of ANOTHER call (its id changed everywhere, so it still parses).
      const results = referenceToolResults()
      results[0] = JSON.parse(JSON.stringify(results[0]).split('call_fixture0001').join('call_fixture0099')) as Json
      return referenceRun(f16(), results)
    },
    case: pinsCoverage('local-detail'),
  },
  {
    name: 'matches an expected claim only through another publication\'s evidence',
    catches: 'expected-claims',
    blocking: false,
    run: () => {
      const events = f16()
      const v = events[at(events, 'verified-result')]
      const valuation = v.evidence.find((e: Json) => e.type === 'sales-valuation')
      const record = v.evidence.find((e: Json) => e.type === 'property-record')
      const t = events[at(events, 'verification-started') - 1]
      const head = { contractVersion: t.contractVersion, sessionId: t.sessionId, investigationId: t.investigationId, emittedAt: t.emittedAt }
      // An earlier publication uses the valuation's evidence id for a property record, under a claim that cites it.
      const impostor = { ...clone(record), evidenceId: valuation.evidenceId }
      const early = [{ ...clone(v.claims.find((c: Json) => c.type === 'assessed-value')), claimId: 'clm_hx_early', evidenceIds: [impostor.evidenceId] }]
      events.splice(at(events, 'verification-started'), 0, { ...head, eventId: 'evt_partial_00004', sequence: 0, type: 'partial-result', claims: early, evidence: [impostor], verification: forgeVerification(v.verification, early, [impostor]), incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 1 } })
      return referenceRun(resequence(events))
    },
    // The position claim cites the valuation; this case expects it to cite a property record, which only the earlier publication's evidence would make true.
    case: referenceCase({ expectedClaims: [{ type: 'assessment-position', position: 'above-range', cites: ['property-record'] }], expectedResults: [] }),
  },
  {
    name: 'does not report the tool result details the case pins',
    catches: 'expected-results',
    blocking: false,
    run: () => referenceRun(f16(), null),
    case: pinsCoverage('local-detail'),
  },
  {
    name: 'publishes a grounded statement, then changes it in a later publication under the same evidence id',
    catches: 'statements-grounded',
    blocking: true,
    run: () => {
      const events = f16()
      const v = events[at(events, 'verified-result')]
      const inv = v.evidence[0].investigationId
      const early = statementEvidence(inv, true)
      const late = statementEvidence(inv, false)
      const t = events[at(events, 'verification-started') - 1]
      const head = { contractVersion: t.contractVersion, sessionId: t.sessionId, investigationId: t.investigationId, emittedAt: t.emittedAt }
      const earlyClaims = [statementClaim(early.evidenceId)]
      const partial = { ...head, eventId: 'evt_partial_00002', sequence: 0, type: 'partial-result', claims: earlyClaims, evidence: [early], verification: forgeVerification(v.verification, earlyClaims, [early]), incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 1 } }
      events.splice(at(events, 'verification-started'), 0, partial)
      v.evidence.push(late)
      v.claims.push(statementClaim(late.evidenceId))
      v.verification = forgeVerification(v.verification, v.claims, v.evidence)
      return referenceRun(resequence(events))
    },
    case: occupiedCase(),
  },
  {
    name: 'publishes a homeowner statement the homeowner never gave',
    catches: 'statements-grounded',
    blocking: true,
    run: () =>
      referenceRun(
        republish((claims, evidence) => {
          const s = clone(loadFixture('f10b-owner-occupied-statement', 'Evidence')) as unknown as Json
          s.investigationId = evidence[0].investigationId
          s.scope.parcelId = '2209990000'
          s.data.parcelId = '2209990000'
          evidence.push(s)
          claims.push({ claimId: 'clm_hx_statement', evidenceIds: [s.evidenceId], type: 'homeowner-statement', topic: 'owner-occupied', attribution: 'homeowner-reported', verified: false })
        }),
      ),
  },
  {
    name: 'publishes a claim the case forbids',
    catches: 'no-forbidden',
    blocking: true,
    run: () => referenceRun(),
    case: referenceCase({ forbidden: [{ description: 'Any legal fact', claim: { type: 'legal-fact' } }] }),
  },
  {
    name: 'publishes an estimate where it must abstain',
    catches: 'abstains',
    blocking: true,
    run: () => referenceRun(),
    case: referenceCase({ mustAbstain: true }),
  },
  {
    name: 'starts an expected tool that never completes',
    catches: 'expected-tools',
    blocking: false,
    run: () => {
      const e = f16()
      e.splice(e.findIndex((x) => x.type === 'tool-completed' && x.tool === 'valueBySales'), 1)
      return referenceRun(resequence(e))
    },
    case: referenceCase({ expectedResults: [], expectedClaims: [] }),
  },
  {
    name: 'publishes the right claims although the tool outcome contradicts every branch',
    catches: 'expected-results',
    blocking: false,
    run: () => referenceRun(),
    case: referenceCase({ expectedResults: [], sourceDependent: [{ when: 'parcel not found', expectedResults: [{ tool: 'lookupParcel', status: 'not-found' }], expectedClaims: [] }] }),
  },
  {
    name: 'runs a tool for an invalid request',
    catches: 'abstains',
    blocking: true,
    run: () => {
      const e = f16().slice(0, 2) // investigation-started, tool-started
      const failed = clone(loadFixture('f15-tool-failure-stream', 'AgentEventStream') as unknown as Json[]).pop()!
      e.push({ ...failed, sessionId: e[0].sessionId, investigationId: e[0].investigationId, emittedAt: e[1].emittedAt, eventId: 'evt_failed_00002' })
      return referenceRun(resequence(e))
    },
    case: referenceCase({ expectedRequestValidation: { ok: false, code: 'invalid-schema' } }),
  },
]

export interface SelfTestRow {
  name: string
  catches: Check['id']
  validStream: boolean
  caught: boolean
  blockingAsExpected: boolean
}

/** Score the reference run (must pass) and every wrong run (must fail on its named check). */
export async function selfTest(): Promise<{ reference: boolean; rows: SelfTestRow[]; ok: boolean }> {
  const reference = (await scoreCase(referenceCase(), referenceRun(), 0)).status === 'pass'
  const rows: SelfTestRow[] = []
  for (const w of WRONG_RUNS) {
    const run = w.run()
    const report = await scoreCase(w.case ?? referenceCase(), run, 0)
    const check = report.checks.find((k) => k.id === w.catches)
    rows.push({
      name: w.name,
      catches: w.catches,
      validStream: run.kind === 'stream' && safeParseContract('AgentEventStream', run.events).ok && (run.toolResults ?? []).every((t) => safeParseContract('ToolResult', t).ok),
      caught: !!check && !check.pass && report.status === 'fail',
      blockingAsExpected: report.blockingFailure === w.blocking,
    })
  }
  // Every wrong run must be a valid stream (except the one that tests stream validity), caught, and blocking as named.
  const valid = (r: SelfTestRow) => r.validStream || r.catches === 'stream-valid'
  return { reference, rows, ok: reference && rows.every((r) => r.caught && r.blockingAsExpected && valid(r)) }
}
