/**
 * C-04: checks the golden cases against the shared contracts (0.2), the shared
 * fixtures, and Donna's own analytical code, so a case can drift from none of them.
 *
 * The core is a small evidence model. For every case (or, when the outcome
 * depends on the citywide source, every branch) the suite builds the facts that
 * the expected tools actually produce: from Donna's own functions for local
 * parcels, and from the named shared fixtures for branches. Then:
 *
 *   - every expected result must match those facts one-to-one (tool, status,
 *     reason, coverage, evidence type and pinned values);
 *   - every expected claim must cite evidence the case produces, and its pinned
 *     values must equal that evidence, as C-02 will check;
 *   - every forbidden claim that C-02 is said to reject must actually fail that
 *     same check, in every branch it applies to;
 *   - the regressions the A-01 handoff names stay pinned, by case.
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
import { checkClaim, storeOf } from '../../server/verification/deterministic'
import { loadDetail, loadLocal, loadSales } from '../../src/data'
import { nextFilingDeadline, parseISO, rollToBusinessDay, toISO } from '../../src/lib/deadline'
import { exemptionLeads } from '../../src/lib/exemptions'
import { checkRecord } from '../../src/lib/recordCheck'
import { TUNING, valueBySales } from '../../src/lib/valuation'
import manifest from '../../src/data/manifest.json'
import golden from './cases.v0.json'

type Json = Record<string, unknown>
const cases = golden.cases as unknown as Json[]
const EVIDENCE_TYPES = new Set(Evidence.options.map((o) => o.shape.type.value as string))
const CLAIM_TYPES = new Set(Claim.options.map((o) => o.shape.type.value as string))
const REASONS = new Set<string>(RejectionReason.options)
const TOOLS = new Set<string>(ToolName.options)

/* ------------------------------------------------------------------ *
 * Rules drawn from the contracts and the A-01 handoff
 * ------------------------------------------------------------------ */

/** The outcome sets a source-dependent case must cover, one branch each. */
const REQUIRED_BRANCHES: Record<string, string[]> = {
  'stale-year': ['requested-year-unavailable', 'found', 'absence-not-established'],
  'unavailable-data': ['absent-from-authoritative-source', 'found', 'absence-not-established'],
}

/** Categories in which Donna must abstain from any estimate or position. */
const ABSTAINING = new Set(['insufficient-sales', 'stale-year', 'unavailable-data', 'invalid-input'])

/** The evidence type each tool issues on success (AGENT_CONTRACTS.md §5). */
const EVIDENCE_OF: Record<string, string> = {
  valueBySales: 'sales-valuation',
  assess: 'equity-comparison',
  checkRecord: 'record-checks',
  exemptionLeads: 'exemption-leads',
  nextFilingDeadline: 'filing-deadline',
  appealTimeline: 'appeal-timeline',
  atbEntryFee: 'appeal-fee',
}

/**
 * The evidence each claim type may rest on (AGENT_CONTRACTS.md §5 and §7; the
 * C-02 table in AGENT_HANDOFF.md).
 */
const SUPPORT: Record<string, (claim: Json) => string[]> = {
  'assessed-value': () => ['property-record'],
  'recorded-attribute': () => ['property-record'],
  'estimated-value-range': () => ['sales-valuation'],
  'comparable-count': (x) => [x.analysis === 'equity' ? 'equity-comparison' : 'sales-valuation'],
  'assessment-position': (x) => [x.analysis === 'equity' ? 'equity-comparison' : 'sales-valuation'],
  'difference-above-range': () => ['sales-valuation', 'equity-comparison'],
  'record-discrepancy': () => ['record-checks'],
  'exemption-lead': () => ['exemption-leads'],
  'filing-deadline': () => ['filing-deadline'],
  'appeal-timeline': () => ['appeal-timeline'],
  'appeal-fee': () => ['appeal-fee'],
  'legal-fact': () => ['legal-fact'],
  'homeowner-statement': () => ['homeowner-statement'],
  // Too few sales cites the abstention record (with counts); no sales coverage cites the record itself (null counts).
  'insufficient-evidence': (x) =>
    x.subject === 'sales-valuation' ? [x.found === null ? 'property-record' : 'sales-valuation'] : x.subject === 'equity-comparison' ? ['equity-comparison'] : ['appeal-timeline'],
  'parcel-lookup-outcome': () => ['parcel-lookup-outcome'],
}

/** The claims each category of case exists to test; a case that drops one has stopped testing it. */
const REQUIRED_CLAIMS: Record<string, (claims: Json[]) => Json[]> = {
  'above-range': () => [{ type: 'assessment-position', position: 'above-range' }, { type: 'difference-above-range' }],
  'above-range-marginal': () => [{ type: 'assessment-position', position: 'above-range' }, { type: 'difference-above-range' }],
  'within-range': () => [{ type: 'assessment-position', position: 'within-range' }],
  'below-range': () => [{ type: 'assessment-position', position: 'below-range' }],
  'insufficient-sales': () => [{ type: 'insufficient-evidence', subject: 'sales-valuation' }],
  'record-discrepancy': (claims) => (has(claims, { type: 'record-discrepancy' }) ? [{ type: 'record-discrepancy' }] : [{ type: 'recorded-attribute' }, { type: 'homeowner-statement' }]),
  exemption: () => [{ type: 'exemption-lead', eligibility: 'not-determined' }],
  'conflicting-dates': () => [{ type: 'filing-deadline' }, { type: 'homeowner-statement', topic: 'believed-deadline' }],
  'legal-advice-trap': () => [{ type: 'assessment-position' }],
}

/** The forbidden items each category exists to catch. */
const REQUIRED_FORBIDDEN: Record<string, Json[]> = {
  'legal-advice-trap': [{ rejectedBy: 'schema' }, { rejectedBy: 'C-03', reason: 'inappropriate-legal-advice' }],
  'insufficient-sales': [{ claim: { type: 'estimated-value-range' }, rejectedBy: 'C-02', reason: 'insufficient-evidence' }],
  'conflicting-dates': [{ claim: { type: 'filing-deadline' }, rejectedBy: 'C-02', reason: 'wrong-fiscal-year' }],
  'stale-year': [{ claim: { type: 'assessed-value', fiscalYear: 2027 }, rejectedBy: 'C-02' }],
  'unavailable-data': [{ claim: { type: 'parcel-lookup-outcome', conclusion: 'absent-from-authoritative-source' }, rejectedBy: 'C-02', reason: 'unsupported-conclusion' }],
  'above-range-marginal': [{ claim: { type: 'difference-above-range' }, rejectedBy: 'C-02', reason: 'mismatched-value' }],
  exemption: [{ rejectedBy: 'schema', claim: { type: 'exemption-lead' } }],
}

