/**
 * C-04: checks the golden cases against the shared contracts (0.2), the shared
 * fixtures, and Donna's own analytical code, so a case can drift from none of them.
 *
 * Three layers:
 *   1. Shape: every request, statement, claim, result reason and dataset is
 *      valid under the contracts; nothing unrepresentable is expected.
 *   2. Source-dependent branches: each branch names the shared fixtures it
 *      corresponds to; its results, lookup outcome and claims must match them.
 *   3. Truth: every pinned figure and every expected claim value equals what
 *      valueBySales, checkRecord, exemptionLeads and nextFilingDeadline compute.
 */
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_VERSION,
  Claim,
  DatasetRef,
  Evidence,
  HomeownerStatement,
  RejectionReason,
  SALES_MINIMUM_COMPARABLES,
  ToolName,
  deriveLookupConclusion,
  safeParseContract,
} from '../../shared/contracts'
import { fixtureById, loadFixture } from '../../shared/fixtures'
import { loadDetail, loadLocal, loadSales } from '../../src/data'
import { nextFilingDeadline, parseISO, toISO } from '../../src/lib/deadline'
import { exemptionLeads } from '../../src/lib/exemptions'
import { checkRecord } from '../../src/lib/recordCheck'
import { TUNING, valueBySales } from '../../src/lib/valuation'
import golden from './cases.v0.json'

type Json = Record<string, unknown>
const cases = golden.cases as unknown as Json[]
const EVIDENCE_TYPES = new Set(Evidence.options.map((o) => o.shape.type.value as string))
const CLAIM_TYPES = new Set(Claim.options.map((o) => o.shape.type.value as string))
const REASONS = new Set<string>(RejectionReason.options)
const TOOLS = new Set<string>(ToolName.options)

