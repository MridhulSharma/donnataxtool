/**
 * The words for a published result: claim codes, evidence caveats and gaps.
 *
 * Every table is a Record over the contract's own union, so a new code fails
 * to compile until it has words. No figure is written here. Legal figures
 * (months, the fee schedule, the cut-off) are read from src/lib/legal.ts;
 * claim figures come from the claim's typed fields, never from these strings.
 */
import type {
  AreaSource,
  Condition,
  ConfidenceLevel,
  Evidence,
  ExemptionLeadId,
  LegalSourceId,
  Limitation,
  RangePosition,
  RecordCheckId,
  StatementTopic,
} from '../../../shared/contracts'
import type { AtbUnresolvedReading, ClosedReason } from '../../lib/holidays'
import { count, months } from '../../lib/format'
import {
  ASSESSORS_MONTHS,
  ATB_LATE_NOTICE_EXTENSION_MONTHS,
  ATB_MONTHS,
  CASE_CITATIONS,
  DISCLAIMER_SHORT,
  DISPROPORTIONATE_WARNING,
  EVIDENCE_GUIDANCE,
  GROUNDS,
} from '../../lib/legal'

export const CONFIDENCE_WORDS: Record<ConfidenceLevel, string> = {
  none: 'none',
  weak: 'weak',
  moderate: 'moderate',
  strong: 'strong',
}

export const AREA_SOURCE_WORDS: Record<AreaSource, string> = {
  living: 'living area',
  gross: 'gross area',
}

export const CONDITION_WORDS: Record<Condition, string> = {
  P: 'poor',
  F: 'fair',
  A: 'average',
  G: 'good',
  VG: 'very good',
  E: 'excellent',
}

/**
 * Where the assessment sits. Only `above-range` calls it high, and only
 * against the sales range; an equity position is supporting material.
 */
export const POSITION_WORDS: Record<'sales' | 'equity', Record<RangePosition, string>> = {
  sales: {
    'above-range': 'The assessment is above the top of the range that comparable sales support.',
    'within-range': 'The assessment is within the range that comparable sales support, so it is not shown as high.',
    'below-range': 'The assessment is below the range that comparable sales support.',
  },
  equity: {
    'above-range':
      'The assessment is above the range of similar homes’ assessments. This is supporting material only: it is not the overvaluation ground.',
    'within-range': 'The assessment is within the range of similar homes’ assessments.',
    'below-range': 'The assessment is below the range of similar homes’ assessments.',
  },
}

export const RECORD_CHECK_WORDS: Record<RecordCheckId, string> = {
  'no-area': 'The record lists no floor area for the property.',
  'area-outlier': 'The floor area on the record is unusual for similar homes nearby.',
  condition: 'The condition on the record may not match the property.',
  remodel: 'The record shows a remodel that may affect the value.',
  'permit-remodel': 'Building permits suggest work the record may already reflect.',
  'permit-no-remodel': 'Building permits suggest work the record may not reflect.',
  jump: 'The assessment rose sharply from the year before.',
  'no-residential-exemption': 'No residential exemption is applied on the record.',
}

/** The same titles src/lib/exemptions.ts gives each exemption. */
export const EXEMPTION_LEAD_WORDS: Record<ExemptionLeadId, string> = {
  residential: 'Residential exemption',
  '41c': 'Elderly exemption (Clause 41C)',
  '17d': 'Clause 17D',
  veteran: 'Veteran exemption',
  blind: 'Blind exemption (Clause 37A)',
  hardship: 'Hardship exemption',
  workoff: 'Senior work-off',
}

export const LEAD_STATUS_WORDS: Record<'applied' | 'missing' | 'worth-checking', string> = {
  applied: 'already applied on the record',
  missing: 'not applied on the record',
  'worth-checking': 'worth checking',
}

/** A legal fact by its source. Figures come from legal.ts. */
export const LEGAL_FACT_WORDS: Record<LegalSourceId, string> = {
  'legal.GROUNDS.overvaluation': `${GROUNDS.overvaluation.title}. ${GROUNDS.overvaluation.burden}`,
  'legal.GROUNDS.disproportionate': `${GROUNDS.disproportionate.title}. ${GROUNDS.disproportionate.burden}`,
  'legal.GROUNDS.classification': `${GROUNDS.classification.title}. ${GROUNDS.classification.burden}`,
  'legal.GROUNDS.exemption': `${GROUNDS.exemption.title}. ${GROUNDS.exemption.burden}`,
  'legal.DISPROPORTIONATE_WARNING': DISPROPORTIONATE_WARNING,
  'legal.CASE_CITATIONS': `Appellate Tax Board decisions on disproportionate assessment: ${CASE_CITATIONS.map((c) => c.cite).join('; ')}.`,
  'legal.FILING_CUTOFF_HOUR_ET': 'Boston has used a same-day cut-off at City Hall on the filing deadline, in Boston time.',
  'legal.ASSESSORS_MONTHS': `The assessors have ${months(ASSESSORS_MONTHS)} from the day an application is filed to act on it.`,
  'legal.ATB_MONTHS': `An appeal to the Appellate Tax Board must be filed within ${months(ATB_MONTHS)} of the denial.`,
  'legal.ATB_LATE_NOTICE_EXTENSION_MONTHS': `If the assessors do not send written notice of their inaction in time, the Board may extend the time to appeal by ${months(ATB_LATE_NOTICE_EXTENSION_MONTHS)}. Never count on it.`,
  'legal.atbEntryFee': 'The Appellate Tax Board entry fee is set by the assessed value.',
  'legal.ATB_MUNICIPAL_TRANSFER_FEE': 'A separate fee is paid by a city that moves an appeal to the formal procedure; it is not the homeowner’s fee.',
  'legal.EVIDENCE_GUIDANCE': `Good evidence: ${EVIDENCE_GUIDANCE}`,
  'legal.DISCLAIMER_SHORT': DISCLAIMER_SHORT,
  'legal.ASSESSORS_OFFICE': 'Applications are filed with the City of Boston Assessing Department.',
  'exemptions.EXEMPTION_DEADLINE': 'Exemptions are a separate application, with their own deadline.',
}

