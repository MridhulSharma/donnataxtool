/**
 * Every sentence the assisted-mode interface says about an event, a code or an
 * error. Events carry codes; the interface words them here, and nowhere
 * else. Each table is a Record over the contract's own vocabulary, so a new
 * code fails to compile until it has words.
 *
 * No legal figure (deadline, fee, period) is written here. The one date this
 * file states, the filing deadline, is reckoned by src/lib/deadline.ts from
 * src/lib/legal.ts; the rest come through the evidence.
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
import { nextFilingDeadline, parseISO, type FilingDeadline } from '../lib/deadline'
import { count, fiscalYearLabel, longDate, valuationDateLabel } from '../lib/format'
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

/**
 * The filing deadline for a fiscal year: the one the deadline helper reckons
 * next on January 1 of that year. Never reckoned from the browser clock.
 */
export function filingDeadlineFor(fy: number): FilingDeadline {
  return nextFilingDeadline({ year: fy, month: 1, day: 1 })
}

export const MODE_WORDS: Record<AnalysisMode, string> = {
  historical: 'Historical review',
  'current-year': 'Current-year check',
}

/**
 * What investigation-started says: the fiscal year, the mode, and in
 * historical mode the date that year's window closed. The next deadline is
 * reckoned from the event's asOf, and is only ever named as belonging to a
 * different fiscal year: on a December asOf it is the following year's.
 */
export function startedWords(fy: number, mode: AnalysisMode, asOf: string): readonly string[] {
  const year = fiscalYearLabel(fy)
  const lines = [`Started checking ${year}, valued as of ${valuationDateLabel(fy)}.`]
  const deadline = longDate(filingDeadlineFor(fy).date)
  if (mode === 'current-year') {
    lines.push(`The filing deadline for ${year} is ${deadline}. Confirm the date on your bill.`)
    return lines
  }
  lines.push(
    `The window to file an abatement for ${year} closed on ${deadline}. This is a review of a year that can no longer be appealed: Donna can explain the figures, but nothing here can start an appeal for ${year}.`,
  )
  const today = parseISO(asOf)
  const next = today ? nextFilingDeadline(today) : null
  if (next && next.fiscalYear !== fy) {
    const nextYear = fiscalYearLabel(next.fiscalYear)
    lines.push(
      `The next filing deadline, ${longDate(next.date)}, is for ${nextYear} bills, a different fiscal year. Confirm the date on your bill. For the current year, start a new check and choose ${nextYear}.`,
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
