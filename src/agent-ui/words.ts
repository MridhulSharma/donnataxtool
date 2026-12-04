/**
 * Every sentence the assisted-mode interface says about an event, a code or an
 * error. Events carry codes; the interface words them here, and nowhere
 * else. Each table is a Record over the contract's own vocabulary, so a new
 * code fails to compile until it has words.
 *
 * No legal figure (deadline, fee, period) is written here. The one date this
 * file states, the filing deadline, comes from filingWindow in
 * src/lib/deadline.ts, and its caveats from src/lib/legal.ts; the rest come
 * through the evidence.
 */
import type {
  AnalysisMode,
  ErrorCode,
  Evidence,
  EvidenceType,
  ProvenanceKind,
  QuestionKind,
  ToolName,
} from '../../shared/contracts'
import {
  filingWindow,
  parseISO,
  type ActualBillFacts,
  type DeadlineAbstention,
  type DeadlineBasis,
} from '../lib/deadline'
import { count, fiscalYearLabel, longDate, valuationDateLabel } from '../lib/format'
import { PASSED_PRESUMED_NOTE, PRESUMED_DEADLINE_NOTE } from '../lib/legal'
import type { TransportErrorCode } from './transport'
import type { ToolOutcome } from './types'

export const TOOL_WORDS: Record<ToolName, string> = {
  lookupParcel: 'Finding the property in the assessment records',
  valueBySales: 'Comparing recent sales of similar homes',
  assess: 'Comparing assessments of similar homes',
  checkRecord: 'Checking the city’s record of the property',
  rankGrounds: 'Weighing which ground fits',
  exemptionLeads: 'Looking for exemptions worth checking',
  atbEntryFee: 'Working out the Appellate Tax Board fee',
  nextFilingDeadline: 'Working out the filing deadline',
  appealTimeline: 'Working out the dates after filing',
  buildCaseSummary: 'Preparing a case summary',
  buildEvidencePacket: 'Preparing an evidence packet',
}

export const OUTCOME_WORDS: Record<ToolOutcome, string> = {
  success: 'done',
  'insufficient-evidence': 'not enough evidence to say',
  'not-found': 'nothing found',
  'year-mismatch': 'records are for a different year',
  'invalid-input': 'could not use the details given',
  unavailable: 'the source could not be reached',
  'execution-error': 'something went wrong',
}

export const PROVENANCE_WORDS: Record<ProvenanceKind, string> = {
  'public-record': 'Public record',
  'deterministic-calculation': 'Donna’s calculation',
  'homeowner-statement': 'You told us',
  'legal-reference': 'Law',
  'tool-outcome': 'Search result',
}

export const EVIDENCE_WORDS: Record<EvidenceType, string> = {
  'property-record': 'The property’s assessment record',
  'sales-valuation': 'A comparison with recent sales',
  'equity-comparison': 'A comparison with similar homes’ assessments',
  'assessment-history': 'The assessment history',
  permits: 'Building permits',
  'record-checks': 'Questions about the city’s record',
  'exemption-leads': 'Exemptions worth checking',
  'filing-deadline': 'The filing deadline',
  'appeal-timeline': 'The dates after filing',
  'appeal-fee': 'The Appellate Tax Board fee',
  'legal-fact': 'A rule of law',
  'homeowner-statement': 'Something you told us',
  'parcel-lookup-outcome': 'What the property search found',
}

export const QUESTION_WORDS: Record<QuestionKind, string> = {
  'choose-parcel': 'Which of these properties is yours?',
  'confirm-parcel': 'Is this your property?',
  'confirm-fiscal-year': 'Which fiscal year is printed on your tax bill?',
  'provide-filing-date': 'On what date did you file your abatement application?',
  'provide-written-denial-date': 'What date is on the assessors’ written decision?',
  'provide-bill-due-date': 'What due date is printed on your tax bill?',
  'confirm-owner-occupancy': 'Do you live in this property as your main home?',
}

/** For an `investigation-failed` code. Plain words; never the code itself. */
export const ERROR_WORDS: Record<ErrorCode, string> = {
  'unsupported-contract-version': 'This version of Donna and the assisted service do not match.',
  'invalid-json': 'The request could not be read.',
  'invalid-schema': 'The request was not in a form the assisted service accepts.',
  'payload-too-large': 'The request was too large.',
  'invalid-parcel-id': 'The parcel ID was not recognised.',
  'invalid-fiscal-year': 'The fiscal year was not recognised.',
  'invalid-date': 'A date was not recognised.',
  'parcel-not-confirmed': 'The property has to be confirmed first.',
  'parcel-mismatch': 'The details given belong to a different property.',
  'fiscal-year-mismatch': 'The details given are for a different fiscal year.',
  'unknown-tool': 'The assisted service hit an internal problem.',
  'tool-not-permitted': 'The assisted service hit an internal problem.',
  'source-unavailable': 'A public records source could not be reached.',
  'rate-limited': 'The assisted service is busy.',
  timeout: 'The assisted service took too long.',
  'verification-unavailable': 'Donna could not check its results, so it is not showing them.',
  'internal-error': 'The assisted service hit an internal problem.',
}