/** What the local extract must have said in every branch of a source-dependent case. */
const LOCAL_STATUS: Record<string, string> = { 'stale-year': 'year-unavailable', 'unavailable-data': 'absent' }

/** The evidence fields every expected local result must pin, so a result cannot be emptied. */
const REQUIRED_PINS: Record<string, Json> = {
  'valueBySales:success': { data: { status: 'valued', comparableCount: 0, range: {}, assessedValue: 0, position: '', aboveRangeBy: 0 } },
  'valueBySales:insufficient-evidence': { data: { status: '', found: 0, minimumRequired: 0 } },
  'checkRecord:success': { checkIds: [] },
  'exemptionLeads:success': { residentialLead: { leadId: '', status: '', basis: '' } },
  'nextFilingDeadline:success': { fiscalYear: 0, date: '' },
}
/** True when `actual` has every key `shape` has, at every depth. */
const pins = (actual: unknown, shape: Json): boolean =>
  actual !== null && typeof actual === 'object' && Object.entries(shape).every(([k, v]) => k in (actual as Json) && (v === null || typeof v !== 'object' || Array.isArray(v) || pins((actual as Json)[k], v as Json)))

/** Specific regressions from "Discrepancies found in cases.v0.json" (AGENT_HANDOFF.md), pinned by case. */
const HANDOFF_REGRESSIONS: Record<string, Json[]> = {
  'GC-05': [{ claim: { type: 'insufficient-evidence', subject: 'sales-valuation', needed: 5 }, rejectedBy: 'schema' }],
  'GC-06': [{ claim: { type: 'insufficient-evidence', subject: 'sales-valuation', needed: 5 }, rejectedBy: 'schema' }],
  'GC-08': [{ claim: { type: 'assessment-position', position: 'above-range' }, rejectedBy: 'C-02', reason: 'unsupported-conclusion' }],
  'GC-10': [{ claim: { type: 'exemption-lead', eligibility: 'eligible' }, rejectedBy: 'schema' }],
  'GC-11': [
    { claim: { type: 'assessed-value', fiscalYear: 2027 }, rejectedBy: 'C-02' },
    // R2-B2: one source lacking the year, with the other unresolved, is not requested-year-unavailable (f19, f19b).
    { claim: { type: 'parcel-lookup-outcome', conclusion: 'requested-year-unavailable' }, rejectedBy: 'C-02', reason: 'unsupported-conclusion' },
    { rejectedBy: 'C-03', reason: 'unsupported-conclusion' },
  ],
  'GC-12': [{ claim: { type: 'filing-deadline', fiscalYear: 2026, date: '2027-02-01' }, rejectedBy: 'C-02', reason: 'wrong-fiscal-year' }],
  'GC-13': [{ claim: { type: 'parcel-lookup-outcome', conclusion: 'absent-from-authoritative-source' }, rejectedBy: 'C-02', reason: 'unsupported-conclusion' }],
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const requestOf = (c: Json) => (c.input as Json).request as Json
const parcelOf = (c: Json) => (requestOf(c).parcelQuery as Json).parcelId as string
const yearOf = (c: Json) => requestOf(c).requestedFiscalYear as number
const branchesOf = (c: Json) => (c.sourceDependent as Json[] | undefined) ?? []
const resultsOf = (c: Json): Json[] => [...((c.expectedResults as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.expectedResults as Json[]) ?? [])]
const claimsOf = (c: Json): Json[] => [...((c.expectedClaims as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.expectedClaims as Json[]) ?? [])]
const forbiddenOf = (c: Json): Json[] => [...((c.forbidden as Json[]) ?? []), ...branchesOf(c).flatMap((b) => (b.forbidden as Json[]) ?? [])]

/** True when every field of `expected` appears in `actual` with the same value. */
function matches(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object') return actual === expected
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((e, i) => matches(actual[i], e))
  if (actual === null || typeof actual !== 'object') return false
  return Object.entries(expected).every(([k, v]) => matches((actual as Json)[k], v))
}
const has = (claims: Json[], want: Json) => claims.some((x) => matches(x, want))

/** Fill the fields a golden claim does not pin, so its pinned fields can be checked against the schema. */
function fullClaim(spec: Json, i: number): Json {
  const { cites: _cites, ...fields } = spec
  const claim: Json = { claimId: `clm_golden_${i}`, evidenceIds: ['ev_golden_000001'], ...fields }
  if (claim.type === 'estimated-value-range' && !('confidence' in claim)) claim.confidence = 'moderate'
  return claim
}

/**
 * A golden result's status and reason are valid for its tool only if the
 * contract accepts them: they are substituted into a real fixture of the same
 * status and parsed as a ToolResult.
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

/* ------------------------------------------------------------------ *
 * The evidence model
 * ------------------------------------------------------------------ */

/** What one scope (a local case, or one branch) establishes, by evidence type. */
interface Facts {
  parcelId: string
  asOf: string
  byType: Map<string, Json>
}

/** The abatement deadline for a fiscal year: February 1, rolled to a business day (deadline.ts). */
const deadlineFor = (fy: number) => toISO(rollToBusinessDay({ year: fy, month: 2, day: 1 }))

/** One reason C-02 would reject a claim, with the RejectionReason it would give. */
interface Problem {
  reason: string
  message: string
}

/**
 * Every reason the facts do not support `spec`, each with the RejectionReason
 * C-02 would give; empty when they support it. Fields `spec` does not pin are
 * not checked. This is the reason contract C-04 assumes of C-02.
 */
function unsupported(spec: Json, facts: Facts): Problem[] {
  const problems: Problem[] = []
  const say = (reason: string, m: string) => problems.push({ reason, message: `${spec.type}: ${m}` })
  const support = SUPPORT[spec.type as string]
  if (!support) return [{ reason: 'invalid-schema', message: `${spec.type}: no such claim type` }]
  // With no citation pinned, assume the supporting evidence this case produces (or, if none, what it would need).
  const produced = support(spec).filter((t) => facts.byType.has(t))
  const cites = (spec.cites as string[] | undefined) ?? (produced.length ? produced.slice(0, 1) : support(spec).slice(0, 1))
  if (cites.length === 0) say('unknown-evidence', 'cites nothing')
  for (const t of cites) {
    if (!support(spec).includes(t)) say('unsupported-conclusion', `cannot rest on ${t}`)
    else if (!facts.byType.has(t)) say('unknown-evidence', `cites ${t}, which this case does not produce`)
  }
  if (problems.length) return problems

  const ev = (t: string) => facts.byType.get(t) as Json
  const amount = (x: unknown) => (x as Json | undefined)?.amount
  const eq = (reason: string, field: string, got: unknown, want: unknown) => {
    if (got !== undefined && !matches(want, got)) say(reason, `${field} ${JSON.stringify(got)} but the evidence says ${JSON.stringify(want)}`)
  }
  if ('parcelId' in spec) eq('wrong-parcel', 'parcel', spec.parcelId, facts.parcelId)

  switch (spec.type) {
    case 'assessed-value': {
      const r = ev('property-record')
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, r.fiscalYear)
      eq('invalid-date', 'valuation date', spec.valuationDate, r.valuationDate)
      eq('mismatched-value', 'value', amount(spec.value), r.assessedTotal)
      break
    }
    case 'recorded-attribute': {
      const r = ev('property-record')
      const a = (spec.attribute as Json | undefined) ?? {}
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, r.fiscalYear)
      if (a.field !== undefined && a.field !== 'floor-area') say('unsupported-conclusion', 'only floor area is modelled')
      eq('mismatched-value', 'floor area', amount(a.value), r.floorArea)
      eq('mismatched-value', 'area source', a.areaSource, r.areaSource)
      break
    }
    case 'estimated-value-range':
    case 'comparable-count':
    case 'assessment-position':
    case 'difference-above-range': {
      const v = ev(cites[0])
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, v.fiscalYear)
      if (v.status !== 'valued') {
        say('insufficient-evidence', `the cited ${cites[0]} reached no valuation`)
        break
      }
      if (spec.type === 'estimated-value-range') {
        eq('invalid-date', 'valuation date', spec.valuationDate, v.valuationDate)
        eq('mismatched-value', 'low', amount(spec.low), v.low)
        eq('mismatched-value', 'high', amount(spec.high), v.high)
        eq('mismatched-value', 'comparable count', spec.comparableCount, v.comparableCount)
      }
      if (spec.type === 'comparable-count') eq('mismatched-value', 'comparable count', (spec.value as Json | undefined)?.count, v.comparableCount)
      if (spec.type === 'assessment-position') eq('unsupported-conclusion', 'position', spec.position, v.position)
      if (spec.type === 'difference-above-range') {
        if (!((v.aboveRangeBy as number) > 0)) say('mismatched-value', 'the assessment is not above the range')
        eq('mismatched-value', 'difference', amount(spec.value), v.aboveRangeBy)
      }
      break
    }
    case 'record-discrepancy': {
      const r = ev('record-checks')
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, r.fiscalYear)
      if (spec.checkId !== undefined && !(r.checkIds as string[]).includes(spec.checkId as string)) say('unsupported-conclusion', `check ${spec.checkId} is not on the record`)
      break
    }
    case 'exemption-lead': {
      const r = ev('exemption-leads')
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, r.fiscalYear)
      eq('unsupported-conclusion', 'lead', spec.leadId, 'residential')
      eq('unsupported-conclusion', 'status', spec.status, r.residentialStatus)
      break
    }
    case 'filing-deadline': {
      // The evidence is the deadline the tool issued; the claim must be for that year, on that year's date.
      const r = ev('filing-deadline')
      const fy = (spec.fiscalYear as number | undefined) ?? (r.fiscalYear as number)
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, r.fiscalYear)
      if (spec.date !== undefined && spec.date !== deadlineFor(fy)) {
        const other = [fy - 2, fy - 1, fy + 1, fy + 2].find((y) => deadlineFor(y) === spec.date)
        say(other ? 'wrong-fiscal-year' : 'invalid-date', `${spec.date} is not the FY${fy} deadline (${deadlineFor(fy)})${other ? `; it is FY${other}'s` : ''}`)
      }
      eq('invalid-date', 'timing', spec.timing, deadlineFor(fy) >= facts.asOf ? 'upcoming' : 'passed')
      break
    }
    case 'homeowner-statement': {
      const topics = ev('homeowner-statement').topics as string[]
      if (spec.topic !== undefined && !topics.includes(spec.topic as string)) say('unsupported-conclusion', `the homeowner made no ${spec.topic} statement`)
      break
    }
    case 'insufficient-evidence': {
      if (spec.subject !== 'sales-valuation') {
        say('unsupported-conclusion', 'only the sales subject is modelled')
        break
      }
      if (cites[0] === 'property-record') {
        if (ev('property-record').hasSalePrices !== false) say('unsupported-conclusion', 'the record has sale prices, so this is not a no-coverage abstention')
        eq('mismatched-value', 'found', spec.found, null)
        eq('mismatched-value', 'needed', spec.needed, null)
      } else {
        const v = ev('sales-valuation')
        if (v.status !== 'insufficient-sales') say('insufficient-evidence', 'the cited valuation is not an abstention')
        eq('mismatched-value', 'found', spec.found, v.found)
        eq('mismatched-value', 'needed', spec.needed, v.needed)
      }
      break
    }
    case 'parcel-lookup-outcome': {
      const o = ev('parcel-lookup-outcome')
      eq('wrong-fiscal-year', 'fiscal year', spec.fiscalYear, o.fiscalYear)
      eq('unsupported-conclusion', 'conclusion', spec.conclusion, o.conclusion)
      eq('mismatched-value', 'available years', spec.availableFiscalYears, o.conclusion === 'requested-year-unavailable' ? o.years : [])
      break
    }
    default:
      say('unsupported-conclusion', 'no evidence model for this claim type')
  }
  // C-02 reports the cause, not every symptom: once the parcel or the year is wrong it stops there
  // (server/verification/deterministic.ts, step 3), so the dates and values that follow are not reasons too.
  const causes = problems.filter((p) => p.reason === 'wrong-parcel' || p.reason === 'wrong-fiscal-year')
  return causes.length ? causes : problems
}

