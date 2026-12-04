/**
 * buildCaseSummary and buildEvidencePacket.
 *
 * The text is written by Donna's own functions (caseSummary.ts, packet.ts),
 * never by a model, and every property-specific fact in it is one the selected
 * evidence states:
 *
 *   - The subject is the snapshot the registry froze when the selected
 *     property record was issued, never whatever a later lookup established.
 *     It must map back to exactly the record's data and dataset.
 *   - A selected sales valuation or equity comparison is rendered from the
 *     result frozen when it was issued: the same comparables, adjustments and
 *     figures. It must map back, field for field, to the selected evidence, and
 *     must have been computed on the selected record. Nothing unselected is
 *     drawn on.
 *   - A purchase, a wrong record, and the homeowner's own view of the value
 *     enter only through selected homeowner-statement items.
 *   - The deadline is the requested year's.
 *
 * Documents are drafts (`draft` in caseSummary.ts): no valuation position the
 * homeowner has not stated, no payment the homeowner has not reported, no
 * signed or filed form. Owner name, telephone and opinion of value are null;
 * the homeowner adds them in the browser, signs, and files. Donna files nothing.
 *
 * A selection without the parcel's property record is insufficient-evidence:
 * no-evidence-selected. Selected items that disagree with one another (two
 * records saying different things, a valuation computed on another record) are
 * refused as invalid input naming the item; a snapshot that no longer matches
 * its own evidence is an internal error.
 */
import { LIMITS, type Evidence, type HomeownerStatement } from '../../../shared/contracts'
import type { AssessmentResult } from '../../../src/lib/assess'
import { buildCaseSummary as summaryCore, type CaseInput } from '../../../src/lib/caseSummary'
import { filingDeadlineForFiscalYear } from '../../../src/lib/deadline'
import { buildEvidencePacket as packetCore } from '../../../src/lib/packet'
import type { ValuationResult } from '../../../src/lib/valuation'
import type { AdapterOutput, Retained, ToolContext, TrustedSubject } from '../types'

/** The requested year's presumed (February 1) deadline, the same one the deadline tool states. */
function presumedDeadlineDate(fiscalYear: number) {
  const d = filingDeadlineForFiscalYear(fiscalYear)
  if (d.status !== 'determined') throw new Error('a presumed deadline is always determined')
  return d.date
}
import { equityData, valuationData } from './analysis'
import { recordData } from './common'

type DocTool = 'buildCaseSummary' | 'buildEvidencePacket'
type Result = AdapterOutput<DocTool>['result']

/** A retained snapshot that no longer maps back to its own evidence. Reported as internal-error. */
class SnapshotDisagreement extends Error {
  constructor(what: string) {
    super(`A retained snapshot disagrees with its evidence: ${what}`)
    this.name = 'SnapshotDisagreement'
  }
}

/** The words a record-wrong statement's field is written with. */
const FIELD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'floor-area': 'The floor area on the record is wrong.',
  bedrooms: 'The number of bedrooms on the record is wrong.',
  bathrooms: 'The number of bathrooms on the record is wrong.',
  'year-built': 'The year built on the record is wrong.',
  condition: 'The condition grade on the record is wrong.',
  'land-use': 'The land-use classification on the record is wrong.',
  other: 'Something else on the record is wrong.',
})

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const conflict = (index: number): Result => ({ status: 'invalid-input', code: 'invalid-schema', field: `args.evidenceIds.${index}` })

type Picked = { index: number; item: Evidence }

/** Resolve every selected id in this investigation's store, for this parcel and year. */
function select(ctx: ToolContext<DocTool>): { ok: true; picked: Picked[] } | { ok: false; result: Result } {
  const { parcelId, fiscalYear, evidenceIds } = ctx.request.args
  const picked: Picked[] = []
  const seen = new Set<string>()
  for (const [index, id] of evidenceIds.entries()) {
    if (seen.has(id)) continue
    seen.add(id)
    const e = ctx.store.get(id)
    const field = `args.evidenceIds.${index}`
    if (!e) return { ok: false, result: { status: 'invalid-input', code: 'invalid-schema', field } }
    if (e.scope.kind === 'parcel' && e.scope.parcelId !== parcelId) return { ok: false, result: { status: 'invalid-input', code: 'parcel-mismatch', field } }
    if (e.scope.kind !== 'general' && e.scope.fiscalYear !== fiscalYear) return { ok: false, result: { status: 'invalid-input', code: 'fiscal-year-mismatch', field } }
    if (e.provenance.kind === 'public-record' && e.provenance.dataset.source === 'synthetic-fixture') {
      return { ok: false, result: { status: 'invalid-input', code: 'tool-not-permitted', field } }
    }
    picked.push({ index, item: e })
  }
  return { ok: true, picked }
}

