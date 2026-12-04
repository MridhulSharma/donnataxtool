/**
 * The analysis tools: each reads its subject and its comparison pool from
 * trusted data, runs Donna's own function unchanged, and maps the output onto
 * evidence exactly as docs/AGENT_TOOL_MAPPING.md specifies.
 */
import {
  EQUITY_MINIMUM_COMPARABLES,
  SALES_MINIMUM_COMPARABLES,
  type Evidence,
  type RecordCheckItem,
} from '../../../shared/contracts'
import { assess as assessCore, type AssessmentResult } from '../../../src/lib/assess'
import { scoreConfidence } from '../../../src/lib/confidence'
import { exemptionLeads as exemptionLeadsCore } from '../../../src/lib/exemptions'
import { atbEntryFee as atbEntryFeeCore } from '../../../src/lib/legal'
import { checkRecord as checkRecordCore, type RecordCheck } from '../../../src/lib/recordCheck'
import { rankGrounds as rankGroundsCore, type TriageAnswers } from '../../../src/lib/triage'
import type { Property } from '../../../src/lib/types'
import { valueBySales as valueBySalesCore, type ValuationResult } from '../../../src/lib/valuation'
import type { AdapterOutput, CaseContext, ToolContext, TrustedSubject } from '../types'
import { citywidePool, latestStatement, legalRef, requireSubject, statementEvidence } from './common'

/** Thrown when a core output cannot be mapped onto the contract. The registry reports internal-error. */
class MappingError extends Error {
  constructor(what: string) {
    super(`Cannot map core output: ${what}`)
    this.name = 'MappingError'
  }
}

const cents = (dollars: number) => Math.round(dollars * 100)

/**
 * A sales valuation as evidence data. Exported so a document can check that a
 * retained valuation is, in every field, the one the selected evidence states.
 */
export function valuationData(v: ValuationResult) {
  if (v.status === 'insufficient-sales') {
    return { status: 'insufficient-sales' as const, valuationDate: v.valuationDate, found: v.found, minimumRequired: SALES_MINIMUM_COMPARABLES, windowMonths: v.windowMonths }
  }
  const method = v.model.method
  // Confidence exactly as src/consoles/Estimate.tsx scores it.
  const confidence = scoreConfidence({
    count: v.comps.length,
    values: v.comps.map((c) => c.adjustedPrice),
    distances: v.comps.map((c) => c.miles),
    monthsOld: v.comps.map((c) => c.monthsBefore),
    fromSales: true,
    modelled: method === 'regression-adjusted',
  }).level
  const position = v.assessedValue > v.high ? 'above-range' : v.assessedValue < v.low ? 'below-range' : 'within-range'
  return {
    status: 'valued' as const,
    valuationDate: v.valuationDate,
    method,
    comparableCount: v.comps.length,
    minimumRequired: SALES_MINIMUM_COMPARABLES,
    windowMonths: v.windowMonths,
    range: { low: v.low, high: v.high },
    indicatedValue: v.indicatedValue,
    assessedValue: v.assessedValue,
    position,
    assessedMinusHigh: v.assessedValue - v.high,
    aboveRangeBy: Math.max(0, v.assessedValue - v.high),
    confidence,
    taxAtStake: position === 'above-range' ? v.taxAtStake : null,
    comparables: v.comps.map((c) => ({
      parcelId: c.property.pid,
      saleDate: c.sale.date,
      salePrice: Math.round(c.sale.price),
      adjustedPrice: Math.round(c.adjustedPrice),
      monthsBeforeValuation: c.monthsBefore,
      miles: c.miles,
    })),
  }
}

/** An equity comparison as evidence data. Exported for the same reason as valuationData. */
export function equityData(a: AssessmentResult) {
  if (a.status === 'insufficient-data') {
    const noArea = a.criteria === null
    return { status: 'insufficient-data' as const, comparableCount: noArea ? 0 : a.compCount, minimumRequired: EQUITY_MINIMUM_COMPARABLES, reason: noArea ? ('no-floor-area' as const) : ('too-few-comparables' as const) }
  }
  return {
    status: 'scored' as const,
    comparableCount: a.compCount,
    minimumRequired: EQUITY_MINIMUM_COMPARABLES,
    subjectRate: cents(a.subjPsf),
    medianRate: cents(a.medPsf),
    rangeLowRate: cents(a.lowPsf),
    rangeHighRate: cents(a.highPsf),
    ratio: a.ratio,
    outOfLine: a.outOfLine,
    classWidened: a.criteria.widened,
    poolComplete: a.criteria.poolComplete,
    areaSource: a.criteria.areaSource,
    confidence: a.confidence.level,
  }
}

