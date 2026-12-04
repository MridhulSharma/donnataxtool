/**
 * buildCaseSummary and buildEvidencePacket.
 *
 * The text is written by Donna's own functions (caseSummary.ts, packet.ts),
 * never by a model. Their input is rebuilt from trusted data, not taken from
 * the selected evidence's values and not from the request:
 *
 *   - the subject is the confirmed parcel's record, read again from the source;
 *   - a selected sales valuation or equity comparison is recomputed with the
 *     same function and pool, and must agree with the evidence selected;
 *     if it does not, nothing is built;
 *   - a purchase or a wrong record enters only through a selected
 *     homeowner-statement item;
 *   - the deadline is the requested year's, from deadline.ts.
 *
 * Owner name, telephone and opinion of value are passed as null: the
 * homeowner adds them in the browser, signs, and files. Donna files nothing.
 * Every document says a human must review it first.
 *
 * A selection must include the parcel's property record for the requested
 * year. Without one, or when nothing selected can be drawn on, the result is
 * insufficient-evidence: no-evidence-selected.
 */
import { LIMITS, type Evidence, type HomeownerStatement } from '../../../shared/contracts'
import { assess as assessCore, type AssessmentResult } from '../../../src/lib/assess'
import { buildCaseSummary as summaryCore, type CaseInput } from '../../../src/lib/caseSummary'
import { rollToBusinessDay } from '../../../src/lib/deadline'
import { buildEvidencePacket as packetCore } from '../../../src/lib/packet'
import { valueBySales as valueBySalesCore, type ValuationResult } from '../../../src/lib/valuation'
import type { AdapterOutput, ToolContext } from '../types'
import { citywidePool, requireSubject } from './common'

type DocTool = 'buildCaseSummary' | 'buildEvidencePacket'

/** Thrown when selected evidence no longer agrees with the data it came from. Reported as internal-error. */
class StoreDisagreement extends Error {
  constructor(what: string) {
    super(`Selected evidence disagrees with trusted data: ${what}`)
    this.name = 'StoreDisagreement'
  }
}

/** The words a record-wrong statement's field is written with in the summary. */
const FIELD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'floor-area': 'The floor area on the record is wrong.',
  bedrooms: 'The number of bedrooms on the record is wrong.',
  bathrooms: 'The number of bathrooms on the record is wrong.',
  'year-built': 'The year built on the record is wrong.',
  condition: 'The condition grade on the record is wrong.',
  'land-use': 'The land-use classification on the record is wrong.',
  other: 'Something else on the record is wrong.',
})

type Selection =
  | { ok: true; items: Evidence[] }
  | { ok: false; result: AdapterOutput<DocTool>['result'] }

/** Resolve every selected id in this investigation's store, for this parcel and year. */
function select(ctx: ToolContext<DocTool>): Selection {
  const { parcelId, fiscalYear, evidenceIds } = ctx.request.args
  const items: Evidence[] = []
  const seen = new Set<string>()
  for (const [i, id] of evidenceIds.entries()) {
    if (seen.has(id)) continue
    seen.add(id)
    const e = ctx.store.get(id)
    const field = `args.evidenceIds.${i}`
    if (!e) return { ok: false, result: { status: 'invalid-input', code: 'invalid-schema', field } }
    if (e.scope.kind === 'parcel' && e.scope.parcelId !== parcelId) return { ok: false, result: { status: 'invalid-input', code: 'parcel-mismatch', field } }
    if (e.scope.kind !== 'general' && e.scope.fiscalYear !== fiscalYear) return { ok: false, result: { status: 'invalid-input', code: 'fiscal-year-mismatch', field } }
    if (e.provenance.kind === 'public-record' && e.provenance.dataset.source === 'synthetic-fixture') {
      return { ok: false, result: { status: 'invalid-input', code: 'tool-not-permitted', field } }
    }
    items.push(e)
  }
  return { ok: true, items }
}

const last = <T>(list: T[]): T | null => (list.length ? list[list.length - 1] : null)