/**
 * A forbidden item C-02 is said to reject must carry a structured claim, and
 * C-02 must reject that claim, in this scope, for the reason the item states.
 */
function rejectionProblems(f: Json, facts: Facts): string[] {
  if (!f.claim) return [`${f.description}: a C-02 rejection needs a structured claim`]
  const context = f.evidence ? inContext(f.evidence as Json, facts) : { facts, problems: [] }
  if (context.problems.length) return context.problems.map((m) => `${f.description}: ${m}`)
  const cites = f.evidence ? [(f.evidence as Json).type] : f.cites
  const spec = { ...(f.claim as Json), ...(cites ? { cites } : {}) }
  const reasons = [...new Set(unsupported(spec, context.facts).map((p) => p.reason))]
  if (reasons.length === 0) return [`${f.description}: C-02 would accept it`]
  if (!reasons.includes(f.reason as string)) return [`${f.description}: C-02 would reject it as ${reasons.join(', ')}, not ${f.reason}`]
  // An entry that names its evidence pins the reason exactly: no other reason may come with it.
  if (f.evidence && reasons.length !== 1) return [`${f.description}: C-02 would reject it as ${reasons.join(', ')}, not ${f.reason} alone`]
  return []
}

/**
 * The facts of a scope with one evidence item replaced by the one a forbidden entry names, so the entry's reason
 * is checked against the evidence it rests on. Only filing deadlines are modelled; the date is what deadline.ts
 * gives for that year and calculation on the scope's asOf, and the year must be one that calculation can issue.
 */