/* ------------------------------------------------------------------ *
 * valueBySales: the comparison the tool leads with
 * ------------------------------------------------------------------ */

export async function valueBySales(ctx: ToolContext<'valueBySales'>): Promise<AdapterOutput<'valueBySales'>> {
  const { parcelId } = ctx.request.args
  const dataset = await ctx.dataset()
  const subject = dataset.fiscalYear === ctx.state.requestedFiscalYear ? dataset.byPid.get(parcelId) : undefined
  // Only the local extract carries sale prices. Anything else gets no estimate, not a worse one.
  if (!subject || subject.fy !== dataset.fiscalYear) {
    return { result: { status: 'unavailable', reason: 'no-sales-coverage', retryable: false, evidenceIds: [] }, evidence: [] }
  }

  const v = valueBySalesCore({
    subject,
    pool: dataset.records,
    salesByPid: dataset.salesByPid,
    valuationDate: dataset.valuationDate,
    fiscalYear: dataset.fiscalYear,
  })
  const provenance = {
    kind: 'deterministic-calculation' as const,
    calculation: 'valuation.valueBySales' as const,
    dataset: dataset.ref,
    legalSource: null,
    inputs: [] as string[],
  }
  const scope = ctx.parcelScope(parcelId)
  const valued: TrustedSubject = { property: subject, dataset: dataset.ref, coverage: 'local-detail', resource: null }
  const retain = (evidence: Evidence) => [{ evidenceId: evidence.evidenceId, value: { kind: 'valuation' as const, subject: valued, result: v } }]

  if (v.status === 'insufficient-sales') {
    // Counts only: near misses are not carried, so nothing here can be read as an estimate.
    const abstention = {
      ...ctx.base([]),
      type: 'sales-valuation',
      scope,
      provenance,
      data: valuationData(v),
    } as Evidence
    return {
      result: { status: 'insufficient-evidence', reason: 'too-few-comparables', found: v.found, needed: SALES_MINIMUM_COMPARABLES, evidenceIds: [abstention.evidenceId] },
      evidence: [abstention],
      retain: retain(abstention),
    }
  }

  const method = v.model.method
  const limitations: Evidence['limitations'] = ['estimate-not-appraisal', 'range-not-point-value']
  if (method === 'time-adjusted') limitations.push('time-adjusted-only')
  if (method === 'unadjusted') limitations.push('unadjusted-comparison')
  const valuation = {
    ...ctx.base(limitations),
    type: 'sales-valuation',
    scope,
    provenance,
    data: valuationData(v),
  } as Evidence
  return { result: { status: 'success', evidence: [valuation] as never }, evidence: [valuation], retain: retain(valuation) }
}

/* ------------------------------------------------------------------ *
 * The pool a subject is compared within
 * ------------------------------------------------------------------ */

async function poolFor(ctx: CaseContext, subject: TrustedSubject): Promise<{ pool: readonly Property[]; complete: boolean }> {
  if (subject.coverage === 'local-detail') return { pool: (await ctx.dataset()).records, complete: true }
  return citywidePool(ctx, subject)
}

const calculation = <C extends string>(name: C, subject: TrustedSubject, inputs: string[] = []) => ({
  kind: 'deterministic-calculation' as const,
  calculation: name,
  dataset: subject.dataset,
  legalSource: null,
  inputs,
})

/* ------------------------------------------------------------------ *
 * assess: the equity comparison, supporting material only
 * ------------------------------------------------------------------ */

export async function assess(ctx: ToolContext<'assess'>): Promise<AdapterOutput<'assess'>> {
  const subject = await requireSubject(ctx, ctx.request.args.parcelId)
  const { pool, complete } = await poolFor(ctx, subject)
  const a = assessCore(subject.property, pool, { poolComplete: complete })
  const always: Evidence['limitations'] = ['equity-not-overvaluation', 'disproportionate-high-legal-bar']
  const scope = ctx.parcelScope(subject.property.pid)
  const provenance = calculation('assess.assess', subject)

  if (a.status === 'insufficient-data') {
    const noArea = a.criteria === null
    const abstention = {
      ...ctx.base(always),
      type: 'equity-comparison',
      scope,
      provenance,
      data: equityData(a),
    } as Evidence
    return {
      result: noArea
        ? { status: 'insufficient-evidence', reason: 'no-floor-area', found: null, needed: null, evidenceIds: [abstention.evidenceId] }
        : { status: 'insufficient-evidence', reason: 'too-few-comparables', found: a.compCount, needed: EQUITY_MINIMUM_COMPARABLES, evidenceIds: [abstention.evidenceId] },
      evidence: [abstention],
      retain: [{ evidenceId: abstention.evidenceId, value: { kind: 'equity', subject, result: a } }],
    }
  }

  const limitations = [...always]
  if (a.criteria.widened) limitations.push('class-widened')
  if (!a.criteria.poolComplete) limitations.push('pool-incomplete')
  const scored = {
    ...ctx.base(limitations),
    type: 'equity-comparison',
    scope,
    provenance,
    data: equityData(a),
  } as Evidence
  return { result: { status: 'success', evidence: [scored] as never }, evidence: [scored], retain: [{ evidenceId: scored.evidenceId, value: { kind: 'equity', subject, result: a } }] }
}

