/**
 * The state of one homeowner's investigation, as the orchestrator holds it.
 *
 * Two rules shape it:
 *
 *   - What the homeowner SAYS is kept apart from what the public record
 *     SHOWS. A homeowner stating their floor area is 1,100 sq ft is recorded
 *     as a statement, labelled unverified, and never written over the
 *     record's figure.
 *   - It carries no name, telephone number, e-mail address, signature or
 *     free text. Statements are structured; questions are codes the
 *     interface turns into words. The schema rejects unexpected fields, so
 *     such data cannot ride along by accident.
 */
import * as z from 'zod'
import {
  CalendarDate,
  DatasetVersion,
  FiscalYear,
  InvestigationId,
  LIMITS,
  ParcelId,
  QuestionId,
  SessionId,
  SquareFeet,
  StatementId,
  UsdWhole,
} from './primitives'
import { ContractVersion } from './version'

/* ------------------------------------------------------------------ *
 * Datasets
 * ------------------------------------------------------------------ */

/**
 * Which body of records a figure came from. The difference matters:
 *
 *   - `local-extract` is src/data/*.json: deep records, WITH recorded sales,
 *     for the ZIPs it lists (today 02134 only).
 *   - `analyze-boston-ckan` is the citywide assessment table: every parcel,
 *     but NO sale prices, so no sales comparison can be run on it.
 *   - `synthetic-fixture` marks made-up data in fixtures and tests. The
 *     publication gate (A-08) must refuse it in production.
 */
export const DatasetRef = z
  .discriminatedUnion('source', [
    z.strictObject({
      source: z.literal('local-extract'),
      datasetVersion: DatasetVersion,
      fiscalYear: FiscalYear,
      valuationDate: CalendarDate,
      generatedOn: CalendarDate,
      zips: z.array(z.string().regex(/^[0-9]{5}$/)).min(1).max(50),
      hasSalePrices: z.literal(true),
    }),
    z.strictObject({
      source: z.literal('analyze-boston-ckan'),
      datasetVersion: DatasetVersion,
      fiscalYear: FiscalYear,
      valuationDate: CalendarDate,
      /** The CKAN resource id, discovered at run time, never hardcoded. */
      resourceId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
      hasSalePrices: z.literal(false),
    }),
    z.strictObject({
      source: z.literal('synthetic-fixture'),
      datasetVersion: DatasetVersion,
      fiscalYear: FiscalYear,
      valuationDate: CalendarDate,
      hasSalePrices: z.boolean(),
    }),
  ])
  .superRefine((ref, ctx) => {
    if (ref.valuationDate !== `${ref.fiscalYear - 1}-01-01`) {
      ctx.addIssue({
        code: 'custom',
        path: ['valuationDate'],
        message: 'A fiscal year is valued as of January 1 of the year before it.',
      })
    }
  })
export type DatasetRef = z.infer<typeof DatasetRef>

/* ------------------------------------------------------------------ *
 * Homeowner statements
 * ------------------------------------------------------------------ */

const statementBase = {
  statementId: StatementId,
  /** The Boston calendar day the statement was recorded. */
  recordedOn: CalendarDate,
  /** The parcel the statement is about, when it is about one. */
  parcelId: ParcelId.nullable(),
  /** Always unverified: a statement is evidence of what was said, not of what is true. */
  verification: z.literal('unverified'),
}

/**
 * Something the homeowner told us, in a closed set of structured topics.
 * Mirrors TriageAnswers in src/lib/triage.ts plus the dates the appeal
 * timeline needs.
 */
export const HomeownerStatement = z.discriminatedUnion('topic', [
  z.strictObject({ ...statementBase, topic: z.literal('owner-occupied'), value: z.strictObject({ occupies: z.boolean() }) }),
  z.strictObject({ ...statementBase, topic: z.literal('floor-area'), value: z.strictObject({ squareFeet: SquareFeet }) }),
  z.strictObject({
    ...statementBase,
    topic: z.literal('purchase'),
    value: z.strictObject({ price: UsdWhole.min(1), date: CalendarDate.nullable() }),
  }),
  z.strictObject({
    ...statementBase,
    topic: z.literal('record-wrong'),
    value: z.strictObject({
      field: z.enum(['floor-area', 'bedrooms', 'bathrooms', 'year-built', 'condition', 'land-use', 'other']),
    }),
  }),
  z.strictObject({ ...statementBase, topic: z.literal('condition-problems'), value: z.strictObject({ present: z.boolean() }) }),
  z.strictObject({ ...statementBase, topic: z.literal('value-too-high'), value: z.strictObject({ believes: z.boolean() }) }),
  /** The day the abatement application was actually filed. Starts every later clock. */
  z.strictObject({ ...statementBase, topic: z.literal('filed-on'), value: z.strictObject({ date: CalendarDate }) }),
  /** The day a written denial was received, if there was one. */
  z.strictObject({ ...statementBase, topic: z.literal('written-denial-on'), value: z.strictObject({ date: CalendarDate }) }),
  /** The due date printed on the homeowner's first actual bill. */
  z.strictObject({ ...statementBase, topic: z.literal('bill-due-date'), value: z.strictObject({ date: CalendarDate }) }),
  /** A deadline the homeowner believes applies (e.g. heard from a neighbour). Never authoritative. */
  z.strictObject({ ...statementBase, topic: z.literal('believed-deadline'), value: z.strictObject({ date: CalendarDate }) }),
])
export type HomeownerStatement = z.infer<typeof HomeownerStatement>