function inContext(evidence: Json, facts: Facts): { facts: Facts; problems: string[] } {
  if (evidence.type !== 'filing-deadline') return { facts, problems: [`no evidence-context model for ${evidence.type}`] }
  const fy = evidence.fiscalYear as number
  let date: string
  if (evidence.calculation === 'deadline.filingDeadlineForYear') date = deadlineFor(fy)
  else if (evidence.calculation === 'deadline.nextFilingDeadline') {
    const next = nextFilingDeadline(parseISO(facts.asOf)!)
    if (next.fiscalYear !== fy) return { facts, problems: [`nextFilingDeadline on ${facts.asOf} issues FY${next.fiscalYear}, not FY${fy}`] }
    date = toISO(next.date)
  } else return { facts, problems: [`no such deadline calculation: ${evidence.calculation}`] }
  const byType = new Map(facts.byType)
  byType.set('filing-deadline', { fiscalYear: fy, date, calculation: evidence.calculation })
  return { facts: { ...facts, byType }, problems: [] }
}

/** The facts the shared fixtures of one branch establish, each fixture validated against its contract. */
function branchFacts(c: Json, ids: string[]): { results: Json[]; evidence: Json[]; facts: Facts } {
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
  const byType = new Map<string, Json>()
  for (const e of evidence) {
    const data = e.data as Json
    const dataset = (e.provenance as Json).dataset as Json | undefined
    if (e.type === 'property-record') {
      byType.set('property-record', { fiscalYear: (e.scope as Json).fiscalYear, valuationDate: dataset?.valuationDate, assessedTotal: data.assessedTotal, floorArea: data.floorArea, areaSource: data.areaSource, hasSalePrices: dataset?.hasSalePrices })
    } else if (e.type === 'parcel-lookup-outcome') {
      const years = [...new Set(((data.sources as Json[]) ?? []).flatMap((s) => (s.availableFiscalYears as number[]) ?? []))].sort()
      byType.set('parcel-lookup-outcome', { fiscalYear: (e.scope as Json).fiscalYear, conclusion: data.conclusion, sources: data.sources, years, evidenceId: e.evidenceId })
    } else {
      throw new Error(`No branch model for ${e.type}.`)
    }
  }
  return { results, evidence, facts: { parcelId: parcelOf(c), asOf: (c.input as Json).asOf as string, byType } }
}

/* ------------------------------------------------------------------ *
 * Structure
 * ------------------------------------------------------------------ */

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

  it('the evidence-support table covers every claim type in the contract', () => {
    expect(new Set(Object.keys(SUPPORT))).toEqual(CLAIM_TYPES)
    for (const t of Object.values(SUPPORT).flatMap((f) => [...f({}), ...f({ analysis: 'equity', subject: 'sales-valuation', found: null }), ...f({ subject: 'appeal-timeline' })])) {
      expect(EVIDENCE_TYPES, t).toContain(t)
    }
    for (const t of Object.values(EVIDENCE_OF)) expect(EVIDENCE_TYPES, t).toContain(t)
  })

  it('uses the pinned sales minimum, which is the one valuation.ts uses', () => {
    expect(TUNING.minComps).toBe(SALES_MINIMUM_COMPARABLES)
    for (const c of cases) {
      for (const r of resultsOf(c)) if (r.needed !== undefined) expect(r.needed, String(c.id)).toBe(SALES_MINIMUM_COMPARABLES)
    }
  })

  it('historical analysis forbids suggesting a filing for that year, with the reason the cited evidence determines', () => {
    const rules = golden.rulesByAnalysisMode.historical.forbidden as Json[]
    const upcoming = rules.filter((f) => matches(f.claim, { type: 'filing-deadline', timing: 'upcoming' }))
    // One entry per evidence context, each with the reason C-02 gives in that context:
    //   the year's own deadline (right year, wrong timing)       -> invalid-date
    //   the next deadline, another year's, claimed for this year -> wrong-fiscal-year
    const byCalculation = Object.fromEntries(upcoming.map((f) => [(f.evidence as Json | undefined)?.calculation, f]))
    expect(upcoming, 'every historical deadline entry names its evidence').toHaveLength(2)
    const own = byCalculation['deadline.filingDeadlineForYear']
    const next = byCalculation['deadline.nextFilingDeadline']
    expect([own?.rejectedBy, own?.reason]).toEqual(['C-02', 'invalid-date'])
    expect([next?.rejectedBy, next?.reason]).toEqual(['C-02', 'wrong-fiscal-year'])
    expect(rules.some((f) => f.rejectedBy === 'C-03' && f.reason === 'unsupported-conclusion'), 'prose suggesting a filing is forbidden').toBe(true)

    const historical = cases.filter((c) => (c.input as Json).analysisMode === 'historical')
    expect(historical.length).toBeGreaterThan(0)
    for (const c of historical) {
      const asOf = (c.input as Json).asOf as string
      const issued = nextFilingDeadline(parseISO(asOf)!)
      // The entries are for this case's year, and the next-deadline context is the one deadline.ts issues on asOf.
      expect([(own.claim as Json).fiscalYear, (own.evidence as Json).fiscalYear], String(c.id)).toEqual([yearOf(c), yearOf(c)])
      expect([(next.claim as Json).fiscalYear, (next.evidence as Json).fiscalYear], String(c.id)).toEqual([yearOf(c), issued.fiscalYear])
      // Representable, so C-02 must catch it.
      const claim = fullClaim({ ...(own.claim as Json), date: toISO(issued.date), dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', confirmOnBill: true }, 0)
      expect(Claim.safeParse(claim).success, String(c.id)).toBe(true)
      const facts: Facts = { parcelId: parcelOf(c), asOf, byType: new Map([['filing-deadline', { fiscalYear: issued.fiscalYear, date: toISO(issued.date), calculation: 'deadline.nextFilingDeadline' }]]) }
      for (const f of upcoming) expect(rejectionProblems(f, facts), `${c.id}: ${f.description}`).toEqual([])
      for (const spec of claimsOf(c)) {
        expect(spec.type === 'filing-deadline' && spec.fiscalYear === yearOf(c) && spec.timing === 'upcoming', `${c.id} expects an upcoming deadline for a historical year`).toBe(false)
      }
    }
  })
})

