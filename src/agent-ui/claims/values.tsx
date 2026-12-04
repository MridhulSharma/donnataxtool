/**
 * Renderers for claims about value. Every figure and date is read from the
 * claim's typed fields and formatted through src/lib/format.ts.
 */
import { count, fiscalYearLabel, money, prettyDate, sqft, year } from '../../lib/format'
import type { ClaimProps } from './context'
import { AREA_SOURCE_WORDS, CONDITION_WORDS, CONFIDENCE_WORDS, POSITION_WORDS } from './vocab'

/** "FY2026, valued as of January 1, 2025": the year every assessed figure carries. */
function YearAsOf({ fiscalYear, valuationDate }: { fiscalYear: number; valuationDate: string }) {
  return (
    <>
      {fiscalYearLabel(fiscalYear)}, valued as of <span className="tnum">{prettyDate(valuationDate)}</span>
    </>
  )
}

export function AssessedValue({ claim }: ClaimProps<'assessed-value'>) {
  return (
    <p className="m-0">
      <strong>Assessed value:</strong> <span className="tnum">{money(claim.value.amount)}</span> (
      <YearAsOf fiscalYear={claim.fiscalYear} valuationDate={claim.valuationDate} />
      ).
    </p>
  )
}

export function EstimatedRange({ claim }: ClaimProps<'estimated-value-range'>) {
  return (
    <>
      <p className="m-0">
        <strong>Estimate:</strong> <span className="tnum">{money(claim.low.amount)}</span> to{' '}
        <span className="tnum">{money(claim.high.amount)}</span> (
        <YearAsOf fiscalYear={claim.fiscalYear} valuationDate={claim.valuationDate} />
        ).
      </p>
      <p className="m-0 mt-1">
        From <span className="tnum">{count(claim.comparableCount)}</span> comparable{' '}
        {claim.comparableCount === 1 ? 'sale' : 'sales'}. Confidence: {CONFIDENCE_WORDS[claim.confidence]}. This is an
        estimate, not an appraisal, and a range, not a single value.
      </p>
    </>
  )
}

export function RecordedAttribute({ claim }: ClaimProps<'recorded-attribute'>) {
  const a = claim.attribute
  let what: string
  switch (a.field) {
    case 'floor-area':
      what = `${sqft(a.value.amount)} of ${AREA_SOURCE_WORDS[a.areaSource]}`
      break
    case 'year-built':
      what = `built in ${year(a.value)}`
      break
    case 'condition':
      what = `condition ${CONDITION_WORDS[a.value]}`
      break
    case 'residential-exemption-applied':
      what = a.value ? 'a residential exemption applied' : 'no residential exemption applied'
      break
  }
  return (
    <p className="m-0">
      <strong>The City’s record ({fiscalYearLabel(claim.fiscalYear)}) lists:</strong> <span className="tnum">{what}</span>.
    </p>
  )
}

export function ComparableCount({ claim }: ClaimProps<'comparable-count'>) {
  const n = claim.value.count
  const noun = claim.analysis === 'sales' ? (n === 1 ? 'comparable sale' : 'comparable sales') : n === 1 ? 'similar home' : 'similar homes'
  return (
    <p className="m-0">
      <strong>Compared with:</strong> <span className="tnum">{count(n)}</span> {noun} ({fiscalYearLabel(claim.fiscalYear)}).
    </p>
  )
}

/**
 * Shown in place of a position or difference whose range is not in the
 * result: says the comparison could not be shown and gives no verdict.
 */
export function ComparisonWithheld({ fiscalYear }: { fiscalYear: number }) {
  return (
    <p className="m-0">
      <strong>{fiscalYearLabel(fiscalYear)} assessment:</strong> The comparison could not be shown, because the estimated
      range it is measured against is not part of this result. No verdict is given on the assessment.
    </p>
  )
}

/**
 * The only renderer that may call an assessment high, and only for `above-range`.
 * ClaimView shows ComparisonWithheld instead when the result has no range (rangeFor).
 */
export function AssessmentPosition({ claim }: ClaimProps<'assessment-position'>) {
  return (
    <p className="m-0">
      <strong>{fiscalYearLabel(claim.fiscalYear)} assessment:</strong> {POSITION_WORDS[claim.analysis][claim.position]}
    </p>
  )
}

export function DifferenceAboveRange({ claim }: ClaimProps<'difference-above-range'>) {
  return (
    <p className="m-0">
      <strong>Above the estimated range by:</strong> <span className="tnum">{money(claim.value.amount)}</span> (
      {fiscalYearLabel(claim.fiscalYear)}). This is measured against an estimate, not an appraisal.
    </p>
  )
}
