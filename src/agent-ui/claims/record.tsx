/**
 * Renderers for claims about the record, the law, what the homeowner told
 * us, and what could not be established. Figures come from typed fields: the
 * claim's own, or for a homeowner statement, the cited statement's.
 */
import type { HomeownerStatement } from '../../../shared/contracts'
import { btnSecondary } from '../../components/ui'
import { count, fiscalYearLabel, money, prettyDate, sqft } from '../../lib/format'
import { citedOfType, type ClaimProps } from './context'
import { EXEMPTION_LEAD_WORDS, LEAD_STATUS_WORDS, LEGAL_FACT_WORDS, RECORD_CHECK_WORDS, STATEMENT_TOPIC_WORDS } from './vocab'

export function RecordDiscrepancy({ claim }: ClaimProps<'record-discrepancy'>) {
  return (
    <p className="m-0">
      <strong>A question to ask the assessors ({fiscalYearLabel(claim.fiscalYear)}):</strong> {RECORD_CHECK_WORDS[claim.checkId]}{' '}
      This is a question, not a finding that the City made a mistake.
    </p>
  )
}

export function ExemptionLead({ claim }: ClaimProps<'exemption-lead'>) {
  return (
    <p className="m-0">
      <strong>{EXEMPTION_LEAD_WORDS[claim.leadId]}:</strong> {LEAD_STATUS_WORDS[claim.status]} ({fiscalYearLabel(claim.fiscalYear)}).
      Whether you qualify is not decided here. Exemptions are a separate application from an abatement, with their own
      deadline.
    </p>
  )
}

export function LegalFact({ claim }: ClaimProps<'legal-fact'>) {
  return (
    <p className="m-0">
      <strong>The law:</strong> {LEGAL_FACT_WORDS[claim.legalSourceId]}
    </p>
  )
}

/** What the homeowner said, in words, from the statement's typed value. */
function statementWords(s: HomeownerStatement): string {
  switch (s.topic) {
    case 'owner-occupied':
      return s.value.occupies ? 'you live in the property' : 'you do not live in the property'
    case 'floor-area':
      return `the floor area is ${sqft(s.value.squareFeet)}`
    case 'purchase':
      return `you bought it for ${money(s.value.price)}${s.value.date ? ` on ${prettyDate(s.value.date)}` : ''}`
    case 'record-wrong':
      return `the record is wrong about ${s.value.field === 'other' ? 'something else' : s.value.field.replace('-', ' ')}`
    case 'condition-problems':
      return s.value.present ? 'the property has condition problems' : 'the property has no condition problems'
    case 'value-too-high':
      return s.value.believes ? 'you believe the value is too high' : 'you do not believe the value is too high'
    case 'filed-on':
      return `you filed your application on ${prettyDate(s.value.date)}`
    case 'written-denial-on':
      return `you received a written denial on ${prettyDate(s.value.date)}`
    case 'bill-due-date':
      return `the due date printed on your bill is ${prettyDate(s.value.date)}`
    case 'believed-deadline':
      return `you believe the deadline is ${prettyDate(s.value.date)}. Donna does not treat this as the deadline`
  }
}

/** Always labelled "you told us"; never stated as fact. */
export function HomeownerStatementView({ claim, ctx }: ClaimProps<'homeowner-statement'>) {
  const statement = citedOfType(claim, ctx, 'homeowner-statement')
  const said = statement && statement.data.topic === claim.topic ? statementWords(statement.data) : null
  return (
    <p className="m-0">
      <strong>You told us:</strong> {said ?? `something about ${STATEMENT_TOPIC_WORDS[claim.topic]}`}. This has not been
      checked against the records.
    </p>
  )
}

/** Says what is missing and gives the counts. Never an estimate, range or position. */
export function InsufficientEvidence({ claim }: ClaimProps<'insufficient-evidence'>) {
  const counts =
    claim.found !== null && claim.needed !== null ? (
      <>
        {' '}
        <span className="tnum">{count(claim.found)}</span> found, <span className="tnum">{count(claim.needed)}</span> needed.
      </>
    ) : null
  switch (claim.subject) {
    case 'sales-valuation':
      return (
        <p className="m-0">
          <strong>Not enough comparable sales to estimate a value.</strong>
          {counts ?? ' No sale prices were available to compare.'} No estimate is given.
        </p>
      )
    case 'equity-comparison':
      return (
        <p className="m-0">
          <strong>Not enough similar homes to compare assessments.</strong>
          {counts ?? ' Similar homes could not be compared.'}
        </p>
      )
    case 'appeal-timeline':
      return (
        <p className="m-0">
          <strong>No dates after filing yet.</strong> They run from the day you file, so none can be given until you have
          filed.
        </p>
      )
  }
}

/** The handoff's three sentences, verbatim (docs/AGENT_HANDOFF.md, rendering rule 8). */
export function ParcelLookupOutcome({ claim, ctx }: ClaimProps<'parcel-lookup-outcome'>) {
  const fy = fiscalYearLabel(claim.fiscalYear)
  switch (claim.conclusion) {
    case 'absent-from-authoritative-source':
      return <p className="m-0">This parcel is not in the City of Boston's assessment records for {fy}.</p>
    case 'requested-year-unavailable':
      return (
        <p className="m-0">
          {fy} is not available from the sources Donna examined (the Allston records and the City's assessment records).{' '}
          The sources examined hold {claim.availableFiscalYears.map(fiscalYearLabel).join(', ')}.
        </p>
      )
    case 'absence-not-established':
      return (
        <>
          <p className="m-0">Donna could not confirm records for this parcel and fiscal year from the sources examined.</p>
          {ctx.onRetry ? (
            <p className="m-0 mt-2">
              <button type="button" className={btnSecondary} onClick={ctx.onRetry}>
                Try the check again
              </button>
            </p>
          ) : null}
        </>
      )
  }
}