export const STATEMENT_TOPIC_WORDS: Record<StatementTopic, string> = {
  'owner-occupied': 'whether you live in the property',
  'floor-area': 'the floor area',
  purchase: 'your purchase',
  'record-wrong': 'something wrong on the record',
  'condition-problems': 'problems with the property’s condition',
  'value-too-high': 'whether the value is too high',
  'filed-on': 'the day you filed',
  'written-denial-on': 'a written denial',
  'bill-due-date': 'the due date on your bill',
  'believed-deadline': 'a deadline you believe applies',
}

export const LIMITATION_WORDS: Record<Limitation, string> = {
  'estimate-not-appraisal': 'An estimate, not an appraisal.',
  'range-not-point-value': 'A range, not a single value.',
  'time-adjusted-only': 'Sales adjusted for time only.',
  'unadjusted-comparison': 'Sales compared without adjustment.',
  'equity-not-overvaluation': 'An equity comparison, not the overvaluation ground.',
  'disproportionate-high-legal-bar': 'Disproportionate assessment has a high legal bar.',
  'class-widened': 'The comparison was widened beyond the property’s own class.',
  'pool-incomplete': 'Not every similar property could be included.',
  'record-check-is-question': 'A question for the assessors, not a finding of error.',
  'permit-text-untrusted': 'Permit text is shown as filed, unchecked.',
  'lead-not-eligibility': 'A lead to check, not a finding that you qualify.',
  'eligibility-rules-change': 'Eligibility rules change; check the current ones.',
  'holidays-not-modelled': 'Unexpected closures cannot be known in advance.',
  'confirm-date-on-bill': 'Confirm the date on your actual tax bill.',
  'historical-year-deadline-passed': 'This fiscal year’s deadline has passed.',
  'unverified-homeowner-statement': 'Based on what you told us; not checked.',
  'citywide-record-no-sales': 'From the citywide records, which carry no sale prices.',
  'local-absence-not-citywide': 'Missing from the local records only; that says nothing about the city’s.',
  'absence-not-established': 'The search could not establish whether a record exists.',
  'synthetic-data': 'Sample data, not real City of Boston records.',
}

/** Why a date moved past a closed day. */
export const CLOSED_DAY_WORDS: Record<ClosedReason, string> = {
  saturday: 'a Saturday',
  sunday: 'a Sunday',
  'legal-holiday': 'a legal holiday',
}

/** Why a computed last day to petition the Appellate Tax Board is only provisional. */
export const ATB_UNRESOLVED_WORDS: Record<AtbUnresolvedReading, string> = {
  'plain-saturday': 'It falls on a Saturday, and whether a Saturday moves this last day is not settled.',
  'suffolk-holiday': 'It falls on a Suffolk County holiday, and whether that moves this last day is not settled.',
}

/** "a Saturday and a Sunday" from the days a date rolled past. */
export function closedDays(reasons: readonly ClosedReason[]): string {
  const words = reasons.map((r) => CLOSED_DAY_WORDS[r])
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/**
 * What an evidence item could not establish, from its typed fields, or null.
 * A gap is shown beside the item and listed under the evidence.
 */
export function evidenceGap(e: Evidence): string | null {
  switch (e.type) {
    case 'sales-valuation':
      return e.data.status === 'insufficient-sales'
        ? `Too few comparable sales: ${count(e.data.found)} found, ${count(e.data.minimumRequired)} needed.`
        : null
    case 'equity-comparison':
      return e.data.status === 'insufficient-data'
        ? e.data.reason === 'no-floor-area'
          ? 'No floor area on the record, so similar homes could not be compared.'
          : `Too few similar homes: ${count(e.data.comparableCount)} found, ${count(e.data.minimumRequired)} needed.`
        : null
    case 'appeal-timeline':
      return e.data.status === 'awaiting-filing-date' ? 'No filing date yet, so no dates after filing can be given.' : null
    case 'parcel-lookup-outcome':
      return e.data.conclusion === 'absence-not-established'
        ? 'The search could not establish whether a record exists for this parcel and fiscal year.'
        : null
    case 'property-record':
    case 'assessment-history':
    case 'permits':
    case 'record-checks':
    case 'exemption-leads':
    case 'filing-deadline':
    case 'appeal-fee':
    case 'legal-fact':
    case 'homeowner-statement':
      return null
  }
}