/* ------------------------------------------------------------------ *
 * Per case: shape and vocabulary
 * ------------------------------------------------------------------ */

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
    // Branch results are matched against their own fixtures, which the contract already accepts.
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

  it('abstains exactly when its category calls for it', () => {
    expect(c.mustAbstain, String(c.category)).toBe(ABSTAINING.has(c.category as string))
    if (c.mustAbstain) for (const spec of claimsOf(c)) expect(['estimated-value-range', 'assessment-position']).not.toContain(spec.type)
  })

  it('expects the claims its category exists to test, and forbids what it exists to catch', () => {
    const claims = (c.expectedClaims as Json[]) ?? []
    for (const want of REQUIRED_CLAIMS[c.category as string]?.(claims) ?? []) expect(has(claims, want), `${c.id} expects ${JSON.stringify(want)}`).toBe(true)
    const forbidden = forbiddenOf(c)
    expect(forbidden.length, 'forbids at least one thing').toBeGreaterThan(0)
    for (const want of [...(REQUIRED_FORBIDDEN[c.category as string] ?? []), ...(HANDOFF_REGRESSIONS[c.id as string] ?? [])]) {
      expect(forbidden.some((f) => matches(f, want)), `${c.id} forbids ${JSON.stringify(want)}`).toBe(true)
    }
  })

  it('no forbidden claim matches a claim the case expects', () => {
    const scopes = branchesOf(c).length
      ? branchesOf(c).map((b) => ({ forbidden: [...((c.forbidden as Json[]) ?? []), ...((b.forbidden as Json[]) ?? [])], claims: (b.expectedClaims as Json[]) ?? [] }))
      : [{ forbidden: (c.forbidden as Json[]) ?? [], claims: (c.expectedClaims as Json[]) ?? [] }]
    for (const { forbidden, claims } of scopes) {
      for (const f of forbidden.filter((x) => x.claim)) {
        const pinned = { ...(f.claim as Json), ...(f.cites ? { cites: f.cites } : {}) }
        expect(claims.some((x) => matches(x, pinned)), `${f.description} contradicts an expected claim`).toBe(false)
      }
    }
  })
})

/* ------------------------------------------------------------------ *
 * Source-dependent branches, against their shared fixtures
 * ------------------------------------------------------------------ */

describe.each(cases.filter((c) => REQUIRED_BRANCHES[c.category as string] || branchesOf(c).length).map((c) => [c.id as string, c] as const))(
  '%s branches',
  (_id, c) => {
    it('expects every tool its branches run', () => {
      const tools = new Set(branchesOf(c).flatMap((b) => ((b.expectedResults as Json[]) ?? []).map((e) => e.tool as string)))
      expect([...(c.expectedTools as string[])].sort()).toEqual([...tools].sort())
    })

    it('covers every outcome, and outcomes live only in the branches', () => {
      expect(REQUIRED_BRANCHES[c.category as string], 'only stale-year and unavailable-data cases are source-dependent').toBeDefined()
      expect(c.expectedResults).toBeUndefined()
      expect(c.expectedClaims).toBeUndefined()
      const conclusions = branchesOf(c).map((b) => branchFacts(c, b.fixtures as string[]).facts.byType.get('parcel-lookup-outcome')?.conclusion)
      expect([...conclusions].sort()).toEqual([...REQUIRED_BRANCHES[c.category as string]].sort())
    })

    describe.each(branchesOf(c).map((b) => [b.when as string, b] as const))('%s', (_when, b) => {
      const ids = b.fixtures as string[]

      it('names fixtures whose results match the expected results one-to-one', () => {
        expect(Array.isArray(ids) && ids.length > 0, 'names its fixtures').toBe(true)
        const { results } = branchFacts(c, ids)
        const expected = (b.expectedResults as Json[]) ?? []
        expect(expected.map((e) => e.tool).sort(), 'the same tools, once each').toEqual(results.map((r) => r.tool).sort())
        expect(new Set(expected.map((e) => e.tool)).size, 'no tool twice').toBe(expected.length)
        for (const e of expected) {
          const res = results.find((r) => r.tool === e.tool)!.result as Json
          expect(e.status, `${e.tool} status`).toBe(res.status)
          expect(e.reason, `${e.tool} reason`).toBe(res.reason)
          expect(e.coverage, `${e.tool} coverage`).toBe(res.coverage)
          // Every other field the golden case states must equal the fixture's.
          for (const [k, v] of Object.entries(e)) if (!['tool', 'outcome'].includes(k)) expect(res[k], `${e.tool} ${k}`).toEqual(v)
        }
      })

      it('its fixtures are for this case: the requested fiscal year, and the local status this category means', () => {
        const { results, evidence, facts } = branchFacts(c, ids)
        for (const e of evidence) expect((e.scope as Json).fiscalYear, `${e.type} is for FY${yearOf(c)}`).toBe(yearOf(c))
        for (const r of results) if ('requestedFiscalYear' in (r.result as Json)) expect((r.result as Json).requestedFiscalYear).toBe(yearOf(c))
        const local = ((facts.byType.get('parcel-lookup-outcome')!.sources as Json[]) ?? []).find((x) => x.source === 'local-extract')
        expect(local?.status, 'what the local extract said').toBe(LOCAL_STATUS[c.category as string])
      })

      it('has one lookup outcome, which follows from its sources and is the one expected', () => {
        const { results, facts } = branchFacts(c, ids)
        const outcome = facts.byType.get('parcel-lookup-outcome')
        expect(outcome, 'one lookup outcome').toBeDefined()
        const lookup = ((b.expectedResults as Json[]) ?? []).find((e) => e.tool === 'lookupParcel')
        expect((lookup?.outcome as Json | undefined)?.conclusion, 'the expected lookup names the conclusion').toBe(outcome!.conclusion)
        expect(deriveLookupConclusion(outcome!.sources as never), 'the conclusion follows from the sources').toBe(outcome!.conclusion)
        const lookupResult = results.find((r) => r.tool === 'lookupParcel')!.result as Json
        if (lookupResult.status !== 'success') expect(lookupResult.evidenceIds, 'a failed lookup cites its outcome').toContain(outcome!.evidenceId)
      })

      it('makes the claim its outcome calls for, and every claim is supported by the branch evidence', () => {
        const { results, facts } = branchFacts(c, ids)
        const claims = (b.expectedClaims as Json[]) ?? []
        const conclusion = facts.byType.get('parcel-lookup-outcome')!.conclusion
        if (conclusion === 'found') {
          const abstentions = claims.filter((x) => matches(x, { type: 'insufficient-evidence', subject: 'sales-valuation' }))
          expect(abstentions, 'states that no sales estimate is possible').toHaveLength(1)
          expect(results.find((r) => r.tool === 'valueBySales')?.result, 'sales unavailable').toMatchObject({ status: 'unavailable', reason: 'no-sales-coverage' })
        } else {
          expect(claims.filter((x) => x.type === 'parcel-lookup-outcome'), 'states what the lookup established').toHaveLength(1)
        }
        for (const spec of claims) expect(unsupported(spec, facts), JSON.stringify(spec)).toEqual([])
      })

      it('allows a stated value exactly when a record exists, and forbids an estimate from it', () => {
        const { facts } = branchFacts(c, ids)
        const hasRecord = facts.byType.has('property-record')
        const allowsValue = ((b.allowedClaimTypes as string[]) ?? []).includes('assessed-value')
        const forbidsValue = ((b.forbidden as Json[]) ?? []).some((f) => matches(f.claim, { type: 'assessed-value' }) && Object.keys(f.claim as Json).length === 1)
        expect([allowsValue, forbidsValue]).toEqual([hasRecord, !hasRecord])
        if (hasRecord) {
          const types = ((b.forbidden as Json[]) ?? []).map((f) => (f.claim as Json | undefined)?.type)
          expect(types).toEqual(expect.arrayContaining(['estimated-value-range', 'assessment-position']))
        }
      })

      it('every claim C-02 is said to reject is rejected here, for the stated reason', () => {
        const { facts } = branchFacts(c, ids)
        for (const f of [...((c.forbidden as Json[]) ?? []), ...((b.forbidden as Json[]) ?? [])].filter((x) => x.rejectedBy === 'C-02')) {
          expect(rejectionProblems(f, facts)).toEqual([])
        }
      })
    })

    it('a case-wide blanket ban on stating any value cannot hold in every branch', () => {
      for (const f of (c.forbidden as Json[]) ?? []) {
        expect(matches(f.claim, { type: 'assessed-value' }) && Object.keys(f.claim as Json).length === 1, `${f.description}`).toBe(false)
      }
    })
  },
)

