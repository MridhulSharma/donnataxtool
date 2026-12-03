/**
 * Shared primitives for the agent contracts.
 *
 * Every schema here is the single source of truth for both its TypeScript
 * type (`z.infer`) and its runtime check. Nothing coerces: a number is never
 * turned into a string, a string is never trimmed, a malformed id is never
 * "repaired". What does not match is rejected.
 *
 * This module uses no DOM, no Node API and no time zone, so it runs the same
 * in the browser, in a Node backend and in a serverless function.
 */
import * as z from 'zod'

/* ------------------------------------------------------------------ *
 * Bounds
 * ------------------------------------------------------------------ */

/** Upper bounds on collections and strings. A wire message has a size, always. */
/**
 * The comparable minimums of the two analyses. They differ, and confusing
 * them is a known error (a sales abstention reported as "5 needed"), so each
 * schema pins its own. shared/tests/alignment.test.ts checks them against
 * the functions that apply them.
 */
/** valueBySales: TUNING.minComps in src/lib/valuation.ts. */
export const SALES_MINIMUM_COMPARABLES = 3
/** assess (equity): MIN_COMPS in src/lib/assess.ts. */
export const EQUITY_MINIMUM_COMPARABLES = 5

export const LIMITS = {
  /** Encoded size of one request from the browser to the backend. */
  clientRequestBytes: 16 * 1024,
  /** Encoded size of one event, tool result or verification result. */
  messageBytes: 512 * 1024,
  /** A homeowner's free-text message to the agent. */
  homeownerMessageChars: 2000,
  /** An address search typed by the homeowner. */
  addressQueryChars: 120,
  /** Any piece of untrusted external text carried as data (permit text). */
  untrustedTextChars: 500,
  /** A model's free-form explanation attached to a claim. */
  explanationChars: 1000,
  /** A generated document (case summary, evidence packet). */
  documentChars: 40_000,
  evidencePerMessage: 50,
  claimsPerMessage: 50,
  evidenceRefsPerClaim: 20,
  statementsPerCase: 50,
  questionsPerCase: 20,
  candidatesPerLookup: 25,
  comparablesPerValuation: 8,
  permitsPerParcel: 50,
  historyEntries: 40,
  eventsPerStream: 500,
  validationIssuesReported: 20,
} as const

/* ------------------------------------------------------------------ *
 * Identifiers
 * ------------------------------------------------------------------ */

/**
 * A Boston parcel id: exactly ten ASCII digits, kept as a string.
 *
 * The first two digits are the ward, so ids in wards 01–09 begin with a zero
 * and must never pass through a number. Every one of the 4,284 records in
 * src/data/parcels.json is ten digits. A short, long, spaced or hyphenated id
 * is rejected, never padded or trimmed: guessing the nearest parcel is how a
 * homeowner ends up reading someone else's assessment.
 */
export const ParcelId = z
  .string()
  .regex(/^[0-9]{10}$/, 'A parcel id is exactly ten digits.')
  .brand<'ParcelId'>()
export type ParcelId = z.infer<typeof ParcelId>

/** An application-issued opaque id with a fixed prefix, so ids of different kinds cannot be swapped. */
const prefixedId = <B extends string>(prefix: string, _brand: B) =>
  z
    .string()
    .regex(
      new RegExp(`^${prefix}_[A-Za-z0-9_-]{6,64}$`),
      `Expected an id of the form ${prefix}_<6–64 letters, digits, _ or ->.`,
    )
    .brand<B>()

