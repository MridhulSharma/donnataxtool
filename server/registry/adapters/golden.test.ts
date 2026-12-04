/**
 * The registry reproduces every golden case that the local extract decides
 * (evals/golden/cases.v0.json), through the registry and nothing else: a
 * lookup by id, the homeowner's confirmation, then each expected tool. The
 * expected values are read from the golden file, never restated here.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type Evidence, type ToolResult } from '../../../shared/contracts'
import golden from '../../../evals/golden/cases.v0.json'
import { onceDataset } from '../dataset'
import { sequentialIds } from '../ids'
import { EvidenceLedger } from '../ledger'
import { INVESTIGATION, SESSION, caseState, nextCallId, type Json } from '../testkit'
import { createDonnaRegistry } from '.'

const dataset = onceDataset()
const cases = golden.cases as unknown as Json[]
const SOURCE_DEPENDENT = new Set(['stale-year', 'unavailable-data', 'invalid-input'])
const local = cases.filter((c) => !SOURCE_DEPENDENT.has(c.category as string))

/** Every key the expectation states must equal the actual value; arrays element by element. */
function matches(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((x, i) => matches(x, actual[i]))
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object') return false
    return Object.entries(expected as Json).every(([k, v]) => matches(v, (actual as Json)[k]))
  }
  return Object.is(expected, actual)
}

/** The evidence of a result in the shape the golden file states it. */
function asGolden(e: Evidence): Json {
  if (e.type === 'record-checks') return { type: e.type, checkIds: e.data.checks.map((c) => c.checkId) }
  if (e.type === 'exemption-leads') return { type: e.type, residentialLead: e.data.leads.find((l) => l.leadId === 'residential') }
  if (e.type === 'filing-deadline') return { type: e.type, fiscalYear: e.scope.fiscalYear, date: e.data.deadline }
  return e as unknown as Json
}

async function run(c: Json) {
  const input = c.input as Json
  const request = input.request as Json
  const query = request.parcelQuery as { parcelId: string }
  const fy = request.requestedFiscalYear as number
  const statements = ((input.homeownerStatements as Json[]) ?? []).map((s, i) => ({
    statementId: `stm_golden_${i}00`,
    recordedOn: input.asOf,
    parcelId: query.parcelId,
    verification: 'unverified',
    ...s,
  }))
  const base = { requestedFiscalYear: fy, asOf: input.asOf, analysisMode: input.analysisMode, homeownerStatements: statements }
  const ledger = new EvidenceLedger(sequentialIds('gc'))
  const registry = createDonnaRegistry({ ledger, citywide: null, dataset })
  const exec = async (tool: string, args: Json, state: Json) => {
    const o = await registry.execute({ contractVersion: '0.2', toolCallId: nextCallId(), sessionId: SESSION, investigationId: INVESTIGATION, tool, args }, caseState(state))
    if (o.kind !== 'result') throw new Error(`${c.id} ${tool} refused: ${o.code}`)
    return o
  }

  // Find the parcel, then the homeowner confirms it.
  const looked = await exec('lookupParcel', { fiscalYear: fy, query: { by: 'parcel-id', parcelId: query.parcelId } }, { ...base, status: 'collecting', parcel: { status: 'none' } })
  const confirmed = { ...base, status: 'investigating', parcel: { status: 'confirmed', parcelId: query.parcelId, confirmedOn: input.asOf } }

  const results = new Map<string, { result: ToolResult; issued: readonly Evidence[] }>()
  const tools = new Set([...(c.expectedTools as string[]), ...((c.expectedResults as Json[]) ?? []).map((r) => r.tool as string)])
  for (const tool of tools) {
    if (tool === 'lookupParcel') continue
    const o = await exec(tool, tool === 'nextFilingDeadline' ? {} : { parcelId: query.parcelId, fiscalYear: fy }, confirmed)
    results.set(tool, o)
  }
  return { looked, results, ledger }
}

describe.each(local.map((c) => [c.id as string, c] as const))('golden %s through the registry', (_id, c) => {
  it('the lookup finds the parcel locally, for the requested year, awaiting confirmation', async () => {
    const { looked } = await run(c)
    const r = looked.result.result
    expect(r.status === 'success' && 'match' in r && r.match === 'single' && r.coverage).toBe('local-detail')
    const record = looked.issued.find((e) => e.type === 'property-record')!
    expect(record.provenance.kind === 'public-record' && record.provenance.dataset).toEqual(golden.dataset)
  })

  it('every expected result is what the registry returns: status, reason, counts, evidence and pinned values', async () => {
    const { results } = await run(c)
    expect(((c.expectedResults as Json[]) ?? []).length, 'a local case states its results').toBeGreaterThan(0)
    for (const expected of (c.expectedResults as Json[]) ?? []) {
      const label = `${c.id} ${expected.tool}`
      const got = results.get(expected.tool as string)!
      const r = got.result.result as Json
      expect(r.status, `${label} status`).toBe(expected.status)
      for (const k of ['reason', 'found', 'needed'] as const) if (k in expected) expect(r[k], `${label} ${k}`).toBe(expected[k])
      const principal = got.result.result.status === 'success' && 'evidence' in got.result.result
        ? got.result.result.evidence[0]
        : got.issued.find((e) => e.evidenceId === ((r.evidenceIds as string[]) ?? [])[0])
      expect(principal, `${label} evidence`).toBeDefined()
      expect(matches(expected.evidence, asGolden(principal!)), `${label}: ${JSON.stringify(asGolden(principal!)).slice(0, 600)}`).toBe(true)
    }
  })

  it('everything issued is valid, frozen, and in this investigation’s store', async () => {
    const { results, ledger } = await run(c)
    for (const { issued } of results.values()) {
      for (const e of issued) {
        expect(safeParseContract('Evidence', e).ok).toBe(true)
        expect(Object.isFrozen(e)).toBe(true)
        expect(ledger.view(INVESTIGATION as never).get(e.evidenceId)).toBe(e)
      }
    }
  })
})

describe('the comparison is not vacuous', () => {
  it('a changed pin fails', () => {
    expect(matches({ data: { range: { low: 1 } } }, { data: { range: { low: 2, high: 3 } } })).toBe(false)
    expect(matches({ checkIds: ['jump'] }, { checkIds: ['jump', 'remodel'] })).toBe(false)
    expect(matches({ checkIds: ['jump'] }, { checkIds: ['jump'] })).toBe(true)
  })
})

describe('golden GC-14: a malformed parcel id never reaches a tool', () => {
  it('is refused by the schema, at the path the golden case names', async () => {
    const c = cases.find((x) => x.id === 'GC-14')!
    const expected = c.expectedRequestValidation as Json
    const parsed = safeParseContract('ClientRequest', (c.input as Json).request)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.code).toBe(expected.code)
      expect(parsed.issues.map((i) => i.path)).toContain(expected.issuePath)
    }
  })
})