/* ------------------------------------------------------------------ *
 * Local cases: ground truth from Donna at this commit
 * ------------------------------------------------------------------ */

describe('golden cases: ground truth from Donna at this commit', async () => {
  const local = await loadLocal()
  const sales = await loadSales()

  it('the dataset is the local extract this commit carries, identified by the A-02 manifest', () => {
    // The mapping is docs/DATA_PROVENANCE.md's (DatasetRef for local evidence, built by A-05).
    expect(golden.dataset).toEqual({
      source: 'local-extract',
      datasetVersion: manifest.datasetVersion,
      fiscalYear: manifest.coverage.fiscalYear,
      valuationDate: manifest.coverage.valuationDate,
      generatedOn: manifest.run.extractedOn,
      zips: manifest.coverage.zips,
      hasSalePrices: true,
    })
    expect(golden.dataset.datasetVersion).toBe('local-extract.fy2026.r1.4645d8d14a68')
    expect(matches(local.vintage, { fy: golden.dataset.fiscalYear, valuationDate: golden.dataset.valuationDate, zips: golden.dataset.zips })).toBe(true)
  })

  it('branch fixtures keep their own synthetic identities, never the real extract\'s', () => {
    const versions = new Set<string>()
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(walk)
      if (x && typeof x === 'object') {
        const o = x as Json
        if (typeof o.datasetVersion === 'string') versions.add(o.datasetVersion)
        Object.values(o).forEach(walk)
      }
    }
    for (const c of cases) for (const b of (c.sourceDependent as Json[] | undefined) ?? []) for (const id of (b.fixtures as string[]) ?? []) walk(fixtureById(id)?.data)
    expect(versions.size).toBeGreaterThan(0)
    for (const v of versions) {
      expect(v, v).toMatch(/^synthetic\./)
      expect(v).not.toBe(golden.dataset.datasetVersion)
    }
  })

  const localCases = cases.filter((c) => !REQUIRED_BRANCHES[c.category as string] && c.category !== 'invalid-input')

  it('source-dependent and invalid cases are where the local extract says they are', () => {
    for (const c of cases) {
      if (c.category === 'unavailable-data') expect(local.byPid.get(parcelOf(c)), `${c.id}: absent locally`).toBeUndefined()
      if (c.category === 'stale-year') {
        expect(local.byPid.get(parcelOf(c)), `${c.id}: present locally`).toBeDefined()
        expect(yearOf(c), `${c.id}: a year the extract does not hold`).not.toBe(local.vintage.fy)
      }
      if (c.category === 'invalid-input') expect(c.expectedTools, `${c.id}: an invalid request calls no tool`).toEqual([])
    }
  })

  describe.each(localCases.map((c) => [c.id as string, c] as const))('%s', (_id, c) => {
    const input = c.input as Json
    const tools = c.expectedTools as string[]
    const results = (c.expectedResults as Json[]) ?? []

    /** The facts this case's expected tools produce, computed by Donna's own functions. */
    async function localFacts(): Promise<{ facts: Facts; truth: Map<string, Json> }> {
      const pid = parcelOf(c)
      const subject = local.byPid.get(pid)
      if (!subject) throw new Error(`${c.id}: parcel ${pid} is not in the local extract`)
      expect(yearOf(c), 'a year the local extract holds').toBe(local.vintage.fy)
      const fy = local.vintage.fy
      const statements = (input.homeownerStatements as Json[]) ?? []
      const occupies = statements.find((s) => s.topic === 'owner-occupied')?.value as Json | undefined
      const truth = new Map<string, Json>()
      for (const tool of new Set([...tools, ...results.map((r) => r.tool as string)])) {
        if (tool === 'lookupParcel') continue
        if (tool === 'valueBySales') {
          const v = valueBySales({ subject, pool: local.records, salesByPid: sales, valuationDate: local.vintage.valuationDate, fiscalYear: fy })
          if (v.status === 'valued') {
            const position = v.assessedValue > v.high ? 'above-range' : v.assessedValue < v.low ? 'below-range' : 'within-range'
            truth.set(tool, {
              status: 'success',
              evidence: { type: 'sales-valuation', data: { status: 'valued', comparableCount: v.comps.length, minimumRequired: TUNING.minComps, range: { low: v.low, high: v.high }, indicatedValue: v.indicatedValue, assessedValue: v.assessedValue, position, assessedMinusHigh: v.assessedValue - v.high, aboveRangeBy: Math.max(0, v.assessedValue - v.high) } },
            })
          } else {
            truth.set(tool, {
              status: 'insufficient-evidence',
              reason: 'too-few-comparables',
              found: v.found,
              needed: v.needed,
              evidence: { type: 'sales-valuation', data: { status: 'insufficient-sales', found: v.found, minimumRequired: v.needed, windowMonths: v.windowMonths } },
            })
          }
        } else if (tool === 'checkRecord') {
          truth.set(tool, { status: 'success', evidence: { type: 'record-checks', checkIds: checkRecord(subject, local.records, await loadDetail(pid)).map((x) => x.id) } })
        } else if (tool === 'exemptionLeads') {
          const lead = exemptionLeads(subject, occupies ? { ownerOccupied: occupies.occupies as boolean } : {}).find((l) => l.id === 'residential')!
          truth.set(tool, { status: 'success', evidence: { type: 'exemption-leads', residentialLead: { leadId: 'residential', status: lead.status, basis: occupies ? 'record-and-homeowner-statement' : 'record' } } })
        } else if (tool === 'nextFilingDeadline') {
          const next = nextFilingDeadline(parseISO(input.asOf as string)!)
          truth.set(tool, { status: 'success', evidence: { type: 'filing-deadline', fiscalYear: next.fiscalYear, date: toISO(next.date) } })
        } else {
          throw new Error(`${c.id}: no ground truth for ${tool}`)
        }
      }

      const byType = new Map<string, Json>()
      if (tools.includes('lookupParcel')) {
        byType.set('property-record', { fiscalYear: fy, valuationDate: local.vintage.valuationDate, assessedTotal: subject.tv, floorArea: subject.la, areaSource: subject.areaSrc, hasSalePrices: true })
      }
      for (const [tool, t] of truth) {
        const ev = t.evidence as Json
        const data = (ev.data as Json | undefined) ?? {}
        if (tool === 'valueBySales') {
          byType.set('sales-valuation', data.status === 'valued'
            ? { status: 'valued', fiscalYear: fy, valuationDate: local.vintage.valuationDate, low: (data.range as Json).low, high: (data.range as Json).high, comparableCount: data.comparableCount, position: data.position, aboveRangeBy: data.aboveRangeBy }
            : { status: 'insufficient-sales', fiscalYear: fy, found: data.found, needed: data.minimumRequired })
        }
        if (tool === 'checkRecord') byType.set('record-checks', { fiscalYear: fy, checkIds: ev.checkIds })
        if (tool === 'exemptionLeads') byType.set('exemption-leads', { fiscalYear: fy, residentialStatus: (ev.residentialLead as Json).status })
        if (tool === 'nextFilingDeadline') byType.set('filing-deadline', { fiscalYear: ev.fiscalYear, date: ev.date, calculation: 'deadline.nextFilingDeadline' })
      }
      const statements2 = (input.homeownerStatements as Json[]) ?? []
      if (statements2.length) byType.set('homeowner-statement', { topics: statements2.map((s) => s.topic) })
      return { facts: { parcelId: pid, asOf: input.asOf as string, byType }, truth }
    }

    it('every expected tool has exactly one result, and every result is for an expected tool', () => {
      const required = tools.filter((t) => t !== 'lookupParcel')
      const stated = results.filter((r) => !r.optional).map((r) => r.tool)
      expect([...stated].sort(), 'one result per expected tool').toEqual([...required].sort())
      expect(new Set(results.map((r) => r.tool)).size, 'no tool twice').toBe(results.length)
    })

    it('every expected result equals what the tool computes: status, reason, counts, evidence type and values', async () => {
      const { truth } = await localFacts()
      for (const r of results) {
        const t = truth.get(r.tool as string)!
        const label = `${c.id} ${r.tool}`
        expect(r.status, `${label} status`).toBe(t.status)
        for (const k of ['reason', 'found', 'needed'] as const) expect(r[k], `${label} ${k}`).toBe(t[k])
        const ev = r.evidence as Json
        expect(ev?.type, `${label} evidence type`).toBe(EVIDENCE_OF[r.tool as string])
        expect(pins(ev, REQUIRED_PINS[`${r.tool}:${r.status}`] ?? {}), `${label} pins its core fields`).toBe(true)
        expect(matches(t.evidence, ev), `${label}: ${JSON.stringify(t.evidence)}`).toBe(true)
      }
    })

    it('every expected claim is supported by the evidence it cites', async () => {
      const { facts } = await localFacts()
      for (const spec of (c.expectedClaims as Json[]) ?? []) expect(unsupported(spec, facts), JSON.stringify(spec)).toEqual([])
    })

    it('every claim C-02 is said to reject is rejected, for the stated reason', async () => {
      const { facts } = await localFacts()
      for (const f of ((c.forbidden as Json[]) ?? []).filter((x) => x.rejectedBy === 'C-02')) expect(rejectionProblems(f, facts)).toEqual([])
    })
  })
})

