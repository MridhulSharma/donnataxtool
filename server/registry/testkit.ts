/**
 * Test helpers for the registry. Not used in production code.
 */
import { CONTRACT_VERSION, safeParseContract, type CaseState, type Evidence } from '../../shared/contracts'

export type Json = Record<string, unknown>

export const SESSION = 'ses_registry0001'
export const INVESTIGATION = 'inv_registry0001'

let callCounter = 0
/** A fresh, well-formed tool call id. */
export const nextCallId = (): string => `call_registry${String(++callCounter).padStart(6, '0')}`

/** A valid case state; `patch` is applied on top, then the whole is checked against the schema. */
export function caseState(patch: Json = {}): CaseState {
  const state = {
    contractVersion: CONTRACT_VERSION,
    sessionId: SESSION,
    investigationId: INVESTIGATION,
    requestedFiscalYear: 2026,
    fiscalYearConfirmed: true,
    parcel: { status: 'confirmed', parcelId: '2201042000', confirmedOn: '2026-12-02' },
    analysisMode: 'historical',
    asOf: '2026-12-02',
    dataset: null,
    homeownerStatements: [],
    unresolvedQuestions: [],
    status: 'investigating',
    ...patch,
  }
  const parsed = safeParseContract('CaseState', state)
  if (!parsed.ok) throw new Error(`test case state does not parse: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

/** A tool call request in the case's own envelope. */
export function call(tool: string, args: Json, patch: Json = {}): Json {
  return {
    contractVersion: CONTRACT_VERSION,
    toolCallId: nextCallId(),
    sessionId: SESSION,
    investigationId: INVESTIGATION,
    tool,
    args,
    ...patch,
  }
}

/** A filing-deadline item for 2027-02-01, valid as of 2026-12-02, with the given id. */
export function deadlineEvidence(evidenceId: string, investigationId = INVESTIGATION): Evidence {
  const parsed = safeParseContract('Evidence', {
    evidenceId,
    investigationId,
    issuedOn: '2026-12-02',
    limitations: ['holidays-not-modelled', 'confirm-date-on-bill'],
    type: 'filing-deadline',
    scope: { kind: 'fiscal-year', fiscalYear: 2027 },
    provenance: {
      kind: 'deterministic-calculation',
      calculation: 'deadline.nextFilingDeadline',
      dataset: null,
      legalSource: { legalSourceId: 'legal.FILING_CUTOFF_HOUR_ET', factsChecked: '2026-11-15' },
      inputs: [],
    },
    data: {
      deadline: '2027-02-01',
      nominal: '2027-02-01',
      rolled: false,
      cutoff: { hour: 17, timeZone: 'America/New_York' },
      timing: 'upcoming',
      computedFrom: '2026-12-02',
    },
  })
  if (!parsed.ok) throw new Error(`test evidence does not parse: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}
