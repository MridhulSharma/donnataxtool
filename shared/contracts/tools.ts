/**
 * The tools an agent may ask for, and what each one returns.
 *
 * The allowlist is closed. There is no tool for an arbitrary URL, a SQL
 * query, a file, a shell, a model, or for filing anything: those names do
 * not parse.
 *
 * Arguments name WHAT to look at (a parcel, a fiscal year) and never supply
 * the facts. A model cannot pass an assessed value, a floor area, a list of
 * sales or a computed figure; the tool registry (A-05) reads those from
 * trusted data. Dates such as `asOf` and the homeowner's filing date come
 * from the trusted case state, not from arguments.
 *
 * Schema validity is necessary, not sufficient. Before executing a call the
 * registry must also check it against the case state: the parcel is the one
 * the homeowner confirmed, the fiscal year is the one requested, the
 * session and investigation ids match, and the tool is permitted at this
 * stage. See docs/AGENT_CONTRACTS.md, "Runtime-validation boundaries".
 */
import * as z from 'zod'
import {
  AppealFeeEvidence,
  AppealTimelineEvidence,
  AssessmentHistoryEvidence,
  EquityEvidence,
  ExemptionLeadEvidence,
  FilingDeadlineEvidence,
  HomeownerStatementEvidence,
  LegalFactEvidence,
  PermitEvidence,
  PropertyRecordEvidence,
  RecordCheckEvidence,
  SalesValuationEvidence,
} from './evidence'
import {
  Count,
  ErrorCode,
  EvidenceId,
  FiscalYear,
  InvestigationId,
  LIMITS,
  ParcelId,
  SessionId,
  ToolCallId,
} from './primitives'
import { ContractVersion } from './version'

export const ToolName = z.enum([
  'lookupParcel',
  'valueBySales',
  'assess',
  'checkRecord',
  'rankGrounds',
  'exemptionLeads',
  'atbEntryFee',
  'nextFilingDeadline',
  'appealTimeline',
  'buildCaseSummary',
  'buildEvidencePacket',
])
export type ToolName = z.infer<typeof ToolName>

/* ------------------------------------------------------------------ *
 * Requests
 * ------------------------------------------------------------------ */

/** The authorised subject of a parcel tool. Must equal the confirmed parcel and requested year. */
const ParcelArgs = z.strictObject({ parcelId: ParcelId, fiscalYear: FiscalYear })

const NoArgs = z.strictObject({})

const DocumentArgs = z.strictObject({
  parcelId: ParcelId,
  fiscalYear: FiscalYear,
  /** The evidence to draw on; every id must resolve in the trusted store for this investigation. */
  evidenceIds: z.array(EvidenceId).min(1).max(LIMITS.evidencePerMessage),
})