export const SessionId = prefixedId('ses', 'SessionId')
export type SessionId = z.infer<typeof SessionId>
export const InvestigationId = prefixedId('inv', 'InvestigationId')
export type InvestigationId = z.infer<typeof InvestigationId>
export const ToolCallId = prefixedId('call', 'ToolCallId')
export type ToolCallId = z.infer<typeof ToolCallId>
export const EvidenceId = prefixedId('ev', 'EvidenceId')
export type EvidenceId = z.infer<typeof EvidenceId>
export const ClaimId = prefixedId('clm', 'ClaimId')
export type ClaimId = z.infer<typeof ClaimId>
export const EventId = prefixedId('evt', 'EventId')
export type EventId = z.infer<typeof EventId>
export const StatementId = prefixedId('stm', 'StatementId')
export type StatementId = z.infer<typeof StatementId>
export const QuestionId = prefixedId('qst', 'QuestionId')
export type QuestionId = z.infer<typeof QuestionId>
export const VerificationId = prefixedId('ver', 'VerificationId')
export type VerificationId = z.infer<typeof VerificationId>

/**
 * Names one build of one dataset, e.g. `local-02134.fy2026.2026-11-15` or
 * `ckan.<resource id>.fy2026`. Opaque to everything except the code that
 * issued it.
 */
export const DatasetVersion = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._:-]{2,127}$/, 'A dataset version is 3–128 lowercase letters, digits, . _ : or -.')
  .brand<'DatasetVersion'>()
export type DatasetVersion = z.infer<typeof DatasetVersion>

/* ------------------------------------------------------------------ *
 * Years and dates
 * ------------------------------------------------------------------ */

/**
 * A Massachusetts fiscal year, as the integer the assessor uses: FY2026 is
 * 2026, the year running July 2025 to June 2026, valued as of January 1, 2025.
 * Not "FY2026", not 26, not a string.
 */
export const FiscalYear = z.int().min(2000).max(2100)
export type FiscalYear = z.infer<typeof FiscalYear>

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    return leap ? 29 : 28
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
}

/** True for a real Gregorian date written YYYY-MM-DD. Pure arithmetic: no Date, no time zone. */
export function isCalendarDate(raw: string): boolean {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(raw)
  if (!m) return false
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (year < 1900 || year > 2199) return false
  if (month < 1 || month > 12) return false
  return day >= 1 && day <= daysInMonth(year, month)
}

/**
 * A calendar day, YYYY-MM-DD, with no time and no zone: the wire form of
 * `CalendarDay` in src/lib/deadline.ts. Impossible days (2026-02-29,
 * 2026-04-31) are rejected. Every date in these contracts is a Boston
 * calendar day unless a field says otherwise.
 */
export const CalendarDate = z
  .string()
  .refine(isCalendarDate, 'Expected a real calendar date written YYYY-MM-DD.')
  .brand<'CalendarDate'>()
export type CalendarDate = z.infer<typeof CalendarDate>

/** An instant with an explicit offset, for event timestamps only. Never used for a legal date. */
export const Instant = z.iso.datetime({ offset: true })
export type Instant = z.infer<typeof Instant>

/** The January 1 a fiscal year's assessment is measured on: FY2026 → 2025-01-01. */
export const valuationDateOf = (fy: number): string => `${fy - 1}-01-01`

/* ------------------------------------------------------------------ *
 * Numbers, money and precision
 * ------------------------------------------------------------------ */

/**
 * Precision policy.
 *
 *   - Money is whole US dollars, as a safe integer. Every money figure the
 *     analytical core reports is already rounded to the dollar
 *     (`Math.round` in valuation.ts and legal.ts), and every value in the
 *     local extract is a whole dollar. Equality on whole dollars is exact.
 *   - Rates per square foot are whole CENTS per square foot, rounded half
 *     away from zero by the adapter, so they too compare exactly.
 *   - Unitless ratios, trends and fit statistics are finite decimals. No
 *     claim asserts one by equality; a verifier that ever compares one must
 *     state a tolerance.
 *
 * `z.number()` already rejects NaN and ±Infinity; `z.int()` also rejects
 * fractions and anything outside the safe-integer range.
 */
export const UsdWhole = z.int().min(0)
export type UsdWhole = z.infer<typeof UsdWhole>

/** Signed whole dollars, for a difference that can go either way. */
export const UsdSigned = z.int()
export type UsdSigned = z.infer<typeof UsdSigned>

