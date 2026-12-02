/**
 * Evidence: the facts an investigation has gathered, each with where it came
 * from.
 *
 * Four kinds of provenance are kept distinct, because they carry different
 * weight and must be spoken about differently:
 *
 *   public-record              what the city's records say
 *   deterministic-calculation  what Donna's own code computed from records
 *   homeowner-statement        what the homeowner told us (unverified)
 *   legal-reference            a fact from src/lib/legal.ts
 *   tool-outcome               what a search found, failed to reach, or
 *                              could not establish (negative outcomes)
 *
 * TRUST. Evidence ids and provenance are issued by application code (the
 * tool registry, A-05), never by a model. A syntactically valid evidence id
 * proves nothing: a verifier must resolve every id in the trusted evidence
 * store for the investigation before treating it as genuine.
 *
 * NO RESTATED LAW. These schemas check shape and internal arithmetic only.
 * They never restate a legal figure (the February 1 rule, the 5:00 pm
 * cut-off, the fee schedule, the three-month periods); src/lib/legal.ts stays
 * the only place those live, and the deterministic verifier (C-02) checks
 * evidence against it.
 */
import * as z from 'zod'
import { DatasetRef, HomeownerStatement } from './case'
import {
  AreaSource,
  CalendarDate,
  CentsPerSqft,
  Condition,
  ConfidenceLevel,
  Count,
  EQUITY_MINIMUM_COMPARABLES,
  EvidenceId,
  FiniteNumber,
  FiscalYear,
  InvestigationId,
  LegalSourceId,
  LegalSourceRef,
  LIMITS,
  ParcelId,
  RangePosition,
  SALES_MINIMUM_COMPARABLES,
  SquareFeet,
  StatementId,
  ToolCallId,
  UntrustedText,
  UsdSigned,
  UsdWhole,
} from './primitives'

/* ------------------------------------------------------------------ *
 * Scope, provenance, limitations
 * ------------------------------------------------------------------ */

/** What the evidence is about: one parcel in one fiscal year, a fiscal year generally, or nothing property-specific. */
export const ParcelScope = z.strictObject({ kind: z.literal('parcel'), parcelId: ParcelId, fiscalYear: FiscalYear })
export const FiscalYearScope = z.strictObject({ kind: z.literal('fiscal-year'), fiscalYear: FiscalYear })
export const GeneralScope = z.strictObject({ kind: z.literal('general') })
export const EvidenceScope = z.discriminatedUnion('kind', [ParcelScope, FiscalYearScope, GeneralScope])
export type EvidenceScope = z.infer<typeof EvidenceScope>

/** The function in the analytical core that produced a calculation. See docs/AGENT_TOOL_MAPPING.md. */
export const CalculationId = z.enum([
  'valuation.valueBySales',
  'assess.assess',
  'recordCheck.checkRecord',
  'exemptions.exemptionLeads',
  'deadline.nextFilingDeadline',
  /** A past year's deadline, worked out by the A-05 adapter from deadline.ts helpers. */
  'deadline.filingDeadlineForYear',
  'deadline.appealTimeline',
  'legal.atbEntryFee',
])
export type CalculationId = z.infer<typeof CalculationId>

const PublicRecordProvenance = z.strictObject({
  kind: z.literal('public-record'),
  dataset: DatasetRef,
})

const calculationProvenance = <C extends CalculationId, D extends boolean, L extends boolean>(
  calculation: C,
  needs: { dataset: D; legal: L },
) =>
  z.strictObject({
    kind: z.literal('deterministic-calculation'),
    calculation: z.literal(calculation),
    dataset: (needs.dataset ? DatasetRef : z.null()) as D extends true ? typeof DatasetRef : z.ZodNull,
    legalSource: (needs.legal ? LegalSourceRef : z.null()) as L extends true ? typeof LegalSourceRef : z.ZodNull,
    /** Evidence this calculation consumed (e.g. a homeowner's filing date). */
    inputs: z.array(EvidenceId).max(LIMITS.evidenceRefsPerClaim),
  })

const HomeownerProvenance = z.strictObject({
  kind: z.literal('homeowner-statement'),
  statementId: StatementId,
})

const LegalProvenance = z.strictObject({
  kind: z.literal('legal-reference'),
  legalSource: LegalSourceRef,
})

/**
 * What a tool call established, including what it could NOT establish.
 * Issued by the registry for the call it ran, never by a model.
 */
const ToolOutcomeProvenance = z.strictObject({
  kind: z.literal('tool-outcome'),
  toolCallId: ToolCallId,
  tool: z.literal('lookupParcel'),
})

export const ProvenanceKind = z.enum([
  'public-record',
  'deterministic-calculation',
  'homeowner-statement',
  'legal-reference',
  'tool-outcome',
])
export type ProvenanceKind = z.infer<typeof ProvenanceKind>