async function build(ctx: ToolContext<DocTool>, kind: 'case-summary' | 'evidence-packet'): Promise<AdapterOutput<DocTool>> {
  const { parcelId, fiscalYear } = ctx.request.args
  const selection = select(ctx)
  if (!selection.ok) return { result: selection.result, evidence: [] }
  const items = selection.items

  if (!items.some((e) => e.type === 'property-record')) {
    return { result: { status: 'insufficient-evidence', reason: 'no-evidence-selected', found: null, needed: null, evidenceIds: [] }, evidence: [] }
  }

  const subject = await requireSubject(ctx, parcelId)
  const record = last(items.filter((e): e is Extract<Evidence, { type: 'property-record' }> => e.type === 'property-record'))!
  if (record.data.assessedTotal !== Math.round(subject.property.tv) || record.provenance.dataset.datasetVersion !== subject.dataset.datasetVersion) {
    throw new StoreDisagreement('property record')
  }

  // Recompute the analyses that were selected, and check them against what was selected.
  let valuation: ValuationResult | null = null
  const sales = last(items.filter((e): e is Extract<Evidence, { type: 'sales-valuation' }> => e.type === 'sales-valuation'))
  if (sales) {
    if (subject.coverage !== 'local-detail') throw new StoreDisagreement('a sales valuation without sale prices')
    const ds = await ctx.dataset()
    valuation = valueBySalesCore({ subject: subject.property, pool: ds.records, salesByPid: ds.salesByPid, valuationDate: ds.valuationDate, fiscalYear: ds.fiscalYear })
    const agrees =
      sales.data.status === 'valued'
        ? valuation.status === 'valued' && valuation.low === sales.data.range.low && valuation.high === sales.data.range.high && valuation.indicatedValue === sales.data.indicatedValue && valuation.comps.length === sales.data.comparableCount
        : valuation.status === 'insufficient-sales' && valuation.found === sales.data.found
    if (!agrees) throw new StoreDisagreement('sales valuation')
  }

  let equity: AssessmentResult | null = null
  const comparison = last(items.filter((e): e is Extract<Evidence, { type: 'equity-comparison' }> => e.type === 'equity-comparison'))
  if (comparison) {
    const { pool, complete } = subject.coverage === 'local-detail' ? { pool: (await ctx.dataset()).records, complete: true } : await citywidePool(ctx, subject)
    equity = assessCore(subject.property, pool, { poolComplete: complete })
    const agrees =
      comparison.data.status === 'scored'
        ? equity.status === 'scored' && equity.compCount === comparison.data.comparableCount && Math.round(equity.medPsf * 100) === comparison.data.medianRate && equity.outOfLine === comparison.data.outOfLine
        : equity.status === 'insufficient-data'
    if (!agrees) throw new StoreDisagreement('equity comparison')
  }

  // Statements enter only when the homeowner-statement item was selected.
  const statements = items.flatMap((e) => (e.type === 'homeowner-statement' ? [e.data as HomeownerStatement] : []))
  const purchase = last(statements.filter((s): s is Extract<HomeownerStatement, { topic: 'purchase' }> => s.topic === 'purchase'))
  const recordErrors = [...new Set(statements.flatMap((s) => (s.topic === 'record-wrong' ? [FIELD_WORDS[s.value.field]] : [])))]

  const input: CaseInput = {
    subject: subject.property,
    valuation,
    equity,
    deadline: rollToBusinessDay({ year: fiscalYear, month: 2, day: 1 }),
    purchase: purchase && purchase.value.date ? { price: purchase.value.price, date: purchase.value.date } : null,
    recordErrors,
  }
  const text = kind === 'case-summary' ? summaryCore(input) : packetCore({ ...input, ownerName: null, phone: null, opinionOfValue: null })
  if (text.length === 0 || text.length > LIMITS.documentChars) throw new StoreDisagreement('document length')

  const used = items.map((e) => e.evidenceId)
  return {
    result: {
      status: 'success',
      document: {
        kind,
        format: 'text/plain',
        text,
        evidenceIds: used,
        signatureLeftBlank: true,
        opinionOfValueLeftBlank: true,
        requiresHumanReview: true,
      },
    },
    evidence: [],
    references: used,
  }
}

export const buildCaseSummary = (ctx: ToolContext<'buildCaseSummary'>) =>
  build(ctx as ToolContext<DocTool>, 'case-summary') as Promise<AdapterOutput<'buildCaseSummary'>>

export const buildEvidencePacket = (ctx: ToolContext<'buildEvidencePacket'>) =>
  build(ctx as ToolContext<DocTool>, 'evidence-packet') as Promise<AdapterOutput<'buildEvidencePacket'>>