export const CentsPerSqft = z.int().min(0)
export type CentsPerSqft = z.infer<typeof CentsPerSqft>

export const Count = z.int().min(0)
export type Count = z.infer<typeof Count>

export const SquareFeet = z.int().min(1)
export type SquareFeet = z.infer<typeof SquareFeet>

export const FiniteNumber = z.number()

/** A value with its unit, for numeric claims. */
export const MoneyValue = z.strictObject({ unit: z.literal('USD'), amount: UsdWhole })
export type MoneyValue = z.infer<typeof MoneyValue>

/* ------------------------------------------------------------------ *
 * Closed vocabularies
 * ------------------------------------------------------------------ */

/**
 * The legal facts a claim may cite. Each names an export of
 * src/lib/legal.ts (or, for the exemption deadline, src/lib/exemptions.ts,
 * where it currently lives). The text itself is never carried on the wire:
 * the interface renders it from that file.
 */
export const LegalSourceId = z.enum([
  'legal.GROUNDS.overvaluation',
  'legal.GROUNDS.disproportionate',
  'legal.GROUNDS.classification',
  'legal.GROUNDS.exemption',
  'legal.DISPROPORTIONATE_WARNING',
  'legal.CASE_CITATIONS',
  'legal.FILING_CUTOFF_HOUR_ET',
  'legal.ASSESSORS_MONTHS',
  'legal.ATB_MONTHS',
  'legal.ATB_LATE_NOTICE_EXTENSION_MONTHS',
  'legal.atbEntryFee',
  'legal.ATB_MUNICIPAL_TRANSFER_FEE',
  'legal.EVIDENCE_GUIDANCE',
  'legal.DISCLAIMER_SHORT',
  'legal.ASSESSORS_OFFICE',
  'exemptions.EXEMPTION_DEADLINE',
])
export type LegalSourceId = z.infer<typeof LegalSourceId>

/** A citation of a legal fact, pinned to the date the facts were last checked (`FACTS_CHECKED`). */
export const LegalSourceRef = z.strictObject({
  legalSourceId: LegalSourceId,
  factsChecked: CalendarDate,
})
export type LegalSourceRef = z.infer<typeof LegalSourceRef>

/**
 * Safe, client-facing error codes. No stack trace, provider message, prompt
 * or internal detail ever travels with one.
 */
export const ErrorCode = z.enum([
  'unsupported-contract-version',
  'invalid-json',
  'invalid-schema',
  'payload-too-large',
  'invalid-parcel-id',
  'invalid-fiscal-year',
  'invalid-date',
  'parcel-not-confirmed',
  'parcel-mismatch',
  'fiscal-year-mismatch',
  'unknown-tool',
  'tool-not-permitted',
  'source-unavailable',
  'rate-limited',
  'timeout',
  'verification-unavailable',
  'internal-error',
])
export type ErrorCode = z.infer<typeof ErrorCode>

/**
 * External free text (permit descriptions, work types) carried as data.
 * The wrapper makes it impossible to mistake for application copy: render it
 * as plain text, never as markup, and never feed it to a model as an
 * instruction.
 */
export const UntrustedText = z.strictObject({
  untrusted: z.literal(true),
  text: z.string().max(LIMITS.untrustedTextChars),
})
export type UntrustedText = z.infer<typeof UntrustedText>

export const ConfidenceLevel = z.enum(['none', 'weak', 'moderate', 'strong'])
export type ConfidenceLevel = z.infer<typeof ConfidenceLevel>

export const AreaSource = z.enum(['living', 'gross'])
export type AreaSource = z.infer<typeof AreaSource>

export const Condition = z.enum(['P', 'F', 'A', 'G', 'VG', 'E'])
export type Condition = z.infer<typeof Condition>

/** Where an assessment sits against the range the evidence supports. */
export const RangePosition = z.enum(['above-range', 'within-range', 'below-range'])
export type RangePosition = z.infer<typeof RangePosition>
