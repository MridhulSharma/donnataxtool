/**
 * Test helpers for the registry. Not used in production code.
 */
import { CONTRACT_VERSION, safeParseContract, type CaseState, type Evidence } from '../../shared/contracts'
import type { AssessmentResource, CitywideSource, Cohort, LiveParcelLookup } from './citywide'
import { SourceFailure } from './citywide'
import type { Property } from '../../src/lib/types'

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

/* ------------------------------------------------------------------ *
 * A citywide source with no network
 * ------------------------------------------------------------------ */


export const RESOURCE_2026: AssessmentResource = { resourceId: 'fy2026a0-0000-4000-8000-000000000001', fiscalYear: 2026 }
export const RESOURCE_2027: AssessmentResource = { resourceId: 'fy2027a0-0000-4000-8000-000000000002', fiscalYear: 2027 }

type Answer<T> = T | SourceFailure | ((...args: never[]) => T)

export interface FakeCity {
  resources?: readonly AssessmentResource[] | SourceFailure
  byParcelId?: (resource: AssessmentResource, pid: string) => LiveParcelLookup
  search?: (resource: AssessmentResource, text: string) => Property[]
  cohort?: (resource: AssessmentResource, subject: Property, options: { widen?: boolean }) => Cohort
}

const answer = <T>(value: Answer<T>, ...args: unknown[]): T => {
  if (value instanceof SourceFailure) throw value
  return typeof value === 'function' ? (value as (...a: unknown[]) => T)(...args) : value
}

/** A citywide source that answers from the given functions, and records what it was asked. */
export function fakeCitywide(fake: FakeCity): CitywideSource & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    resources: async () => {
      asked.push('resources')
      return answer(fake.resources ?? [RESOURCE_2026])
    },
    byParcelId: async (resource, pid) => {
      asked.push(`byParcelId:${resource.fiscalYear}:${pid}`)
      return answer(fake.byParcelId ?? (() => ({ status: 'absent' }) as LiveParcelLookup), resource, pid)
    },
    search: async (resource, text) => {
      asked.push(`search:${resource.fiscalYear}:${text}`)
      return { properties: answer(fake.search ?? (() => []), resource, text), complete: true }
    },
    cohort: async (resource, subject, options) => {
      asked.push(`cohort:${resource.fiscalYear}:${options.widen ? 'wide' : 'class'}`)
      return answer(fake.cohort ?? (() => ({ pool: [], scope: 'same-land-use', complete: true }) as Cohort), resource, subject, options)
    },
  }
}

/** A citywide record, as mapRow would produce it. */
export function cityProperty(pid: string, fy = 2026, patch: Partial<Property> = {}): Property {
  return {
    pid,
    addr: '12 SAMPLE ST, CHARLESTOWN',
    zip: '02129',
    la: 1600,
    areaSrc: 'living',
    yr: 1910,
    lv: 300000,
    bv: 340000,
    tv: 640000,
    gt: 7936.5,
    ex: 1,
    lu: 'R1',
    luDesc: 'SINGLE FAM DWELLING',
    fy,
    src: 'live',
    lot: null,
    cond: null,
    remodel: null,
    beds: 3,
    baths: 1.5,
    units: 1,
    lat: null,
    lon: null,
    ownerOcc: null,
    ...patch,
  }
}
