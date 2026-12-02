/**
 * Claims: what an agent wants to tell the homeowner, as structured
 * statements a deterministic verifier can check against evidence.
 *
 * A claim is NOT verified because it parses, nor because it cites an
 * evidence id. It becomes publishable only when a VerificationResult with
 * status `pass` covers it (see verification.ts and the publication gate).
 *
 * The closed union is itself a guardrail. There is no claim type for a
 * predicted outcome, a chance of winning, a guaranteed saving, or a
 * recommendation to appeal, sue or hire anyone. Such a claim cannot be
 * expressed, so it cannot be published.
 *
 * Distinctions the types enforce:
 *   - an estimate is labelled `estimate`, never an appraisal;
 *   - an exemption lead carries `eligibility: 'not-determined'`;
 *   - a record discrepancy is a `question-for-assessor`, never an
 *     established city error;
 *   - a homeowner statement is `homeowner-reported` and `verified: false`.
 *
 * Free-form `explanation` text is untrusted until semantic verification and
 * is never the source of a figure: the interface renders every number and
 * date from the typed fields, through src/lib/format.ts.
 */
import * as z from 'zod'
import { StatementTopic } from './case'
import { ExemptionLeadId, RecordCheckId } from './evidence'
import {
  AreaSource,
  CalendarDate,
  ClaimId,
  Condition,
  ConfidenceLevel,
  Count,
  EvidenceId,
  FiscalYear,
  LegalSourceId,
  LIMITS,
  MoneyValue,
  ParcelId,
  RangePosition,
  SALES_MINIMUM_COMPARABLES,
  SquareFeet,
  EQUITY_MINIMUM_COMPARABLES,
} from './primitives'

const ModelExplanation = z.strictObject({
  untrusted: z.literal(true),
  text: z.string().min(1).max(LIMITS.explanationChars),
})

const base = {
  claimId: ClaimId,
  /** The evidence the claim rests on. Must resolve in the trusted store; existence alone verifies nothing. */
  evidenceIds: z.array(EvidenceId).min(1).max(LIMITS.evidenceRefsPerClaim),
  /** Optional prose from the model. Untrusted; shown only after semantic verification. */
  explanation: ModelExplanation.optional(),
}

const parcelYear = { parcelId: ParcelId, fiscalYear: FiscalYear }

const AssessedValueClaim = z.strictObject({
  ...base,
  type: z.literal('assessed-value'),
  ...parcelYear,
  /** The January 1 the value is measured on. Every assessed value says which year it is. */
  valuationDate: CalendarDate,
  value: MoneyValue,
})

const EstimatedRangeClaim = z
  .strictObject({
    ...base,
    type: z.literal('estimated-value-range'),
    ...parcelYear,
    valuationDate: CalendarDate,
    low: MoneyValue,
    high: MoneyValue,
    comparableCount: Count.min(1),
    confidence: ConfidenceLevel,
    label: z.literal('estimate'),
  })
  .refine((c) => c.low.amount <= c.high.amount, { message: 'low must not exceed high', path: ['low'] })

/**
 * What the public record says about one attribute, e.g. "the city's record
 * lists 1,405 sq ft of living area". Lets a record figure be stated beside a
 * homeowner's conflicting statement without either replacing the other.
 */
const RecordedAttributeClaim = z.strictObject({
  ...base,
  type: z.literal('recorded-attribute'),
  ...parcelYear,
  attribute: z.discriminatedUnion('field', [
    z.strictObject({
      field: z.literal('floor-area'),
      value: z.strictObject({ unit: z.literal('sq-ft'), amount: SquareFeet }),
      areaSource: AreaSource,
    }),
    z.strictObject({ field: z.literal('year-built'), value: z.int().min(1600).max(2100) }),
    z.strictObject({ field: z.literal('condition'), value: Condition }),
    z.strictObject({ field: z.literal('residential-exemption-applied'), value: z.boolean() }),
  ]),
})

const ComparableCountClaim = z.strictObject({
  ...base,
  type: z.literal('comparable-count'),
  ...parcelYear,
  analysis: z.enum(['sales', 'equity']),
  value: z.strictObject({ unit: z.literal('comparables'), count: Count }),
})

const AssessmentPositionClaim = z.strictObject({
  ...base,
  type: z.literal('assessment-position'),
  ...parcelYear,
  analysis: z.enum(['sales', 'equity']),
  position: RangePosition,
})

const DifferenceAboveRangeClaim = z
  .strictObject({
    ...base,
    type: z.literal('difference-above-range'),
    ...parcelYear,
    value: MoneyValue,
  })
  .refine((c) => c.value.amount > 0, { message: 'Only a positive difference above the range is claimable.', path: ['value'] })

const RecordDiscrepancyClaim = z.strictObject({
  ...base,
  type: z.literal('record-discrepancy'),
  ...parcelYear,
  checkId: RecordCheckId,
  /** A question to put to the assessors, never a finding that the city erred. */
  characterization: z.literal('question-for-assessor'),
})