function retainedAs<K extends Retained['kind']>(ctx: ToolContext<DocTool>, e: Evidence, kind: K): Extract<Retained, { kind: K }> {
  const value = ctx.retained(e.evidenceId)
  if (!value || value.kind !== kind) throw new SnapshotDisagreement(`no ${kind} snapshot for ${e.type}`)
  return value as Extract<Retained, { kind: K }>
}

/** The record data and dataset a subject yields: what a property-record item states. */
const statedBy = (s: TrustedSubject) => ({ data: recordData(s.property, s.dataset.valuationDate), dataset: s.dataset })

async function build(ctx: ToolContext<DocTool>, kind: 'case-summary' | 'evidence-packet'): Promise<AdapterOutput<DocTool>> {
  const { fiscalYear } = ctx.request.args
  const selection = select(ctx)
  if (!selection.ok) return { result: selection.result, evidence: [] }
  const picked = selection.picked
  const used: Evidence['evidenceId'][] = []

  // 1. The property record. Every selected record must state the same facts.
  const records = picked.filter((p) => p.item.type === 'property-record')
  if (records.length === 0) {
    return { result: { status: 'insufficient-evidence', reason: 'no-evidence-selected', found: null, needed: null, evidenceIds: [] }, evidence: [] }
  }
  let subject: TrustedSubject | null = null
  for (const { index, item } of records) {
    if (item.type !== 'property-record' || item.provenance.kind !== 'public-record') throw new SnapshotDisagreement('record shape')
    const snap = retainedAs(ctx, item, 'subject').subject
    if (!same(statedBy(snap), { data: item.data, dataset: item.provenance.dataset })) throw new SnapshotDisagreement('property record')
    if (subject && !same(statedBy(subject), statedBy(snap))) return { result: conflict(index), evidence: [] }
    subject ??= snap
    used.push(item.evidenceId)
  }
  if (!subject) throw new SnapshotDisagreement('no subject')
  const stated = statedBy(subject)

  // 2. Analyses: rendered from what they were computed from, which must be the selected record.
  let valuation: ValuationResult | null = null
  let equity: AssessmentResult | null = null
  for (const { index, item } of picked) {
    if (item.type !== 'sales-valuation' && item.type !== 'equity-comparison') continue
    const snap = item.type === 'sales-valuation' ? retainedAs(ctx, item, 'valuation') : retainedAs(ctx, item, 'equity')
    const mapped = snap.kind === 'valuation' ? valuationData(snap.result) : equityData(snap.result)
    if (!same(mapped, item.data)) throw new SnapshotDisagreement(item.type)
    if (!same(statedBy(snap.subject), stated)) return { result: conflict(index), evidence: [] }
    if (snap.kind === 'valuation') {
      if (valuation && !same(valuation, snap.result)) return { result: conflict(index), evidence: [] }
      valuation = snap.result
    } else {
      if (equity && !same(equity, snap.result)) return { result: conflict(index), evidence: [] }
      equity = snap.result
    }
    used.push(item.evidenceId)
  }

  // 3. What the homeowner said, only through selected statements.
  const statements: HomeownerStatement[] = []
  for (const { item } of picked) {
    if (item.type !== 'homeowner-statement') continue
    const s = item.data as HomeownerStatement
    if (s.topic === 'purchase' || s.topic === 'record-wrong' || s.topic === 'value-too-high') {
      statements.push(s)
      used.push(item.evidenceId)
    }
  }
  const latest = <T extends HomeownerStatement['topic']>(topic: T) =>
    (statements.filter((s) => s.topic === topic).pop() ?? null) as Extract<HomeownerStatement, { topic: T }> | null
  const purchase = latest('purchase')
  const believes = latest('value-too-high')
  const recordErrors = [...new Set(statements.flatMap((s) => (s.topic === 'record-wrong' ? [FIELD_WORDS[s.value.field]] : [])))]

  const input: CaseInput = {
    subject: subject.property,
    valuation,
    equity,
    deadline: presumedDeadlineDate(fiscalYear),
    purchase: purchase && purchase.value.date ? { price: purchase.value.price, date: purchase.value.date } : null,
    recordErrors,
    draft: { believesValueTooHigh: believes?.value.believes === true },
  }
  const text = kind === 'case-summary' ? summaryCore(input) : packetCore({ ...input, ownerName: null, phone: null, opinionOfValue: null })
  if (text.length === 0 || text.length > LIMITS.documentChars) throw new SnapshotDisagreement('document length')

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