const LookupArgs = z.strictObject({
  fiscalYear: FiscalYear,
  query: z.discriminatedUnion('by', [
    z.strictObject({ by: z.literal('parcel-id'), parcelId: ParcelId }),
    /** What the homeowner typed. Results are candidates until the homeowner confirms one. */
    z.strictObject({
      by: z.literal('address'),
      text: z.string().min(2).max(LIMITS.addressQueryChars).regex(/^[\p{L}\p{N} .,'#/-]+$/u, 'Letters, digits and simple punctuation only.'),
    }),
  ]),
})

const envelope = {
  contractVersion: ContractVersion,
  toolCallId: ToolCallId,
  sessionId: SessionId,
  investigationId: InvestigationId,
}

const request = <T extends ToolName, A extends z.ZodType>(tool: T, args: A) =>
  z.strictObject({ ...envelope, tool: z.literal(tool), args })

export const ToolCallRequest = z.discriminatedUnion('tool', [
  request('lookupParcel', LookupArgs),
  request('valueBySales', ParcelArgs),
  request('assess', ParcelArgs),
  request('checkRecord', ParcelArgs),
  request('rankGrounds', ParcelArgs),
  request('exemptionLeads', ParcelArgs),
  request('atbEntryFee', ParcelArgs),
  request('nextFilingDeadline', NoArgs),
  request('appealTimeline', ParcelArgs),
  request('buildCaseSummary', DocumentArgs),
  request('buildEvidencePacket', DocumentArgs),
])
export type ToolCallRequest = z.infer<typeof ToolCallRequest>

/* ------------------------------------------------------------------ *
 * Failure variants
 *
 * None carries a value, a range, an estimate or a document. A failure can
 * never be read as a result.
 * ------------------------------------------------------------------ */

export const InsufficientEvidence = z.strictObject({
  status: z.literal('insufficient-evidence'),
  reason: z.enum(['too-few-comparables', 'no-floor-area', 'filing-date-required', 'no-evidence-selected']),
  found: Count.nullable(),
  needed: Count.nullable(),
  /** The abstention record, when one was issued (e.g. sales-valuation with status insufficient-sales). */
  evidenceIds: z.array(EvidenceId).max(LIMITS.evidenceRefsPerClaim),
})

export const NotFound = z.strictObject({
  status: z.literal('not-found'),
  /** Every body of records that was searched. A parcel absent locally may still exist citywide. */
  searched: z.array(z.enum(['local-extract', 'analyze-boston-ckan'])).min(1).max(2),
})

export const YearMismatch = z
  .strictObject({
    status: z.literal('year-mismatch'),
    requestedFiscalYear: FiscalYear,
    availableFiscalYears: z.array(FiscalYear).max(10),
  })
  .refine((r) => !r.availableFiscalYears.includes(r.requestedFiscalYear), {
    message: 'A year mismatch cannot list the requested year as available.',
    path: ['availableFiscalYears'],
  })

export const InvalidInput = z.strictObject({
  status: z.literal('invalid-input'),
  code: ErrorCode,
  /** Dotted path of the offending argument, e.g. "args.parcelId". */
  field: z.string().max(100).nullable(),
})

export const Unavailable = z.strictObject({
  status: z.literal('unavailable'),
  reason: z.enum(['no-sales-coverage', 'source-unreachable', 'rate-limited', 'not-implemented']),
  retryable: z.boolean(),
})

export const ExecutionError = z.strictObject({
  status: z.literal('execution-error'),
  code: ErrorCode,
  retryable: z.boolean(),
})

const COMMON_FAILURES = [NotFound, YearMismatch, InvalidInput, Unavailable, ExecutionError] as const

/* ------------------------------------------------------------------ *
 * Success variants, one per tool
 * ------------------------------------------------------------------ */

/** A bounded evidence list holding exactly one item of the tool's principal type, plus supporting items. */
const exactlyOne = <T extends z.ZodType<{ type: string }>>(item: T, principal: string, max: number) =>
  z
    .array(item)
    .min(1)
    .max(max)
    .refine((list) => list.filter((e) => e.type === principal).length === 1, {
      message: `Expected exactly one ${principal} evidence item.`,
    })

const success = <S extends z.ZodRawShape>(shape: S) => z.strictObject({ status: z.literal('success'), ...shape })

const LookupSuccess = z.discriminatedUnion('match', [
  z.strictObject({
    status: z.literal('success'),
    match: z.literal('single'),
    /** The record; history and permits when the source has them (local extract only). */
    evidence: exactlyOne(
      z.discriminatedUnion('type', [PropertyRecordEvidence, AssessmentHistoryEvidence, PermitEvidence]),
      'property-record',
      3,
    ),
    coverage: z.enum(['local-detail', 'citywide-assessment']),
    /** The homeowner still confirms the parcel before any analysis runs. */
    requiresConfirmation: z.literal(true),
  }),
  z.strictObject({
    status: z.literal('success'),
    match: z.literal('candidates'),
    candidates: z
      .array(z.strictObject({ parcelId: ParcelId, address: z.string().min(1).max(200), zip: z.string().regex(/^[0-9]{5}$/).nullable() }))
      .min(2)
      .max(LIMITS.candidatesPerLookup),
    requiresConfirmation: z.literal(true),
  }),
])

const GroundAssessment = z.strictObject({
  groundId: z.enum(['overvaluation', 'disproportionate', 'classification', 'exemption']),
  /**
   * rankGrounds returns the `overvaluation` ground twice: once for value and
   * once titled "the city's record is wrong". `basis` tells them apart.
   */
  basis: z.enum(['value', 'record', 'exemption', 'disproportionate']),
  strength: z.enum(['likely', 'possible', 'unlikely']),
  cautionRequired: z.boolean(),
})

const RankGroundsSuccess = success({
  grounds: z.array(GroundAssessment).min(1).max(6),
  /** Evidence and statements the ranking read. */
  inputs: z.array(EvidenceId).max(LIMITS.evidenceRefsPerClaim),
}).superRefine((r, ctx) => {
  r.grounds.forEach((g, i) => {
    if (g.groundId === 'disproportionate' && (g.strength === 'likely' || !g.cautionRequired)) {
      ctx.addIssue({
        code: 'custom',
        path: ['grounds', i],
        message: 'Disproportionate assessment is never "likely" and always carries its caution.',
      })
    }
  })
})

const DocumentSuccess = success({
  document: z.strictObject({
    kind: z.enum(['case-summary', 'evidence-packet']),
    format: z.literal('text/plain'),
    /** Generated by application code from the listed evidence, not written by a model. */
    text: z.string().min(1).max(LIMITS.documentChars),
    evidenceIds: z.array(EvidenceId).min(1).max(LIMITS.evidencePerMessage),
    /** Donna prepares; the homeowner signs and files. A navigator reviews first. */
    signatureLeftBlank: z.literal(true),
    opinionOfValueLeftBlank: z.literal(true),
    requiresHumanReview: z.literal(true),
  }),
})

/* ------------------------------------------------------------------ *
 * Results
 * ------------------------------------------------------------------ */

const result = <T extends ToolName, O extends readonly [z.core.$ZodTypeDiscriminable, ...z.core.$ZodTypeDiscriminable[]]>(tool: T, outcomes: O) =>
  z.strictObject({ ...envelope, tool: z.literal(tool), result: z.discriminatedUnion('status', outcomes) })

export const ToolResult = z.discriminatedUnion('tool', [
  result('lookupParcel', [LookupSuccess, ...COMMON_FAILURES]),
  result('valueBySales', [
    success({ evidence: z.tuple([SalesValuationEvidence]) }).refine((r) => r.evidence[0].data.status === 'valued', {
      message: 'A successful valuation is a valued result; too few sales is insufficient-evidence.',
      path: ['evidence', 0, 'data', 'status'],
    }),
    InsufficientEvidence,
    ...COMMON_FAILURES,
  ]),
  result('assess', [
    success({ evidence: z.tuple([EquityEvidence]) }).refine((r) => r.evidence[0].data.status === 'scored', {
      message: 'A successful equity comparison is scored; too few comparables is insufficient-evidence.',
      path: ['evidence', 0, 'data', 'status'],
    }),
    InsufficientEvidence,
    ...COMMON_FAILURES,
  ]),
  result('checkRecord', [success({ evidence: z.tuple([RecordCheckEvidence]) }), ...COMMON_FAILURES]),
  result('rankGrounds', [RankGroundsSuccess, ...COMMON_FAILURES]),
  result('exemptionLeads', [success({ evidence: z.tuple([ExemptionLeadEvidence]) }), ...COMMON_FAILURES]),
  result('atbEntryFee', [success({ evidence: z.tuple([AppealFeeEvidence]) }), ...COMMON_FAILURES]),
  result('nextFilingDeadline', [
    success({
      evidence: exactlyOne(z.discriminatedUnion('type', [FilingDeadlineEvidence, LegalFactEvidence]), 'filing-deadline', 4),
    }),
    ...COMMON_FAILURES,
  ]),
  result('appealTimeline', [
    success({
      evidence: exactlyOne(
        z.discriminatedUnion('type', [AppealTimelineEvidence, HomeownerStatementEvidence]),
        'appeal-timeline',
        3,
      ),
    }),
    InsufficientEvidence,
    ...COMMON_FAILURES,
  ]),
  result('buildCaseSummary', [DocumentSuccess, InsufficientEvidence, ...COMMON_FAILURES]),
  result('buildEvidencePacket', [DocumentSuccess, InsufficientEvidence, ...COMMON_FAILURES]),
]).superRefine((r, ctx) => {
  if (r.result.status === 'insufficient-evidence') {
    const allowed: Partial<Record<ToolName, string[]>> = {
      valueBySales: ['too-few-comparables'],
      assess: ['too-few-comparables', 'no-floor-area'],
      appealTimeline: ['filing-date-required'],
      buildCaseSummary: ['no-evidence-selected'],
      buildEvidencePacket: ['no-evidence-selected'],
    }
    if (!allowed[r.tool]?.includes(r.result.reason)) {
      ctx.addIssue({ code: 'custom', path: ['result', 'reason'], message: `${r.tool} cannot be insufficient for that reason.` })
    }
  }
  const ok = r.result.status === 'success' ? r.result : null
  if (ok && 'document' in ok && ok.document.kind !== (r.tool === 'buildCaseSummary' ? 'case-summary' : 'evidence-packet')) {
    ctx.addIssue({ code: 'custom', path: ['result', 'document', 'kind'], message: 'Document kind must match the tool.' })
  }
  if (ok && 'evidence' in ok) {
    ok.evidence.forEach((e, i) => {
      if (e.investigationId !== r.investigationId) {
        ctx.addIssue({ code: 'custom', path: ['result', 'evidence', i, 'investigationId'], message: 'Evidence belongs to another investigation.' })
      }
    })
  }
})
export type ToolResult = z.infer<typeof ToolResult>
export type ToolResultStatus = ToolResult['result']['status']