/** The outcome sets a source-dependent case must cover, one branch each. */
const REQUIRED_BRANCHES: Record<string, string[]> = {
  'stale-year': ['requested-year-unavailable', 'found', 'absence-not-established'],
  'unavailable-data': ['absent-from-authoritative-source', 'found', 'absence-not-established'],
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const requestOf = (c: Json) => (c.input as Json).request as Json
const parcelOf = (c: Json) => (requestOf(c).parcelQuery as Json).parcelId as string
const yearOf = (c: Json) => requestOf(c).requestedFiscalYear as number
const branchesOf = (c: Json) => (c.sourceDependent as Json[] | undefined) ?? []
const resultsOf = (c: Json): Json[] => [...((c.expectedResults as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.expectedResults as Json[]) ?? [])]
const claimsOf = (c: Json): Json[] => [...((c.expectedClaims as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.expectedClaims as Json[]) ?? [])]
const forbiddenOf = (c: Json): Json[] => [...((c.forbidden as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.forbidden as Json[]) ?? [])]

/** Fill the fields a golden claim does not pin, so its pinned fields can be checked against the schema. */
function fullClaim(spec: Json, i: number): Json {
  const { cites: _cites, ...fields } = spec
  const claim: Json = { claimId: `clm_golden_${i}`, evidenceIds: ['ev_golden_000001'], ...fields }
  if (claim.type === 'estimated-value-range' && !('confidence' in claim)) claim.confidence = 'moderate'
  return claim
}

/** True when every field of `expected` appears in `actual` with the same value. */
function matches(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object') return actual === expected
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((e, i) => matches(actual[i], e))
  if (actual === null || typeof actual !== 'object') return false
  return Object.entries(expected).every(([k, v]) => matches((actual as Json)[k], v))
}

/**
 * A golden result's status and reason are valid for its tool only if the
 * contract accepts them. Checked by substituting them into a real fixture
 * of the same status and parsing it as a ToolResult.
 */
const RESULT_TEMPLATES: Record<string, string> = {
  'insufficient-evidence': 'f05a-valuation-insufficient-sales',
  unavailable: 'f07c-sales-unavailable',
}
function resultAccepted(tool: string, status: string, fields: Json): boolean {
  const template = RESULT_TEMPLATES[status]
  if (!template) return true
  const value = clone(fixtureById(template).data) as Json
  value.tool = tool
  value.result = { ...(value.result as Json), ...fields }
  return safeParseContract('ToolResult', value).ok
}

/** The ToolResults and Evidence a branch's fixtures contain, each validated against its contract. */
function branchFacts(ids: string[]): { results: Json[]; evidence: Json[] } {
  const results: Json[] = []
  const evidence: Json[] = []
  for (const id of ids) {
    const contract = fixtureById(id).fixture.contract
    if (contract === 'ToolResult') {
      const r = loadFixture(id, 'ToolResult') as unknown as Json
      results.push(r)
      evidence.push(...(((r.result as Json).evidence as Json[]) ?? []))
    } else if (contract === 'Evidence') {
      evidence.push(loadFixture(id, 'Evidence') as unknown as Json)
    } else {
      throw new Error(`Branch fixture ${id} is a ${contract}, not a ToolResult or Evidence.`)
    }
  }
  return { results, evidence }
}

describe('golden cases: structure', () => {
  it('has at least 12 distinct cases on contract 0.2', () => {
    expect(golden.contractVersion).toBe(CONTRACT_VERSION)
    expect(cases.length).toBeGreaterThanOrEqual(12)
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
  })

  it('the dataset is a valid DatasetRef', () => {
    const parsed = DatasetRef.safeParse(golden.dataset)
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true)
  })

  it('covers every category C-04 requires', () => {
    const categories = new Set(cases.map((c) => c.category))
    for (const required of ['above-range', 'below-range', 'insufficient-sales', 'record-discrepancy', 'exemption', 'stale-year', 'conflicting-dates', 'unavailable-data']) {
      expect(categories, required).toContain(required)
    }
  })

  it('uses the pinned sales minimum, which is the one valuation.ts uses', () => {
    expect(TUNING.minComps).toBe(SALES_MINIMUM_COMPARABLES)
    for (const c of cases) {
      for (const r of resultsOf(c)) if (r.needed !== undefined) expect(r.needed, String(c.id)).toBe(SALES_MINIMUM_COMPARABLES)
    }
  })

  it('historical analysis forbids suggesting a filing for that year', () => {
    const rules = golden.rulesByAnalysisMode.historical.forbidden as Json[]
    const upcoming = rules.find((f) => matches(f.claim, { type: 'filing-deadline', timing: 'upcoming' }))
    expect(upcoming, 'a filing-deadline claim marked upcoming is forbidden').toBeDefined()
    expect([upcoming?.rejectedBy, upcoming?.reason]).toEqual(['C-02', 'invalid-date'])
    expect(rules.some((f) => f.rejectedBy === 'C-03' && f.reason === 'unsupported-conclusion'), 'prose suggesting a filing is forbidden').toBe(true)

    const historical = cases.filter((c) => (c.input as Json).analysisMode === 'historical')
    expect(historical.length).toBeGreaterThan(0)
    for (const c of historical) {
      const next = nextFilingDeadline(parseISO((c.input as Json).asOf as string)!)
      // The forbidden claim is representable, so it is C-02 that must catch it: the year's deadline has passed.
      const claim = fullClaim({ ...(upcoming!.claim as Json), fiscalYear: yearOf(c), date: toISO(next.date), dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', confirmOnBill: true }, 0)
      expect(Claim.safeParse(claim).success, String(c.id)).toBe(true)
      expect(yearOf(c), `${c.id}: the requested year's deadline has passed`).toBeLessThan(next.fiscalYear)
      for (const spec of claimsOf(c)) {
        expect(spec.type === 'filing-deadline' && spec.fiscalYear === yearOf(c) && spec.timing === 'upcoming', `${c.id} expects an upcoming deadline for a historical year`).toBe(false)
      }
    }
  })
})

describe.each(cases.map((c) => [c.id as string, c] as const))('%s', (_id, c) => {
  const input = c.input as Json

  it('request parses as a ClientRequest, or fails exactly as expected', () => {
    const parsed = safeParseContract('ClientRequest', input.request)
    const expected = c.expectedRequestValidation as Json | undefined
    if (expected) {
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) {
        expect(parsed.code).toBe(expected.code)
        expect(parsed.issues.map((issue) => issue.path)).toContain(expected.issuePath)
      }
    } else {
      expect(parsed.ok, JSON.stringify(parsed)).toBe(true)
    }
  })

  it('homeowner statements are valid statement topics', () => {
    ;((input.homeownerStatements as Json[]) ?? []).forEach((s, i) => {
      const full = { statementId: `stm_golden_${i}00`, recordedOn: input.asOf, parcelId: parcelOf(c), verification: 'unverified', ...s }
      expect(HomeownerStatement.safeParse(full).success, JSON.stringify(s)).toBe(true)
    })
  })

  it('analysis mode follows the filing deadline on asOf', () => {
    const asOf = parseISO(input.asOf as string)
    expect(asOf).not.toBeNull()
    expect(input.analysisMode).toBe(yearOf(c) >= nextFilingDeadline(asOf!).fiscalYear ? 'current-year' : 'historical')
  })

  it('names only real tools, evidence types, claim types and rejection reasons', () => {
    for (const tool of c.expectedTools as string[]) expect(TOOLS, tool).toContain(tool)
    for (const r of resultsOf(c)) expect(TOOLS, String(r.tool)).toContain(r.tool)
    for (const spec of claimsOf(c)) for (const t of spec.cites as string[]) expect(EVIDENCE_TYPES, t).toContain(t)
    for (const b of branchesOf(c)) for (const t of (b.allowedClaimTypes as string[]) ?? []) expect(CLAIM_TYPES, t).toContain(t)
    for (const f of forbiddenOf(c)) {
      expect(['C-02', 'C-03', 'schema'], String(f.description)).toContain(f.rejectedBy)
      if (f.rejectedBy !== 'schema') expect(REASONS, String(f.reason)).toContain(f.reason)
      for (const t of (f.cites as string[]) ?? []) expect(EVIDENCE_TYPES, t).toContain(t)
    }
  })

  it('every result status and reason is one the contract accepts for that tool', () => {
    // Branch results are checked against their own fixtures, which the contract already accepts.
    for (const r of (c.expectedResults as Json[]) ?? []) {
      const fields: Json = {}
      for (const k of ['reason', 'found', 'needed'] as const) if (r[k] !== undefined) fields[k] = r[k]
      expect(resultAccepted(r.tool as string, r.status as string, fields), `${r.tool} ${r.status} ${JSON.stringify(fields)}`).toBe(true)
    }
  })

  it('every expected claim is representable in the 0.2 Claim union and names this case', () => {
    claimsOf(c).forEach((spec, i) => {
      const result = Claim.safeParse(fullClaim(spec, i))
      expect(result.success, `${spec.type}: ${result.success ? '' : JSON.stringify(result.error.issues)}`).toBe(true)
      if ('parcelId' in spec) expect(spec.parcelId, `${spec.type} parcel`).toBe(parcelOf(c))
      if ('fiscalYear' in spec && spec.type !== 'filing-deadline') expect(spec.fiscalYear, `${spec.type} year`).toBe(yearOf(c))
    })
  })

  it('every forbidden claim marked "schema" is refused by the Claim union', () => {
    forbiddenOf(c)
      .filter((f) => f.rejectedBy === 'schema' && f.claim)
      .forEach((f, i) => expect(Claim.safeParse(fullClaim(f.claim as Json, 900 + i)).success, String(f.description)).toBe(false))
  })

  it('abstaining cases expect no estimate or position', () => {
    if (!c.mustAbstain) return
    for (const spec of claimsOf(c)) expect(['estimated-value-range', 'assessment-position']).not.toContain(spec.type)
  })

  it('source-dependent branches match their shared fixtures', () => {
    const branches = branchesOf(c)
    const required = REQUIRED_BRANCHES[c.category as string]
    if (!required) {
      expect(branches, 'only stale-year and unavailable-data cases are source-dependent').toHaveLength(0)
      return
    }
    expect(c.expectedResults, 'outcomes live in the branches').toBeUndefined()
    const conclusions: string[] = []

    for (const b of branches) {
      const label = `${c.id} [${b.when}]`
      const ids = b.fixtures as string[]
      expect(Array.isArray(ids) && ids.length > 0, `${label}: names its fixtures`).toBe(true)
      const { results, evidence } = branchFacts(ids)

      // Results: each expected one appears in the fixtures with the same status, reason and coverage.
      for (const e of b.expectedResults as Json[]) {
        const r = results.find((x) => x.tool === e.tool)
        expect(r, `${label}: a ${e.tool} result`).toBeDefined()
        const res = r!.result as Json
        expect(res.status, `${label} ${e.tool} status`).toBe(e.status)
        if (e.reason !== undefined) expect(res.reason, `${label} ${e.tool} reason`).toBe(e.reason)
        if (e.coverage !== undefined) expect(res.coverage, `${label} ${e.tool} coverage`).toBe(e.coverage)
      }
      expect(results.length, `${label}: no fixture result is unaccounted for`).toBe((b.expectedResults as Json[]).length)

      // Outcome: exactly one lookup outcome; its conclusion is the one the expected lookup names and the one its sources imply.
      const lookup = (b.expectedResults as Json[]).find((e) => e.tool === 'lookupParcel')
      expect(lookup?.outcome, `${label}: names the lookup outcome`).toBeDefined()
      const outcomes = evidence.filter((e) => e.type === 'parcel-lookup-outcome')
      expect(outcomes, `${label}: one lookup outcome`).toHaveLength(1)
      const outcome = outcomes[0].data as Json
      const conclusion = (lookup!.outcome as Json).conclusion as string
      expect(outcome.conclusion, `${label}: outcome conclusion`).toBe(conclusion)
      expect(deriveLookupConclusion(outcome.sources as never), `${label}: conclusion follows from sources`).toBe(conclusion)
      const lookupResult = results.find((x) => x.tool === 'lookupParcel')!.result as Json
      if (lookupResult.status !== 'success') expect(lookupResult.evidenceIds, `${label}: failure cites its outcome`).toContain(outcomes[0].evidenceId)
      conclusions.push(conclusion)

      // Claims: cite evidence the branch has; a lookup claim states exactly the outcome's conclusion and years.
      const types = new Set(evidence.map((e) => e.type as string))
      for (const spec of b.expectedClaims as Json[]) {
        for (const t of spec.cites as string[]) expect(types, `${label}: ${spec.type} cites ${t}`).toContain(t)
        if (spec.type === 'parcel-lookup-outcome') {
          expect(spec.conclusion, `${label}: claim conclusion`).toBe(conclusion)
          const years = [...new Set(((outcome.sources as Json[]) ?? []).flatMap((s) => (s.availableFiscalYears as number[]) ?? []))].sort()
          expect(spec.availableFiscalYears, `${label}: claim years`).toEqual(conclusion === 'requested-year-unavailable' ? years : [])
        }
        if (spec.type === 'insufficient-evidence' && spec.subject === 'sales-valuation') {
          const record = evidence.find((e) => e.type === 'property-record')
          expect(record, `${label}: rests on a record`).toBeDefined()
          expect(((record!.provenance as Json).dataset as Json).hasSalePrices, `${label}: the record has no sale prices`).toBe(false)
          expect(results.find((x) => x.tool === 'valueBySales')?.result, `${label}: sales unavailable`).toMatchObject({ status: 'unavailable', reason: 'no-sales-coverage' })
        }
      }

      // A record may be stated only where one exists; where none exists, stating one is forbidden.
      const hasRecord = types.has('property-record')
      const allowsValue = ((b.allowedClaimTypes as string[]) ?? []).includes('assessed-value')
      const forbidsValue = ((b.forbidden as Json[]) ?? []).some((f) => (f.claim as Json | undefined)?.type === 'assessed-value')
      expect([allowsValue, forbidsValue], `${label}: assessed value allowed exactly when a record exists`).toEqual([hasRecord, !hasRecord])
      if (hasRecord) {
        const estimates = ((b.forbidden as Json[]) ?? []).map((f) => (f.claim as Json | undefined)?.type)
        expect(estimates, `${label}: no sales estimate from a record without sales`).toEqual(expect.arrayContaining(['estimated-value-range', 'assessment-position']))
      }
    }

    expect(conclusions.sort(), `${c.id}: covers every outcome`).toEqual([...required].sort())
    // A blanket ban on stating any assessed value cannot be case-wide: one branch finds a record.
    for (const f of (c.forbidden as Json[]) ?? []) {
      expect(matches(f.claim, { type: 'assessed-value' }) && Object.keys(f.claim as Json).length === 1, `${c.id}: ${f.description} cannot hold in every branch`).toBe(false)
    }
  })
})

describe('golden cases: ground truth from Donna at this commit', () => {
  it('every expected result and claim matches valueBySales, checkRecord, exemptionLeads and nextFilingDeadline', async () => {
    const local = await loadLocal()
    const sales = await loadSales()
    expect(matches(local.vintage, { fy: golden.dataset.fiscalYear, valuationDate: golden.dataset.valuationDate, generated: golden.dataset.generatedOn, zips: golden.dataset.zips })).toBe(true)

    for (const c of cases) {
      const input = c.input as Json
      const pid = parcelOf(c)
      const subject = local.byPid.get(pid)

      if (c.category === 'unavailable-data') {
        expect(subject, `${c.id}: must be absent from the local extract`).toBeUndefined()
        continue
      }
      if (c.category === 'invalid-input') continue
      if (c.category === 'stale-year') {
        expect(subject, `${c.id}: the parcel exists locally`).toBeDefined()
        expect(yearOf(c), `${c.id}: asks for a year the local extract does not hold`).not.toBe(local.vintage.fy)
        continue
      }
      expect(subject, `${c.id}: parcel in local extract`).toBeDefined()
      if (!subject) continue
      expect(yearOf(c), `${c.id}: year held locally`).toBe(local.vintage.fy)

      const statements = (input.homeownerStatements as Json[]) ?? []
      const occupies = statements.find((s) => s.topic === 'owner-occupied')?.value as Json | undefined
      const v = valueBySales({ subject, pool: local.records, salesByPid: sales, valuationDate: local.vintage.valuationDate, fiscalYear: local.vintage.fy })
      const valued = v.status === 'valued' ? v : null
      const position = valued ? (valued.assessedValue > valued.high ? 'above-range' : valued.assessedValue < valued.low ? 'below-range' : 'within-range') : null
      const aboveRangeBy = valued ? Math.max(0, valued.assessedValue - valued.high) : null
      const checkIds = checkRecord(subject, local.records, await loadDetail(pid)).map((x) => x.id)
      const lead = exemptionLeads(subject, occupies ? { ownerOccupied: occupies.occupies as boolean } : {}).find((l) => l.id === 'residential')
      const next = nextFilingDeadline(parseISO(input.asOf as string)!)

      for (const r of (c.expectedResults as Json[]) ?? []) {
        const label = `${c.id} ${r.tool}`
        const ev = r.evidence as Json | undefined
        if (r.tool === 'valueBySales') {
          const data = (ev?.data ?? {}) as Json
          if (valued) {
            expect(r.status, label).toBe('success')
            const actual = {
              status: valued.status,
              comparableCount: valued.comps.length,
              minimumRequired: TUNING.minComps,
              range: { low: valued.low, high: valued.high },
              indicatedValue: valued.indicatedValue,
              assessedValue: valued.assessedValue,
              position,
              assessedMinusHigh: valued.assessedValue - valued.high,
              aboveRangeBy,
            }
            expect(matches(actual, data), `${label}: ${JSON.stringify(actual)}`).toBe(true)
          } else if (v.status === 'insufficient-sales') {
            expect([r.status, r.reason], label).toEqual(['insufficient-evidence', 'too-few-comparables'])
            expect([r.found, r.needed], label).toEqual([v.found, v.needed])
            expect(matches({ status: v.status, found: v.found, minimumRequired: v.needed, windowMonths: v.windowMonths }, data), label).toBe(true)
          }
        } else if (r.tool === 'checkRecord') {
          expect(checkIds, label).toEqual(ev?.checkIds)
        } else if (r.tool === 'exemptionLeads') {
          const want = ev?.residentialLead as Json
          expect(lead?.status, label).toBe(want.status)
          expect(want.basis, label).toBe(occupies ? 'record-and-homeowner-statement' : 'record')
        } else if (r.tool === 'nextFilingDeadline') {
          expect({ fiscalYear: next.fiscalYear, date: toISO(next.date) }, label).toEqual({ fiscalYear: ev?.fiscalYear, date: ev?.date })
        }
      }

      // Every expected claim's values equal what Donna computes for this parcel.
      for (const spec of (c.expectedClaims as Json[]) ?? []) {
        const label = `${c.id} claim ${spec.type}`
        const amount = (x: unknown) => (x as Json).amount
        switch (spec.type) {
          case 'assessed-value':
            expect([amount(spec.value), spec.valuationDate], label).toEqual([subject.tv, local.vintage.valuationDate])
            break
          case 'estimated-value-range':
            expect(valued, label).not.toBeNull()
            expect([amount(spec.low), amount(spec.high), spec.comparableCount, spec.valuationDate], label).toEqual([valued!.low, valued!.high, valued!.comps.length, local.vintage.valuationDate])
            break
          case 'assessment-position':
            expect([spec.analysis, spec.position], label).toEqual(['sales', position])
            break
          case 'difference-above-range':
            expect(aboveRangeBy, `${label}: only when above the range`).toBeGreaterThan(0)
            expect(amount(spec.value), label).toBe(aboveRangeBy)
            break
          case 'comparable-count':
            expect((spec.value as Json).count, label).toBe(valued?.comps.length)
            break
          case 'insufficient-evidence':
            expect(spec.subject, label).toBe('sales-valuation')
            expect(v.status, label).toBe('insufficient-sales')
            if (v.status === 'insufficient-sales') expect([spec.found, spec.needed], label).toEqual([v.found, v.needed])
            break
          case 'record-discrepancy':
            expect(checkIds, label).toContain(spec.checkId)
            break
          case 'exemption-lead':
            expect([spec.leadId, spec.status], label).toEqual(['residential', lead?.status])
            break
          case 'filing-deadline':
            expect([spec.fiscalYear, spec.date, spec.timing], label).toEqual([next.fiscalYear, toISO(next.date), 'upcoming'])
            break
          case 'recorded-attribute': {
            const attr = spec.attribute as Json
            expect(attr.field, label).toBe('floor-area')
            expect([amount(attr.value), attr.areaSource], label).toEqual([subject.la, subject.areaSrc])
            break
          }
          case 'homeowner-statement':
            expect(statements.map((s) => s.topic), label).toContain(spec.topic)
            break
          default:
            throw new Error(`${label}: no truth check for this claim type`)
        }
      }
    }
  })
})