/* ------------------------------------------------------------------ *
 * checkRecord: questions about the record, as structured facts
 * ------------------------------------------------------------------ */

const need = <T>(value: T | undefined | null, what: string): T => {
  if (value === undefined || value === null) throw new MappingError(what)
  return value
}

/** One check, as the contract's structured item. The prose stays in the app. */
export function checkItem(check: RecordCheck): RecordCheckItem {
  const f = check.facts
  return checkFacts(check.id, f) as RecordCheckItem
}

function checkFacts(id: string, f: RecordCheck['facts']): Record<string, unknown> {
  switch (id) {
    case 'no-area':
      return { checkId: 'no-area', severity: 'flag' }
    case 'no-residential-exemption':
      return { checkId: 'no-residential-exemption', severity: 'flag' }
    case 'area-outlier':
      return {
        checkId: 'area-outlier',
        severity: 'ask',
        recordedArea: Math.round(need(f.recordedArea, 'recordedArea')),
        typicalArea: need(f.typicalArea, 'typicalArea'),
        direction: need(f.direction, 'direction'),
      }
    case 'condition': {
      const c = need(f.recordedCondition, 'recordedCondition')
      if (c !== 'G' && c !== 'VG' && c !== 'E') throw new MappingError('condition grade')
      return { checkId: 'condition', severity: 'ask', recordedCondition: c }
    }
    case 'remodel':
      return { checkId: 'remodel', severity: 'ask', remodelYear: need(f.remodelYear, 'remodelYear') }
    case 'permit-remodel':
      return { checkId: 'permit-remodel', severity: 'ask', permitIssuedOn: need(f.permitIssuedOn, 'permitIssuedOn'), remodelYear: need(f.remodelYear, 'remodelYear') }
    case 'permit-no-remodel':
      return { checkId: 'permit-no-remodel', severity: 'ask', permitIssuedOn: need(f.permitIssuedOn, 'permitIssuedOn'), declaredValue: Math.round(need(f.declaredValue, 'declaredValue')) }
    case 'jump':
      return {
        checkId: 'jump',
        severity: 'flag',
        fromFiscalYear: need(f.fromFiscalYear, 'fromFiscalYear'),
        toFiscalYear: need(f.toFiscalYear, 'toFiscalYear'),
        fromValue: Math.round(need(f.fromValue, 'fromValue')),
        toValue: Math.round(need(f.toValue, 'toValue')),
        changePercent: need(f.changePercent, 'changePercent'),
      }
    default:
      throw new MappingError(`unknown check ${id}`)
  }
}

export async function checkRecord(ctx: ToolContext<'checkRecord'>): Promise<AdapterOutput<'checkRecord'>> {
  const subject = await requireSubject(ctx, ctx.request.args.parcelId)
  const { pool } = await poolFor(ctx, subject)
  // History and permits exist only in the local extract.
  const detail = subject.coverage === 'local-detail' ? (await ctx.dataset()).detail(subject.property.pid) : null
  const checks = checkRecordCore(subject.property, pool, detail).map(checkItem)
  const item = {
    ...ctx.base(['record-check-is-question']),
    type: 'record-checks',
    scope: ctx.parcelScope(subject.property.pid),
    provenance: calculation('recordCheck.checkRecord', subject),
    data: { checks },
  } as Evidence
  return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
}

/* ------------------------------------------------------------------ *
 * rankGrounds
 * ------------------------------------------------------------------ */

/** The newest evidence of a type for this parcel and year, in this investigation's store. */
function latest<T extends Evidence['type']>(ctx: CaseContext, type: T, parcelId: string): Extract<Evidence, { type: T }> | null {
  const items = ctx.store
    .list()
    .filter((e): e is Extract<Evidence, { type: T }> => e.type === type && e.scope.kind === 'parcel' && e.scope.parcelId === parcelId && e.scope.fiscalYear === ctx.state.requestedFiscalYear)
  return items.length ? items[items.length - 1] : null
}