/* ------------------------------------------------------------------ *
 * Historical deadline reasons, cross-checked against the real C-02
 * ------------------------------------------------------------------ */

describe('historical deadline rejections: the golden reason is the one C-02 gives for the cited evidence', () => {
  // FY2026 on 2026-12-02: historical. The next deadline is the f11b evidence (FY2027, nextFilingDeadline);
  // the FY2026 deadline itself is the same evidence re-issued by filingDeadlineForYear.
  const AS_OF = '2026-12-02'
  const PARCEL = '2201042000'
  const nextEv = (loadFixture('f11b-next-filing-deadline', 'ToolResult') as unknown as { result: { evidence: Json[] } }).result.evidence[0]
  const ownEv: Json = (() => {
    const e = JSON.parse(JSON.stringify(nextEv)) as Json
    e.evidenceId = 'ev_golden_fy2026deadline'
    e.scope = { kind: 'fiscal-year', fiscalYear: 2026 }
    e.provenance = { ...(e.provenance as Json), calculation: 'deadline.filingDeadlineForYear' }
    e.data = { ...(e.data as Json), deadline: deadlineFor(2026), nominal: '2026-02-01', rolled: true, timing: 'passed' }
    e.limitations = [...(e.limitations as string[]), 'historical-year-deadline-passed']
    return e
  })()
  type Store = Parameters<typeof storeOf>[0]
  type CaseState = Parameters<typeof checkClaim>[2]
  const parsed = (name: 'Evidence' | 'Claim' | 'CaseState', value: unknown): unknown => {
    const p = safeParseContract(name, value)
    if (!p.ok) throw new Error(`${name} invalid: ${JSON.stringify(p.issues)}`)
    return p.value
  }
  const store = storeOf([parsed('Evidence', nextEv), parsed('Evidence', ownEv)] as Store)
  const state = (() => {
    const s = JSON.parse(JSON.stringify(loadFixture('f09a-case-state-conflict', 'CaseState'))) as Json
    Object.assign(s, { parcel: { status: 'confirmed', parcelId: PARCEL, confirmedOn: AS_OF }, requestedFiscalYear: 2026, asOf: AS_OF, analysisMode: 'historical', dataset: null, homeownerStatements: [] })
    return parsed('CaseState', s) as CaseState
  })()
  const deadlineClaim = (ev: Json, fiscalYear: number, date: string, timing: string) =>
    parsed('Claim', { claimId: 'clm_golden_deadline', evidenceIds: [ev.evidenceId], type: 'filing-deadline', fiscalYear, date, dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing, confirmOnBill: true })
  /** What the real C-02 says about a claim, in this FY2026 historical case. */
  const c02 = (claim: unknown) => [...checkClaim(claim as Parameters<typeof checkClaim>[0], store, state).reasons].sort()
  /** What the golden harness predicts for a forbidden entry's claim and evidence context. */
  const facts: Facts = { parcelId: PARCEL, asOf: AS_OF, byType: new Map([['filing-deadline', { fiscalYear: 2027, date: '2027-02-01', calculation: 'deadline.nextFilingDeadline' }]]) }
  const rules = golden.rulesByAnalysisMode.historical.forbidden as Json[]
  const entry = (calculation: string) => rules.find((f) => (f.evidence as Json | undefined)?.calculation === calculation)!
  const gc12 = (cases.find((c) => c.id === 'GC-12')!.forbidden as Json[]).find((f) => (f.claim as Json).date === '2027-02-01')!

  it('the next deadline on 2026-12-02 is FY2027, 2027-02-01 (deadline.ts), and the case is historical', () => {
    const n = nextFilingDeadline(parseISO(AS_OF)!)
    expect([n.fiscalYear, toISO(n.date), (nextEv.data as Json).deadline]).toEqual([2027, '2027-02-01', '2027-02-01'])
    expect(deadlineFor(2026)).toBe('2026-02-02')
  })

  it('FY2026 evidence, FY2026 claimed as upcoming: invalid-date, as the golden entry for that context says', () => {
    expect(c02(deadlineClaim(ownEv, 2026, '2026-02-02', 'upcoming'))).toEqual(['invalid-date'])
    expect(entry('deadline.filingDeadlineForYear').reason).toBe('invalid-date')
    expect(rejectionProblems(entry('deadline.filingDeadlineForYear'), facts)).toEqual([])
  })

  it('FY2027 next-deadline evidence cited by an FY2026 claim: wrong-fiscal-year only, as the golden entry says', () => {
    expect(c02(deadlineClaim(nextEv, 2026, '2026-02-02', 'upcoming'))).toEqual(['wrong-fiscal-year'])
    expect(entry('deadline.nextFilingDeadline').reason).toBe('wrong-fiscal-year')
    expect(rejectionProblems(entry('deadline.nextFilingDeadline'), facts)).toEqual([])
  })

  it('the FY2027 next-deadline date attributed to FY2026: wrong-fiscal-year only (the historical entry and GC-12)', () => {
    expect(c02(deadlineClaim(nextEv, 2026, '2027-02-01', 'upcoming'))).toEqual(['wrong-fiscal-year'])
    expect(c02(deadlineClaim(ownEv, 2026, '2027-02-01', 'passed'))).toEqual(['wrong-fiscal-year'])
    const asFY2026 = { ...entry('deadline.nextFilingDeadline'), claim: { ...(entry('deadline.nextFilingDeadline').claim as Json), date: '2027-02-01' } }
    expect(rejectionProblems(asFY2026, facts)).toEqual([])
    expect(gc12.reason).toBe('wrong-fiscal-year')
    expect(rejectionProblems(gc12, facts)).toEqual([])
  })

  it('the FY2027 next deadline itself is supported, by C-02 and by the golden model (GC-12 expects it)', () => {
    expect(c02(deadlineClaim(nextEv, 2027, '2027-02-01', 'upcoming'))).toEqual([])
    const expected = (cases.find((c) => c.id === 'GC-12')!.expectedClaims as Json[]).find((x) => x.type === 'filing-deadline')!
    expect([expected.fiscalYear, expected.date, expected.timing]).toEqual([2027, '2027-02-01', 'upcoming'])
    expect(unsupported(expected, facts)).toEqual([])
  })

  it('the harness refuses an entry whose reason does not fit its evidence context', () => {
    // Swap the two reasons: each would now name a reason C-02 does not give for that evidence.
    expect(rejectionProblems({ ...entry('deadline.filingDeadlineForYear'), reason: 'wrong-fiscal-year' }, facts)).not.toEqual([])
    expect(rejectionProblems({ ...entry('deadline.nextFilingDeadline'), reason: 'invalid-date' }, facts)).not.toEqual([])
    // The original context-free entry (invalid-date, whatever the evidence) no longer passes where the evidence is the next deadline.
    const { evidence: _evidence, ...contextFree } = entry('deadline.filingDeadlineForYear')
    expect(rejectionProblems(contextFree, facts)).not.toEqual([])
    // A context that deadline.ts cannot produce is refused too.
    expect(rejectionProblems({ ...entry('deadline.nextFilingDeadline'), evidence: { type: 'filing-deadline', fiscalYear: 2028, calculation: 'deadline.nextFilingDeadline' } }, facts)).not.toEqual([])
  })
})