const ExemptionLeadClaim = z.strictObject({
  ...base,
  type: z.literal('exemption-lead'),
  ...parcelYear,
  leadId: ExemptionLeadId,
  status: z.enum(['applied', 'missing', 'worth-checking']),
  eligibility: z.literal('not-determined'),
})

const FilingDeadlineClaim = z.strictObject({
  ...base,
  type: z.literal('filing-deadline'),
  /** The fiscal year whose abatement application is due. */
  fiscalYear: FiscalYear,
  date: CalendarDate,
  dateType: z.literal('abatement-filing-deadline'),
  basis: z.literal('due-date-of-first-actual-bill'),
  timeZone: z.literal('America/New_York'),
  timing: z.enum(['upcoming', 'passed']),
  confirmOnBill: z.literal(true),
})

const AppealTimelineClaim = z.strictObject({
  ...base,
  type: z.literal('appeal-timeline'),
  ...parcelYear,
  milestone: z.enum(['deemed-denial', 'atb-petition-deadline']),
  date: CalendarDate,
  /** Counted from the filing date or a denial, never from February 1. */
  countedFrom: z.enum(['filing-date', 'written-denial', 'deemed-denial']),
  timeZone: z.literal('America/New_York'),
})

const AppealFeeClaim = z.strictObject({
  ...base,
  type: z.literal('appeal-fee'),
  ...parcelYear,
  value: MoneyValue,
  basis: z.literal('atb-entry-fee-schedule'),
})

const LegalFactClaim = z.strictObject({
  ...base,
  type: z.literal('legal-fact'),
  legalSourceId: LegalSourceId,
})

const HomeownerStatementClaim = z.strictObject({
  ...base,
  type: z.literal('homeowner-statement'),
  topic: StatementTopic,
  attribution: z.literal('homeowner-reported'),
  verified: z.literal(false),
})

/**
 * A statement that Donna cannot say something. Carries no estimate, range or
 * position. Each subject has trusted evidence to cite (C-02 checks which):
 *
 *   sales-valuation    a sales-valuation with status insufficient-sales, OR a
 *                      property-record whose dataset has no sale prices
 *   equity-comparison  an equity-comparison with status insufficient-data
 *   appeal-timeline    an appeal-timeline with status awaiting-filing-date
 *
 * What a parcel lookup could not find is a `parcel-lookup-outcome` claim.
 */
const InsufficientEvidenceClaim = z
  .strictObject({
    ...base,
    type: z.literal('insufficient-evidence'),
    subject: z.enum(['sales-valuation', 'equity-comparison', 'appeal-timeline']),
    found: Count.nullable(),
    needed: Count.nullable(),
  })
  .superRefine((c, ctx) => {
    if ((c.found === null) !== (c.needed === null)) {
      ctx.addIssue({ code: 'custom', path: ['found'], message: 'State both counts or neither.' })
    }
    if (c.found !== null && c.needed !== null && !(c.found < c.needed)) {
      ctx.addIssue({ code: 'custom', path: ['found'], message: 'Insufficient means fewer found than needed.' })
    }
    const minimum = c.subject === 'sales-valuation' ? SALES_MINIMUM_COMPARABLES : c.subject === 'equity-comparison' ? EQUITY_MINIMUM_COMPARABLES : null
    if (c.needed !== null && c.needed !== minimum) {
      ctx.addIssue({ code: 'custom', path: ['needed'], message: minimum === null ? 'A timeline counts nothing.' : `This analysis needs ${minimum}.` })
    }
  })

/**
 * What a parcel lookup established when it did not find the parcel. Must equal
 * the `conclusion` of the parcel-lookup-outcome evidence it cites; C-02 rejects
 * "absent" resting on an outcome that only established a local miss.
 */
const ParcelLookupOutcomeClaim = z
  .strictObject({
    ...base,
    type: z.literal('parcel-lookup-outcome'),
    ...parcelYear,
    conclusion: z.enum(['absent-from-authoritative-source', 'requested-year-unavailable', 'absence-not-established']),
    /** The years the sources do hold; only for requested-year-unavailable. */
    availableFiscalYears: z.array(FiscalYear).max(10),
  })
  .refine((c) => (c.conclusion === 'requested-year-unavailable') === (c.availableFiscalYears.length > 0), {
    message: 'Available years are stated exactly when the requested year is unavailable.',
    path: ['availableFiscalYears'],
  })

export const Claim = z.discriminatedUnion('type', [
  AssessedValueClaim,
  EstimatedRangeClaim,
  RecordedAttributeClaim,
  ComparableCountClaim,
  AssessmentPositionClaim,
  DifferenceAboveRangeClaim,
  RecordDiscrepancyClaim,
  ExemptionLeadClaim,
  FilingDeadlineClaim,
  AppealTimelineClaim,
  AppealFeeClaim,
  LegalFactClaim,
  HomeownerStatementClaim,
  InsufficientEvidenceClaim,
  ParcelLookupOutcomeClaim,
])
export type Claim = z.infer<typeof Claim>
export type ClaimType = Claim['type']