/** Standing caveats. Codes, not prose: the interface words them. */
export const Limitation = z.enum([
  'estimate-not-appraisal',
  'range-not-point-value',
  'time-adjusted-only',
  'unadjusted-comparison',
  'equity-not-overvaluation',
  'disproportionate-high-legal-bar',
  'class-widened',
  'pool-incomplete',
  'record-check-is-question',
  'permit-text-untrusted',
  'lead-not-eligibility',
  'eligibility-rules-change',
  'holidays-not-modelled',
  'confirm-date-on-bill',
  'historical-year-deadline-passed',
  'unverified-homeowner-statement',
  'citywide-record-no-sales',
  /** Absence from the local extract (a few ZIPs) says nothing about the city. */
  'local-absence-not-citywide',
  /** A search failed or was incomplete, so absence was not established. */
  'absence-not-established',
  'synthetic-data',
])
export type Limitation = z.infer<typeof Limitation>

/* ------------------------------------------------------------------ *
 * Shared rules
 * ------------------------------------------------------------------ */

const base = {
  evidenceId: EvidenceId,
  investigationId: InvestigationId,
  /** The Boston calendar day the evidence was issued (the case's `asOf`). */
  issuedOn: CalendarDate,
  limitations: z.array(Limitation).max(18),
}

interface RuleInput {
  scope: z.infer<typeof EvidenceScope>
  provenance: { kind: string; dataset?: DatasetRef | null }
  limitations: Limitation[]
}

/** Rules every evidence item obeys, plus the limitations its type must always carry. */
function commonRules(required: readonly Limitation[]) {
  return (item: RuleInput, ctx: z.RefinementCtx) => {
    for (const code of required) {
      if (!item.limitations.includes(code)) {
        ctx.addIssue({ code: 'custom', path: ['limitations'], message: `This evidence must carry the "${code}" limitation.` })
      }
    }
    if (new Set(item.limitations).size !== item.limitations.length) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'Duplicate limitation.' })
    }
    const dataset = item.provenance.dataset
    if (dataset && item.scope.kind !== 'general' && dataset.fiscalYear !== item.scope.fiscalYear) {
      ctx.addIssue({
        code: 'custom',
        path: ['provenance', 'dataset', 'fiscalYear'],
        message: 'The dataset is for a different fiscal year than the evidence claims to describe.',
      })
    }
    if (dataset?.source === 'synthetic-fixture' && !item.limitations.includes('synthetic-data')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'Synthetic data must say so.' })
    }
  }
}

const isoLE = (a: string, b: string) => a <= b // valid YYYY-MM-DD strings order lexically

/* ------------------------------------------------------------------ *
 * 1. Property assessment record
 * ------------------------------------------------------------------ */

export const PropertyRecordData = z.strictObject({
  /** Street address, as the public record carries it. No owner name, ever. */
  address: z.string().min(1).max(200),
  zip: z.string().regex(/^[0-9]{5}$/).nullable(),
  landUse: z.string().min(1).max(20).nullable(),
  landUseDescription: z.string().min(1).max(100).nullable(),
  floorArea: SquareFeet.nullable(),
  areaSource: AreaSource.nullable(),
  yearBuilt: z.int().min(1600).max(2100).nullable(),
  yearRemodelled: z.int().min(1600).max(2100).nullable(),
  condition: Condition.nullable(),
  /** Total assessed value for the scope's fiscal year. */
  assessedTotal: UsdWhole.min(1),
  assessedLand: UsdWhole.nullable(),
  assessedBuilding: UsdWhole.nullable(),
  grossTax: UsdWhole.nullable(),
  residentialExemptionApplied: z.boolean().nullable(),
  ownerOccupiedOnRecord: z.boolean().nullable(),
  lotArea: Count.nullable(),
  bedrooms: Count.nullable(),
  /** Full baths plus half baths counted as a half. */
  bathrooms: z.number().min(0).multipleOf(0.5).nullable(),
  units: Count.nullable(),
  /** The January 1 the assessed value is measured on. */
  valuationDate: CalendarDate,
})