/** The statement topics, as an enum other contracts can reference. Kept equal to the union above by a test. */
export const StatementTopic = z.enum([
  'owner-occupied',
  'floor-area',
  'purchase',
  'record-wrong',
  'condition-problems',
  'value-too-high',
  'filed-on',
  'written-denial-on',
  'bill-due-date',
  'believed-deadline',
])
export type StatementTopic = z.infer<typeof StatementTopic>

/* ------------------------------------------------------------------ *
 * Questions and parcel selection
 * ------------------------------------------------------------------ */

/** What the investigation needs from the homeowner. The interface supplies the words. */
export const QuestionKind = z.enum([
  'choose-parcel',
  'confirm-parcel',
  'confirm-fiscal-year',
  'provide-filing-date',
  'provide-written-denial-date',
  'provide-bill-due-date',
  'confirm-owner-occupancy',
])
export type QuestionKind = z.infer<typeof QuestionKind>

export const UnresolvedQuestion = z.strictObject({
  questionId: QuestionId,
  kind: QuestionKind,
  /** True when the investigation cannot continue without the answer. */
  blocking: z.boolean(),
})
export type UnresolvedQuestion = z.infer<typeof UnresolvedQuestion>

/**
 * Which parcel the investigation is about. Only the homeowner confirms one;
 * a parcel a model proposed, or that an address search returned, is
 * `proposed` until they do.
 */
export const ParcelSelection = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('none') }),
  z.strictObject({ status: z.literal('proposed'), parcelId: ParcelId }),
  z.strictObject({ status: z.literal('confirmed'), parcelId: ParcelId, confirmedOn: CalendarDate }),
])
export type ParcelSelection = z.infer<typeof ParcelSelection>

/* ------------------------------------------------------------------ *
 * Case state
 * ------------------------------------------------------------------ */

/**
 * `current-year`: the requested fiscal year's abatement deadline has not yet
 * passed on `asOf`, so filing guidance applies.
 *
 * `historical`: it has passed. Figures may be explained, but nothing may
 * suggest an application can still be filed for that year. On 2026-12-02
 * FY2026 is historical (its deadline was 2026-02-02) and the next deadline,
 * 2027-02-01, belongs to FY2027.
 */
export const AnalysisMode = z.enum(['historical', 'current-year'])
export type AnalysisMode = z.infer<typeof AnalysisMode>

export const InvestigationStatus = z.enum([
  'collecting',
  'awaiting-clarification',
  'investigating',
  'verifying',
  'complete',
  'failed',
  'cancelled',
])
export type InvestigationStatus = z.infer<typeof InvestigationStatus>

export const TERMINAL_STATUSES: readonly InvestigationStatus[] = ['complete', 'failed', 'cancelled']

/**
 * Transitions the orchestrator (A-07) must enforce. The schema checks the
 * shape of one state; it cannot see the state before it.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<InvestigationStatus, readonly InvestigationStatus[]>> = {
  collecting: ['awaiting-clarification', 'investigating', 'failed', 'cancelled'],
  'awaiting-clarification': ['collecting', 'investigating', 'failed', 'cancelled'],
  investigating: ['awaiting-clarification', 'verifying', 'failed', 'cancelled'],
  verifying: ['investigating', 'complete', 'failed', 'cancelled'],
  complete: [],
  failed: [],
  cancelled: [],
}

export function isAllowedTransition(from: InvestigationStatus, to: InvestigationStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to)
}

export const CaseState = z
  .strictObject({
    contractVersion: ContractVersion,
    sessionId: SessionId,
    investigationId: InvestigationId,
    requestedFiscalYear: FiscalYear,
    /** False until the homeowner has confirmed which fiscal year they mean. */
    fiscalYearConfirmed: z.boolean(),
    parcel: ParcelSelection,
    analysisMode: AnalysisMode,
    /** The Boston calendar day the analysis is reckoned on. Set by the server, never by a model. */
    asOf: CalendarDate,
    /** The dataset in use, once one is chosen. Null before then. */
    dataset: DatasetRef.nullable(),
    homeownerStatements: z.array(HomeownerStatement).max(LIMITS.statementsPerCase),
    unresolvedQuestions: z.array(UnresolvedQuestion).max(LIMITS.questionsPerCase),
    status: InvestigationStatus,
  })
  .superRefine((state, ctx) => {
    const needsParcel: InvestigationStatus[] = ['investigating', 'verifying', 'complete']
    if (needsParcel.includes(state.status) && state.parcel.status !== 'confirmed') {
      ctx.addIssue({
        code: 'custom',
        path: ['parcel'],
        message: 'An investigation cannot run on a parcel the homeowner has not confirmed.',
      })
    }
    if (state.status === 'awaiting-clarification' && !state.unresolvedQuestions.some((q) => q.blocking)) {
      ctx.addIssue({
        code: 'custom',
        path: ['unresolvedQuestions'],
        message: 'Awaiting clarification requires at least one blocking question.',
      })
    }
    const ids = new Set<string>()
    state.homeownerStatements.forEach((s, i) => {
      if (ids.has(s.statementId)) {
        ctx.addIssue({ code: 'custom', path: ['homeownerStatements', i, 'statementId'], message: 'Duplicate statement id.' })
      }
      ids.add(s.statementId)
      if (s.parcelId !== null && state.parcel.status !== 'none' && s.parcelId !== state.parcel.parcelId) {
        ctx.addIssue({
          code: 'custom',
          path: ['homeownerStatements', i, 'parcelId'],
          message: 'A statement about another parcel does not belong in this case.',
        })
      }
    })
  })
export type CaseState = z.infer<typeof CaseState>
