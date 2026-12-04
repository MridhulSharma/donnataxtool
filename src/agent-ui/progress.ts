/**
 * The words for what an investigation is doing: which tool is running, how
 * it ended, and why a check stopped.
 *
 * Only codes reach this file: a tool name, an outcome, an error code, a
 * cancellation reason. Nothing here takes an id (tool call, evidence, claim,
 * investigation) or any text the agent wrote, so the progress display has no
 * way to show either.
 *
 * Every table is a Record over the contract's own union. The compiler refuses
 * a table with a missing or unknown key, so a new code fails to build until it
 * has words. No lookup has a default branch.
 */
import type { ErrorCode, ToolName } from '../../shared/contracts'
import { count } from '../lib/format'
import type { ServerError, TransportErrorCode } from './transport'
import type { EventOf, ToolOutcome, ToolStep } from './types'

/** What a tool is doing, as an activity line. */
export const TOOL_ACTIVITY: Record<ToolName, string> = {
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

/** The one word a step carries for its state, so state is never shown by colour alone. */
export const STEP_STATE: Record<ToolStep['status'], string> = {
  running: 'In progress',
  success: 'Done',
  'insufficient-evidence': 'Not enough to go on',
  'not-found': 'Nothing found',
  'year-mismatch': 'Different year',
  'invalid-input': 'Could not run',
  unavailable: 'Source unavailable',
  'execution-error': 'Could not finish',
}

/** How a finished tool ended, as a result line. */
export const OUTCOME_RESULT: Record<ToolOutcome, string> = {
  success: 'Finished.',
  'insufficient-evidence': 'There was not enough evidence to say anything either way.',
  'not-found': 'Nothing matching was found in the records searched.',
  'year-mismatch': 'The records found are for a different fiscal year, so they were not used.',
  'invalid-input': 'The details it was given could not be used.',
  unavailable: 'The records source could not be reached.',
  'execution-error': 'Something went wrong and this step did not finish.',
}

export interface ErrorMessage {
  text: string
  /**
   * Whether trying the same check again could help. The retry button also
   * needs the event's own `retryable`: both must say yes.
   */
  retry: boolean
}

/** Why an investigation failed. Plain words, safe for the homeowner; never the code itself. */
export const ERROR_MESSAGE: Record<ErrorCode, ErrorMessage> = {
  'unsupported-contract-version': {
    text: 'This version of Donna and the assisted service do not match. Reloading the page may fix it.',
    retry: false,
  },
  'invalid-json': { text: 'The request could not be read.', retry: false },
  'invalid-schema': { text: 'The request was not in a form the assisted service accepts.', retry: false },
  'payload-too-large': { text: 'The request was too large. Try a shorter message.', retry: false },
  'invalid-parcel-id': { text: 'The parcel ID was not recognised. Check it against your tax bill.', retry: false },
  'invalid-fiscal-year': { text: 'The fiscal year was not recognised. Check it against your tax bill.', retry: false },
  'invalid-date': { text: 'A date was not recognised. Check it and start again.', retry: false },
  'parcel-not-confirmed': { text: 'The property has to be confirmed before Donna can go on.', retry: false },
  'parcel-mismatch': { text: 'The details given belong to a different property.', retry: false },
  'fiscal-year-mismatch': { text: 'The details given are for a different fiscal year.', retry: false },
  'unknown-tool': { text: 'The assisted service hit an internal problem.', retry: false },
  'tool-not-permitted': { text: 'The assisted service hit an internal problem.', retry: false },
  'source-unavailable': { text: 'A public records source could not be reached.', retry: true },
  'rate-limited': { text: 'The assisted service is busy. Wait a minute before trying again.', retry: true },
  timeout: { text: 'The assisted service took too long.', retry: true },
  'verification-unavailable': {
    text: 'Donna could not check its results against the evidence, so it is not showing them.',
    retry: true,
  },
  'internal-error': { text: 'The assisted service hit an internal problem.', retry: true },
}

/** Offer retry only when the server says it is retryable and the code is one a retry can help. */
export function offerRetry(error: EventOf<'investigation-failed'>['error']): boolean {
  return error.retryable && ERROR_MESSAGE[error.code].retry
}

/**
 * Whether a transport failure is worth retrying as it stands. Silence and a
 * dropped connection can be; a reply that broke the contract cannot, since the
 * same request will get the same reply. A server error needs its own
 * `retryable` and a code a retry can help, as for investigation-failed.
 */
export function offerTransportRetry(code: TransportErrorCode, server?: ServerError): boolean {
  switch (code) {
    case 'inactivity-timeout':
    case 'connection-failed':
      return true
    case 'server-error':
      return server !== undefined && server.retryable && ERROR_MESSAGE[server.code].retry
    default:
      return false
  }
}

type Cancellation = Pick<EventOf<'investigation-cancelled'>, 'by' | 'reason'>

/** Why a check was cancelled. Not an error: nothing went wrong. */
export const CANCEL_REASON: Record<Cancellation['reason'], string> = {
  'homeowner-request': 'This check was stopped as you asked.',
  'session-expired': 'This check was closed after a quiet spell.',
  superseded: 'A newer check replaced this one.',
}

/** The words for a statement count with its verb: "1 statement is", "3 statements are". */
export function statementsAre(n: number): string {
  return n === 1 ? '1 statement is' : `${count(n)} statements are`
}

/** The words for a statement count with a past verb: "1 statement was", "3 statements were". */
export function statementsWere(n: number): string {
  return n === 1 ? '1 statement was' : `${count(n)} statements were`
}