export const PropertyRecordEvidence = z
  .strictObject({
    ...base,
    type: z.literal('property-record'),
    scope: ParcelScope,
    provenance: PublicRecordProvenance,
    data: PropertyRecordData,
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    if ((e.data.floorArea === null) !== (e.data.areaSource === null)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'areaSource'], message: 'A floor area must say which measurement it is.' })
    }
    if (e.data.valuationDate !== e.provenance.dataset.valuationDate) {
      ctx.addIssue({ code: 'custom', path: ['data', 'valuationDate'], message: 'Valuation date must match the dataset.' })
    }
    if (!e.provenance.dataset.hasSalePrices && !e.limitations.includes('citywide-record-no-sales')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'A record from a source without sales must say so.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 2. Comparable-sales valuation
 * ------------------------------------------------------------------ */

export const ComparableSale = z.strictObject({
  parcelId: ParcelId,
  saleDate: CalendarDate,
  salePrice: UsdWhole.min(1),
  adjustedPrice: UsdWhole,
  monthsBeforeValuation: FiniteNumber.min(0),
  miles: FiniteNumber.min(0).nullable(),
})

export const SalesValued = z.strictObject({
  status: z.literal('valued'),
  valuationDate: CalendarDate,
  method: z.enum(['regression-adjusted', 'time-adjusted', 'unadjusted']),
  comparableCount: Count.min(1).max(LIMITS.comparablesPerValuation),
  /** TUNING.minComps in valuation.ts. */
  minimumRequired: z.literal(SALES_MINIMUM_COMPARABLES),
  windowMonths: z.int().min(1).max(120),
  range: z.strictObject({ low: UsdWhole, high: UsdWhole }),
  /** The middle of the adjusted sales. An estimate, never an appraisal. */
  indicatedValue: UsdWhole,
  assessedValue: UsdWhole.min(1),
  position: RangePosition,
  /** assessedValue − range.high, signed. */
  assessedMinusHigh: UsdSigned,
  /** How far above the top of the range, or 0 when not above it. */
  aboveRangeBy: UsdWhole,
  confidence: ConfidenceLevel,
  taxAtStake: UsdWhole.nullable(),
  comparables: z.array(ComparableSale).max(LIMITS.comparablesPerValuation),
})

/**
 * Too few sales. Carries counts only: no range, no indicated value, no
 * position. The strict object rejects any of them.
 */
export const SalesInsufficient = z.strictObject({
  status: z.literal('insufficient-sales'),
  valuationDate: CalendarDate,
  found: Count,
  minimumRequired: z.literal(SALES_MINIMUM_COMPARABLES),
  windowMonths: z.int().min(1).max(120),
})

export const SalesValuationEvidence = z
  .strictObject({
    ...base,
    type: z.literal('sales-valuation'),
    scope: ParcelScope,
    provenance: calculationProvenance('valuation.valueBySales', { dataset: true, legal: false }),
    data: z.discriminatedUnion('status', [SalesValued, SalesInsufficient]),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    const d = e.data
    const at = (field: string) => ['data', field]
    if (!e.provenance.dataset.hasSalePrices) {
      ctx.addIssue({ code: 'custom', path: ['provenance', 'dataset'], message: 'A sales comparison needs a dataset with sale prices.' })
    }
    if (d.valuationDate !== e.provenance.dataset.valuationDate) {
      ctx.addIssue({ code: 'custom', path: at('valuationDate'), message: 'Valuation date must match the dataset.' })
    }
    if (d.status === 'insufficient-sales') {
      if (d.found >= d.minimumRequired) {
        ctx.addIssue({ code: 'custom', path: at('found'), message: 'Insufficient means fewer than the minimum were found.' })
      }
      return
    }
    for (const code of ['estimate-not-appraisal', 'range-not-point-value'] as const) {
      if (!e.limitations.includes(code)) {
        ctx.addIssue({ code: 'custom', path: ['limitations'], message: `A valuation must carry the "${code}" limitation.` })
      }
    }
    if (d.method === 'time-adjusted' && !e.limitations.includes('time-adjusted-only')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'A time-adjusted valuation must say so.' })
    }
    if (d.method === 'unadjusted' && !e.limitations.includes('unadjusted-comparison')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'An unadjusted comparison must say so.' })
    }
    if (d.comparableCount < d.minimumRequired) {
      ctx.addIssue({ code: 'custom', path: at('comparableCount'), message: 'A valuation needs at least the minimum number of comparables.' })
    }
    if (d.comparables.length !== d.comparableCount) {
      ctx.addIssue({ code: 'custom', path: at('comparables'), message: 'comparableCount must equal the comparables listed.' })
    }
    if (!(d.range.low <= d.indicatedValue && d.indicatedValue <= d.range.high)) {
      ctx.addIssue({ code: 'custom', path: at('range'), message: 'The indicated value must lie inside the range.' })
    }
    if (d.assessedMinusHigh !== d.assessedValue - d.range.high) {
      ctx.addIssue({ code: 'custom', path: at('assessedMinusHigh'), message: 'Must equal assessedValue − range.high.' })
    }
    const expected =
      d.assessedValue > d.range.high ? 'above-range' : d.assessedValue < d.range.low ? 'below-range' : 'within-range'
    if (d.position !== expected) {
      ctx.addIssue({ code: 'custom', path: at('position'), message: `Position must be ${expected} for these figures.` })
    }
    if (d.aboveRangeBy !== Math.max(0, d.assessedValue - d.range.high)) {
      ctx.addIssue({ code: 'custom', path: at('aboveRangeBy'), message: 'Must be the amount above the top of the range, or 0.' })
    }
    if (d.taxAtStake !== null && d.position !== 'above-range') {
      ctx.addIssue({ code: 'custom', path: at('taxAtStake'), message: 'Tax at stake exists only above the range.' })
    }
    // valueBySales keeps one sale per parcel (oneEach in valuation.ts), so a parcel appears once.
    const comparableParcels = new Set<string>()
    d.comparables.forEach((c, i) => {
      if (comparableParcels.has(c.parcelId)) {
        ctx.addIssue({ code: 'custom', path: [...at('comparables'), i, 'parcelId'], message: 'A parcel counts once as a comparable.' })
      }
      comparableParcels.add(c.parcelId)
      if (!isoLE(c.saleDate, d.valuationDate)) {
        ctx.addIssue({ code: 'custom', path: [...at('comparables'), i, 'saleDate'], message: 'A comparable sale must precede the valuation date.' })
      }
      if (e.scope.kind === 'parcel' && c.parcelId === e.scope.parcelId) {
        ctx.addIssue({ code: 'custom', path: [...at('comparables'), i, 'parcelId'], message: 'A property is not its own comparable.' })
      }
    })
  })