/** For a transport failure: why the session stopped. */
export const TRANSPORT_WORDS: Record<TransportErrorCode, string> = {
  'invalid-json': 'Donna received a reply it could not trust, so it stopped. Nothing from that reply is shown.',
  'invalid-schema': 'Donna received a reply it could not trust, so it stopped. Nothing from that reply is shown.',
  'unsupported-contract-version':
    'The assisted service replied in a format this version of Donna does not understand, so it stopped.',
  'payload-too-large': 'Donna received a reply that was too large to trust, so it stopped.',
  desynchronised: 'Donna lost track of the replies, so it stopped rather than show them out of order.',
  'inactivity-timeout': 'Donna stopped waiting: the assisted service went quiet.',
  'connection-failed': 'Donna could not reach the assisted service.',
  'server-error': 'The assisted service reported a problem.',
}

export const MODE_WORDS: Record<AnalysisMode, string> = {
  historical: 'Historical review',
  'current-year': 'Current-year check',
}

/** Where a stated deadline came from. A presumed date always says so, and sends the reader to the bill. */
export const BASIS_WORDS: Record<DeadlineBasis, string> = {
  'presumed-february-1': `${PRESUMED_DEADLINE_NOTE} Confirm the due date printed on your actual tax bill.`,
  'bill-mailing-date': 'Worked out from the date your actual tax bill was mailed.',
  'bill-due-date': 'Taken from the due date printed on your actual tax bill.',
}

/** Why no deadline is stated. Never followed by a date: the deadline helper declined to give one. */
export const ABSTENTION_WORDS: Record<DeadlineAbstention, string> = {
  'bill-mailed-outside-fiscal-year': 'The mailing date given falls outside that fiscal year, so it cannot be that year’s actual tax bill.',
  'bill-due-date-inconsistent': 'The due date given is not one the law allows for that year’s actual tax bill.',
  'bill-facts-disagree': 'The due date and the mailing date given point to different deadlines.',
}

/**
 * What investigation-started says: the fiscal year, then where that year's
 * filing window stands on the event's asOf, as src/lib/deadline.ts reports it
 * (filingWindow). Nothing here works out a deadline or decides that a window
 * has closed; `mode` is labelled by the caller and decides nothing here.
 *
 * When the bill facts do not support a deadline, no date is printed at all.
 * A later fiscal year's deadline is only ever named as that year's.
 */
export function startedWords(fy: number, asOf: string, bill: ActualBillFacts = {}): readonly string[] {
  const year = fiscalYearLabel(fy)
  const lines = [`Started checking ${year}, valued as of ${valuationDateLabel(fy)}.`]
  const today = parseISO(asOf)
  if (!today) {
    lines.push(`Confirm the filing deadline for ${year} against the due date printed on your actual tax bill.`)
    return lines
  }
  const window = filingWindow(fy, today, bill)
  const { deadline } = window
  if (deadline.status === 'undetermined') {
    lines.push(
      `${ABSTENTION_WORDS[deadline.reason]} Donna is not stating a filing deadline for ${year}. Check the dates on your bill with a navigator or clinic before you rely on any deadline.`,
    )
    return lines
  }

  const date = longDate(deadline.date)
  const presumed = deadline.basis === 'presumed-february-1'
  const basis = BASIS_WORDS[deadline.basis]
  switch (window.timing) {
    case 'upcoming':
      lines.push(`The ${presumed ? 'presumed ' : ''}filing deadline for ${year} is ${date}. ${basis}`)
      return lines
    case 'due-today':
      lines.push(`The ${presumed ? 'presumed ' : ''}filing deadline for ${year} is today, ${date}. ${basis}`)
      return lines
    case 'passed':
      break
    case 'undetermined':
      return lines // unreachable: an undetermined deadline returned above
  }

  lines.push(
    presumed
      ? `The presumed deadline to file an abatement for ${year}, ${date}, has passed. ${PASSED_PRESUMED_NOTE} Confirm the due date printed on your actual tax bill.`
      : `The window to file an abatement for ${year} closed on ${date}. ${basis} This is a review of a year that can no longer be appealed.`,
  )
  lines.push(`Donna can explain the figures, but nothing here can start an appeal for ${year}.`)
  const next = window.nextOpportunity
  if (next) {
    const nextYear = fiscalYearLabel(next.fiscalYear)
    lines.push(
      `The next presumed filing deadline, ${longDate(next.date)}, is for ${nextYear} bills, a different fiscal year. Confirm the due date printed on your actual tax bill. For the current year, start a new check and choose ${nextYear}.`,
    )
  }
  return lines
}

export function evidenceSentence(evidence: readonly Evidence[]): string {
  return evidence.length === 1 ? 'Collected 1 piece of evidence.' : `Collected ${count(evidence.length)} pieces of evidence.`
}

export function statements(n: number): string {
  return n === 1 ? '1 statement' : `${count(n)} statements`
}