export async function rankGrounds(ctx: ToolContext<'rankGrounds'>): Promise<AdapterOutput<'rankGrounds'>> {
  const parcelId = ctx.request.args.parcelId
  const subject = await requireSubject(ctx, parcelId)

  // Answers come from what the homeowner said, never from the request.
  const occupied = latestStatement(ctx, 'owner-occupied', parcelId)
  const purchase = latestStatement(ctx, 'purchase', parcelId)
  const recordWrong = latestStatement(ctx, 'record-wrong', parcelId)
  const condition = latestStatement(ctx, 'condition-problems', parcelId)
  const tooHigh = latestStatement(ctx, 'value-too-high', parcelId)
  const answers: TriageAnswers = {}
  if (occupied) answers.ownerOccupied = occupied.value.occupies
  if (purchase) {
    answers.purchasePrice = purchase.value.price
    answers.purchaseDate = purchase.value.date
  }
  if (recordWrong) answers.recordWrong = true
  if (condition) answers.conditionProblems = condition.value.present
  if (tooHigh) answers.valueTooHigh = tooHigh.value.believes

  // Signals come from evidence already issued in this investigation.
  const valuation = latest(ctx, 'sales-valuation', parcelId)
  const equity = latest(ctx, 'equity-comparison', parcelId)
  const checks = latest(ctx, 'record-checks', parcelId)
  const signals = {
    salesSaysLower: valuation?.data.status === 'valued' && valuation.data.position === 'above-range',
    equityOutOfLine: equity?.data.status === 'scored' && equity.data.outOfLine,
    recordFlags: checks ? checks.data.checks.length : 0,
  }

  const statements = [occupied, purchase, recordWrong, condition, tooHigh].filter((s) => s !== null).map((s) => statementEvidence(ctx, s))
  const read = [valuation, equity, checks].filter((e) => e !== null).map((e) => e.evidenceId)

  const grounds = rankGroundsCore(subject.property, answers, signals).map((g) => ({
    groundId: g.id,
    basis: g.basis,
    strength: g.strength,
    cautionRequired: g.caution !== null,
  }))
  return {
    result: { status: 'success', grounds, inputs: [...read, ...statements.map((s) => s.evidenceId)] as never },
    evidence: statements,
    references: read,
  }
}

/* ------------------------------------------------------------------ *
 * exemptionLeads
 * ------------------------------------------------------------------ */

export async function exemptionLeads(ctx: ToolContext<'exemptionLeads'>): Promise<AdapterOutput<'exemptionLeads'>> {
  const parcelId = ctx.request.args.parcelId
  const subject = await requireSubject(ctx, parcelId)
  const occupied = latestStatement(ctx, 'owner-occupied', parcelId)
  const statement = occupied ? statementEvidence(ctx, occupied) : null
  const leads = exemptionLeadsCore(subject.property, occupied ? { ownerOccupied: occupied.value.occupies } : {}).map((l) => ({
    leadId: l.id,
    status: l.status,
    basis: l.id === 'residential' ? (statement ? 'record-and-homeowner-statement' : 'record') : 'general-information',
  }))
  const item = {
    ...ctx.base(['lead-not-eligibility', 'eligibility-rules-change']),
    type: 'exemption-leads',
    scope: ctx.parcelScope(parcelId),
    provenance: calculation('exemptions.exemptionLeads', subject, statement ? [statement.evidenceId] : []),
    data: { leads, eligibilityDetermined: false },
  } as Evidence
  return { result: { status: 'success', evidence: [item] as never }, evidence: statement ? [item, statement] : [item] }
}

/* ------------------------------------------------------------------ *
 * atbEntryFee
 * ------------------------------------------------------------------ */

export async function atbEntryFee(ctx: ToolContext<'atbEntryFee'>): Promise<AdapterOutput<'atbEntryFee'>> {
  const subject = await requireSubject(ctx, ctx.request.args.parcelId)
  const assessedValue = Math.round(subject.property.tv)
  const fee = atbEntryFeeCore(assessedValue)
  if (fee.amount === null) throw new MappingError('no fee for a known value')
  const item = {
    ...ctx.base([]),
    type: 'appeal-fee',
    scope: ctx.parcelScope(subject.property.pid),
    provenance: { kind: 'deterministic-calculation', calculation: 'legal.atbEntryFee', dataset: subject.dataset, legalSource: legalRef('legal.atbEntryFee'), inputs: [] },
    data: { assessedValue, amount: fee.amount },
  } as Evidence
  return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
}