/* ------------------------------------------------------------------ *
 * 3. Assessment equity comparison (supporting material only)
 * ------------------------------------------------------------------ */

export const EquityScored = z.strictObject({
  status: z.literal('scored'),
  comparableCount: Count.min(1),
  /** MIN_COMPS in assess.ts. */
  minimumRequired: z.literal(EQUITY_MINIMUM_COMPARABLES),
  subjectRate: CentsPerSqft,
  medianRate: CentsPerSqft,
  rangeLowRate: CentsPerSqft,
  rangeHighRate: CentsPerSqft,
  ratio: FiniteNumber.positive(),
  /** True only above the top of the range AND past the ratio threshold. */
  outOfLine: z.boolean(),
  classWidened: z.boolean(),
  poolComplete: z.boolean(),
  areaSource: AreaSource,
  confidence: ConfidenceLevel,
})

export const EquityInsufficient = z.strictObject({
  status: z.literal('insufficient-data'),
  comparableCount: Count,
  minimumRequired: z.literal(EQUITY_MINIMUM_COMPARABLES),
  reason: z.enum(['no-floor-area', 'too-few-comparables']),
})

export const EquityEvidence = z
  .strictObject({
    ...base,
    type: z.literal('equity-comparison'),
    scope: ParcelScope,
    provenance: calculationProvenance('assess.assess', { dataset: true, legal: false }),
    data: z.discriminatedUnion('status', [EquityScored, EquityInsufficient]),
  })
  .superRefine((e, ctx) => {
    commonRules(['equity-not-overvaluation', 'disproportionate-high-legal-bar'])(e, ctx)
    const d = e.data
    if (d.status === 'insufficient-data') {
      if (d.reason === 'too-few-comparables' && d.comparableCount >= d.minimumRequired) {
        ctx.addIssue({ code: 'custom', path: ['data', 'comparableCount'], message: 'Too few means fewer than the minimum.' })
      }
      // assess.ts returns compCount 0 when the record has no floor area.
      if (d.reason === 'no-floor-area' && d.comparableCount !== 0) {
        ctx.addIssue({ code: 'custom', path: ['data', 'comparableCount'], message: 'No floor area means nothing was compared.' })
      }
      return
    }
    if (d.comparableCount < d.minimumRequired) {
      ctx.addIssue({ code: 'custom', path: ['data', 'comparableCount'], message: 'Scored needs at least the minimum.' })
    }
    if (!(d.rangeLowRate <= d.medianRate && d.medianRate <= d.rangeHighRate)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'medianRate'], message: 'The median must lie inside the range.' })
    }
    // Rates are rounded to the cent, so a subject a fraction of a cent above the top can tie it.
    if (d.outOfLine && d.subjectRate < d.rangeHighRate) {
      ctx.addIssue({ code: 'custom', path: ['data', 'outOfLine'], message: 'Out of line only above the top of the range.' })
    }
    if (d.classWidened && !e.limitations.includes('class-widened')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'A widened class must say so.' })
    }
    if (!d.poolComplete && !e.limitations.includes('pool-incomplete')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'An incomplete pool must say so.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 4. Assessment history
 * ------------------------------------------------------------------ */

export const AssessmentHistoryEvidence = z
  .strictObject({
    ...base,
    type: z.literal('assessment-history'),
    scope: ParcelScope,
    provenance: PublicRecordProvenance,
    data: z.strictObject({
      /** Newest first, one entry per fiscal year. */
      entries: z
        .array(z.strictObject({ fiscalYear: FiscalYear, assessedTotal: UsdWhole }))
        .min(1)
        .max(LIMITS.historyEntries),
    }),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    const years = e.data.entries.map((x) => x.fiscalYear)
    for (let i = 1; i < years.length; i++) {
      if (years[i] >= years[i - 1]) {
        ctx.addIssue({ code: 'custom', path: ['data', 'entries', i], message: 'History must be strictly newest first.' })
      }
    }
    if (years[0] > e.scope.fiscalYear) {
      ctx.addIssue({ code: 'custom', path: ['data', 'entries', 0], message: 'History cannot run past the scope year.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 5. Permits
 * ------------------------------------------------------------------ */

export const PermitItem = z.strictObject({
  issuedOn: CalendarDate,
  workType: UntrustedText.nullable(),
  description: UntrustedText.nullable(),
  declaredValue: UsdWhole.nullable(),
  squareFeet: Count.nullable(),
})

export const PermitEvidence = z
  .strictObject({
    ...base,
    type: z.literal('permits'),
    scope: ParcelScope,
    provenance: PublicRecordProvenance,
    data: z.strictObject({ permits: z.array(PermitItem).max(LIMITS.permitsPerParcel) }),
  })
  .superRefine(commonRules(['permit-text-untrusted']))

/* ------------------------------------------------------------------ *
 * 6. Record checks
 * ------------------------------------------------------------------ */

/** One check from recordCheck.ts, as structured facts. The question wording stays in the app. */
export const RecordCheckItem = z.discriminatedUnion('checkId', [
  z.strictObject({ checkId: z.literal('no-area'), severity: z.literal('flag') }),
  z.strictObject({
    checkId: z.literal('area-outlier'),
    severity: z.literal('ask'),
    recordedArea: SquareFeet,
    typicalArea: SquareFeet,
    direction: z.enum(['larger', 'smaller']),
  }),
  z.strictObject({ checkId: z.literal('condition'), severity: z.literal('ask'), recordedCondition: z.enum(['G', 'VG', 'E']) }),
  z.strictObject({ checkId: z.literal('remodel'), severity: z.literal('ask'), remodelYear: z.int().min(1600).max(2100) }),
  z.strictObject({
    checkId: z.literal('permit-remodel'),
    severity: z.literal('ask'),
    permitIssuedOn: CalendarDate,
    remodelYear: z.int().min(1600).max(2100),
  }),
  z.strictObject({
    checkId: z.literal('permit-no-remodel'),
    severity: z.literal('ask'),
    permitIssuedOn: CalendarDate,
    declaredValue: UsdWhole,
  }),
  z.strictObject({
    checkId: z.literal('jump'),
    severity: z.literal('flag'),
    fromFiscalYear: FiscalYear,
    toFiscalYear: FiscalYear,
    fromValue: UsdWhole.min(1),
    toValue: UsdWhole,
    /** Rounded, as recordCheck.ts reports it. */
    changePercent: z.int(),
  }),
  z.strictObject({ checkId: z.literal('no-residential-exemption'), severity: z.literal('flag') }),
])
export type RecordCheckItem = z.infer<typeof RecordCheckItem>

/** The check ids above, as an enum claims can reference. Kept equal to the union by a test. */
export const RecordCheckId = z.enum([
  'no-area',
  'area-outlier',
  'condition',
  'remodel',
  'permit-remodel',
  'permit-no-remodel',
  'jump',
  'no-residential-exemption',
])
export type RecordCheckId = z.infer<typeof RecordCheckId>

export const RecordCheckEvidence = z
  .strictObject({
    ...base,
    type: z.literal('record-checks'),
    scope: ParcelScope,
    provenance: calculationProvenance('recordCheck.checkRecord', { dataset: true, legal: false }),
    data: z.strictObject({ checks: z.array(RecordCheckItem).max(12) }),
  })
  .superRefine((e, ctx) => {
    commonRules(['record-check-is-question'])(e, ctx)
    e.data.checks.forEach((c, i) => {
      if (c.checkId === 'jump' && !(c.fromFiscalYear < c.toFiscalYear && c.toValue > c.fromValue)) {
        ctx.addIssue({ code: 'custom', path: ['data', 'checks', i], message: 'A jump runs forward in time and upward in value.' })
      }
    })
  })

/* ------------------------------------------------------------------ *
 * 7. Exemption leads
 * ------------------------------------------------------------------ */

export const ExemptionLeadId = z.enum(['residential', '41c', '17d', 'veteran', 'blind', 'hardship', 'workoff'])
export type ExemptionLeadId = z.infer<typeof ExemptionLeadId>

export const ExemptionLeadEvidence = z
  .strictObject({
    ...base,
    type: z.literal('exemption-leads'),
    scope: ParcelScope,
    provenance: calculationProvenance('exemptions.exemptionLeads', { dataset: true, legal: false }),
    data: z.strictObject({
      leads: z
        .array(
          z.strictObject({
            leadId: ExemptionLeadId,
            status: z.enum(['applied', 'missing', 'worth-checking']),
            basis: z.enum(['record', 'record-and-homeowner-statement', 'general-information']),
          }),
        )
        .min(1)
        .max(10),
      /** Donna never determines eligibility. A lead is something to look into. */
      eligibilityDetermined: z.literal(false),
    }),
  })
  .superRefine((e, ctx) => {
    commonRules(['lead-not-eligibility'])(e, ctx)
    const seen = new Set<string>()
    e.data.leads.forEach((l, i) => {
      if (seen.has(l.leadId)) ctx.addIssue({ code: 'custom', path: ['data', 'leads', i], message: 'Duplicate lead.' })
      seen.add(l.leadId)
    })
  })

/* ------------------------------------------------------------------ *
 * 8. Filing deadline
 * ------------------------------------------------------------------ */

export const FilingDeadlineEvidence = z
  .strictObject({
    ...base,
    type: z.literal('filing-deadline'),
    scope: FiscalYearScope,
    provenance: z.discriminatedUnion('calculation', [
      calculationProvenance('deadline.nextFilingDeadline', { dataset: false, legal: true }),
      calculationProvenance('deadline.filingDeadlineForYear', { dataset: false, legal: true }),
    ]),
    data: z.strictObject({
      /** The operative date, after any weekend roll. */
      deadline: CalendarDate,
      /** The date before the roll. */
      nominal: CalendarDate,
      rolled: z.boolean(),
      /** The cut-off clock time, Boston time. The hour comes from legal.ts. */
      cutoff: z.strictObject({ hour: z.int().min(0).max(23), timeZone: z.literal('America/New_York') }),
      /** Whether the deadline had passed on `computedFrom`. */
      timing: z.enum(['upcoming', 'passed']),
      computedFrom: CalendarDate,
    }),
  })
  .superRefine((e, ctx) => {
    commonRules(['holidays-not-modelled', 'confirm-date-on-bill'])(e, ctx)
    const d = e.data
    if (d.rolled !== (d.deadline !== d.nominal)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'rolled'], message: 'rolled must say whether the date moved.' })
    }
    if (!isoLE(d.nominal, d.deadline)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'deadline'], message: 'A deadline only rolls forward.' })
    }
    if (d.computedFrom !== e.issuedOn) {
      ctx.addIssue({ code: 'custom', path: ['data', 'computedFrom'], message: 'A deadline is computed from the day it is issued (the case asOf).' })
    }
    const passed = d.deadline < d.computedFrom
    if ((d.timing === 'passed') !== passed) {
      ctx.addIssue({ code: 'custom', path: ['data', 'timing'], message: 'timing must agree with the dates.' })
    }
    if (d.timing === 'passed' && !e.limitations.includes('historical-year-deadline-passed')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'A passed deadline must say so.' })
    }
    if (d.timing === 'passed' && e.provenance.calculation === 'deadline.nextFilingDeadline') {
      ctx.addIssue({ code: 'custom', path: ['provenance'], message: 'nextFilingDeadline never returns a passed date.' })
    }
    if (e.provenance.legalSource.legalSourceId !== 'legal.FILING_CUTOFF_HOUR_ET') {
      ctx.addIssue({ code: 'custom', path: ['provenance', 'legalSource'], message: 'A filing deadline cites the cut-off fact.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 9. Appeal timeline
 * ------------------------------------------------------------------ */

/**
 * Dates after filing run from the FILING DATE. Before one is known there are
 * no dates at all: `awaiting-filing-date` records that, and is the evidence an
 * insufficient-evidence claim about the timeline cites. There is deliberately
 * no variant for "projected" dates.
 */
export const TimelineComputed = z.strictObject({
  status: z.literal('computed'),
  filedOn: CalendarDate,
  deemedDeniedOn: CalendarDate,
  writtenDenialOn: CalendarDate.nullable(),
  atbPetitionBy: CalendarDate,
  atbCountedFrom: z.enum(['written-denial', 'deemed-denial']),
})

export const TimelineAwaitingFilingDate = z.strictObject({ status: z.literal('awaiting-filing-date') })

export const AppealTimelineEvidence = z
  .strictObject({
    ...base,
    type: z.literal('appeal-timeline'),
    scope: ParcelScope,
    provenance: calculationProvenance('deadline.appealTimeline', { dataset: false, legal: true }),
    data: z.discriminatedUnion('status', [TimelineComputed, TimelineAwaitingFilingDate]),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    const d = e.data
    if (d.status === 'awaiting-filing-date') {
      if (e.provenance.inputs.length !== 0) {
        ctx.addIssue({ code: 'custom', path: ['provenance', 'inputs'], message: 'Nothing was computed, so nothing was consumed.' })
      }
      return
    }
    if (!e.limitations.includes('unverified-homeowner-statement')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'Dates from a homeowner-reported filing must say so.' })
    }
    if (e.provenance.inputs.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['provenance', 'inputs'], message: 'The filing date must come from recorded evidence.' })
    }
    if (!(d.filedOn < d.deemedDeniedOn)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'deemedDeniedOn'], message: 'Deemed denial follows filing.' })
    }
    if ((d.writtenDenialOn === null) !== (d.atbCountedFrom === 'deemed-denial')) {
      ctx.addIssue({ code: 'custom', path: ['data', 'atbCountedFrom'], message: 'Counted from the written denial exactly when there is one.' })
    }
    if (d.writtenDenialOn !== null && !isoLE(d.filedOn, d.writtenDenialOn)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'writtenDenialOn'], message: 'A denial cannot precede filing.' })
    }
    const from = d.writtenDenialOn ?? d.deemedDeniedOn
    if (!(from < d.atbPetitionBy)) {
      ctx.addIssue({ code: 'custom', path: ['data', 'atbPetitionBy'], message: 'The petition deadline follows the denial.' })
    }
    // Evidence cannot be issued before the facts it was computed from were known.
    if (e.issuedOn < d.filedOn || (d.writtenDenialOn !== null && e.issuedOn < d.writtenDenialOn)) {
      ctx.addIssue({ code: 'custom', path: ['issuedOn'], message: 'Issued before the filing or denial it counts from.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 10. Appellate Tax Board entry fee
 * ------------------------------------------------------------------ */

export const AppealFeeEvidence = z
  .strictObject({
    ...base,
    type: z.literal('appeal-fee'),
    scope: ParcelScope,
    provenance: calculationProvenance('legal.atbEntryFee', { dataset: true, legal: true }),
    data: z.strictObject({ assessedValue: UsdWhole.min(1), amount: UsdWhole }),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    if (e.provenance.legalSource.legalSourceId !== 'legal.atbEntryFee') {
      ctx.addIssue({ code: 'custom', path: ['provenance', 'legalSource'], message: 'A fee cites the fee schedule.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 11. Approved legal fact
 * ------------------------------------------------------------------ */

export const LegalFactEvidence = z
  .strictObject({
    ...base,
    type: z.literal('legal-fact'),
    scope: GeneralScope,
    provenance: LegalProvenance,
    data: z.strictObject({ legalSourceId: LegalSourceId }),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    if (e.data.legalSourceId !== e.provenance.legalSource.legalSourceId) {
      ctx.addIssue({ code: 'custom', path: ['data', 'legalSourceId'], message: 'Must match the cited source.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 12. Homeowner statement
 * ------------------------------------------------------------------ */

export const HomeownerStatementEvidence = z
  .strictObject({
    ...base,
    type: z.literal('homeowner-statement'),
    scope: z.discriminatedUnion('kind', [ParcelScope, GeneralScope]),
    provenance: HomeownerProvenance,
    data: HomeownerStatement,
  })
  .superRefine((e, ctx) => {
    commonRules(['unverified-homeowner-statement'])(e, ctx)
    if (e.data.statementId !== e.provenance.statementId) {
      ctx.addIssue({ code: 'custom', path: ['provenance', 'statementId'], message: 'Must match the statement.' })
    }
    if (e.issuedOn < e.data.recordedOn) {
      ctx.addIssue({ code: 'custom', path: ['issuedOn'], message: 'A statement cannot be issued as evidence before it was recorded.' })
    }
    const scopeParcel = e.scope.kind === 'parcel' ? e.scope.parcelId : null
    if (e.data.parcelId !== scopeParcel) {
      ctx.addIssue({ code: 'custom', path: ['scope'], message: 'Scope must match the statement’s parcel.' })
    }
  })

/* ------------------------------------------------------------------ *
 * 13. Parcel lookup outcome (negative outcomes included)
 * ------------------------------------------------------------------ */

/** The role a source plays. Its dataset may be `synthetic-fixture` in tests. */
export const LookupSource = z.enum(['local-extract', 'analyze-boston-ckan'])
export type LookupSource = z.infer<typeof LookupSource>

/**
 * What one source said about the requested parcel and fiscal year. Kept per
 * source, because "absent from the Allston extract" and "absent from the
 * city's records" are different facts, and "could not reach the city" is not
 * a fact about the parcel at all.
 */
export const SourceOutcome = z.discriminatedUnion('status', [
  /** The parcel is in this source for the requested year. */
  z.strictObject({ source: LookupSource, status: z.literal('found'), dataset: DatasetRef }),
  /** The source was searched successfully and completely for the requested year; the parcel is not in it. */
  z.strictObject({ source: LookupSource, status: z.literal('absent'), dataset: DatasetRef }),
  /** The source was reached but does not hold the requested fiscal year. */
  z.strictObject({
    source: LookupSource,
    status: z.literal('year-unavailable'),
    availableFiscalYears: z.array(FiscalYear).min(1).max(10),
  }),
  /** The source could not be searched. Proves nothing about the parcel. */
  z.strictObject({
    source: LookupSource,
    status: z.literal('unavailable'),
    reason: z.enum(['source-unreachable', 'rate-limited', 'timeout']),
  }),
  /** A search ran but cannot support absence (truncated, or the query was not one the source answers). */
  z.strictObject({
    source: LookupSource,
    status: z.literal('incomplete'),
    reason: z.enum(['results-truncated', 'unsupported-query']),
  }),
  /** Not searched at all. */
  z.strictObject({
    source: LookupSource,
    status: z.literal('not-searched'),
    reason: z.enum(['outside-coverage', 'disabled']),
  }),
])
export type SourceOutcome = z.infer<typeof SourceOutcome>

/**
 * What the lookup established, derived from the source outcomes by a fixed rule
 * the schema enforces. Each conclusion is scoped to what was actually observed:
 *
 *   found                            some source returned the record for the requested year
 *   absent-from-authoritative-source the citywide source was searched completely for the requested
 *                                    year and the parcel is not there. Scoped by its name to that
 *                                    source; the local extract is a subset of it.
 *   requested-year-unavailable       BOTH applicable sources (the local extract and the citywide
 *                                    records) were reached and neither holds the requested year.
 *                                    It says "not available from the sources examined", never "not
 *                                    published": a source's holdings establish nothing about
 *                                    publication.
 *   absence-not-established          anything else. A source that was not searched (for any reason,
 *                                    including `outside-coverage` or `disabled`), unreachable or
 *                                    incompletely searched is UNRESOLVED: it may hold the record or
 *                                    the year, so it can never support a negative conclusion.
 *
 * Absence from the local extract alone NEVER establishes absence: it covers a few ZIPs.
 */
export const LookupConclusion = z.enum([
  'found',
  'absent-from-authoritative-source',
  'requested-year-unavailable',
  'absence-not-established',
])
export type LookupConclusion = z.infer<typeof LookupConclusion>

export function deriveLookupConclusion(sources: readonly SourceOutcome[]): LookupConclusion {
  if (sources.some((o) => o.status === 'found')) return 'found'
  const city = sources.find((o) => o.source === 'analyze-boston-ckan')
  if (city?.status === 'absent') return 'absent-from-authoritative-source'
  // Every applicable source must have been reached and lack the year. An unresolved
  // source (not searched, disabled, unreachable, incomplete) leaves the year unresolved.
  const local = sources.find((o) => o.source === 'local-extract')
  if (city?.status === 'year-unavailable' && local?.status === 'year-unavailable') return 'requested-year-unavailable'
  return 'absence-not-established'
}

export const ParcelLookupOutcomeEvidence = z
  .strictObject({
    ...base,
    type: z.literal('parcel-lookup-outcome'),
    /** The parcel and fiscal year that were REQUESTED, whether or not they exist. */
    scope: ParcelScope,
    provenance: ToolOutcomeProvenance,
    data: z.strictObject({
      sources: z.array(SourceOutcome).min(1).max(2),
      conclusion: LookupConclusion,
    }),
  })
  .superRefine((e, ctx) => {
    commonRules([])(e, ctx)
    const { sources, conclusion } = e.data
    const roles = new Set<string>()
    sources.forEach((o, i) => {
      const at = ['data', 'sources', i]
      if (roles.has(o.source)) ctx.addIssue({ code: 'custom', path: at, message: 'One outcome per source.' })
      roles.add(o.source)
      if (o.status === 'found' || o.status === 'absent') {
        if (o.dataset.source !== o.source && o.dataset.source !== 'synthetic-fixture') {
          ctx.addIssue({ code: 'custom', path: [...at, 'dataset'], message: 'The dataset is not the source named.' })
        }
        if (o.dataset.fiscalYear !== e.scope.fiscalYear) {
          ctx.addIssue({ code: 'custom', path: [...at, 'dataset', 'fiscalYear'], message: 'Searched a different fiscal year from the one requested.' })
        }
        if (o.dataset.source === 'synthetic-fixture' && !e.limitations.includes('synthetic-data')) {
          ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'Synthetic data must say so.' })
        }
      }
      if (o.status === 'year-unavailable' && o.availableFiscalYears.includes(e.scope.fiscalYear)) {
        ctx.addIssue({ code: 'custom', path: [...at, 'availableFiscalYears'], message: 'The requested year cannot be both unavailable and available.' })
      }
    })
    const derived = deriveLookupConclusion(sources)
    if (conclusion !== derived) {
      ctx.addIssue({ code: 'custom', path: ['data', 'conclusion'], message: `These source outcomes establish "${derived}".` })
    }
    const localAbsent = sources.some((o) => o.source === 'local-extract' && o.status === 'absent')
    if (localAbsent && conclusion !== 'found' && !e.limitations.includes('local-absence-not-citywide')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'A local miss must say it is not a citywide miss.' })
    }
    if (conclusion === 'absence-not-established' && !e.limitations.includes('absence-not-established')) {
      ctx.addIssue({ code: 'custom', path: ['limitations'], message: 'An unestablished absence must say so.' })
    }
  })

/* ------------------------------------------------------------------ *
 * The union
 * ------------------------------------------------------------------ */

export const Evidence = z.discriminatedUnion('type', [
  PropertyRecordEvidence,
  SalesValuationEvidence,
  EquityEvidence,
  AssessmentHistoryEvidence,
  PermitEvidence,
  RecordCheckEvidence,
  ExemptionLeadEvidence,
  FilingDeadlineEvidence,
  AppealTimelineEvidence,
  AppealFeeEvidence,
  LegalFactEvidence,
  HomeownerStatementEvidence,
  ParcelLookupOutcomeEvidence,
])
export type Evidence = z.infer<typeof Evidence>
export type EvidenceType = Evidence['type']

/** Which provenance each evidence type may have. Fixed by the schemas above; exported for documentation and tests. */
export const PROVENANCE_OF: Readonly<Record<EvidenceType, ProvenanceKind>> = {
  'property-record': 'public-record',
  'sales-valuation': 'deterministic-calculation',
  'equity-comparison': 'deterministic-calculation',
  'assessment-history': 'public-record',
  permits: 'public-record',
  'record-checks': 'deterministic-calculation',
  'exemption-leads': 'deterministic-calculation',
  'filing-deadline': 'deterministic-calculation',
  'appeal-timeline': 'deterministic-calculation',
  'appeal-fee': 'deterministic-calculation',
  'legal-fact': 'legal-reference',
  'homeowner-statement': 'homeowner-statement',
  'parcel-lookup-outcome': 'tool-outcome',
}
