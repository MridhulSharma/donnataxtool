/**
 * Shared fixtures for the verification tests (not a test file, not used in production).
 * Every evidence item in the shared fixtures, a trusted store over them, a case for any parcel and year,
 * and helpers to build schema-valid claims.
 */
import { safeParseContract, type CaseState, type Claim, type Evidence } from '../../shared/contracts'
import { FIXTURES, loadFixture } from '../../shared/fixtures'
import { storeOf } from './deterministic'

export type Json = Record<string, unknown>
export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

export const ALL_EVIDENCE: Evidence[] = (() => {
  const byId = new Map<string, Evidence>()
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (x && typeof x === 'object') {
      const o = x as Json
      if (typeof o.evidenceId === 'string' && o.type && o.scope && o.data && o.provenance) {
        const parsed = safeParseContract('Evidence', o)
        if (parsed.ok) byId.set(o.evidenceId, parsed.value)
      }
      Object.values(o).forEach(walk)
    }
  }
  FIXTURES.forEach((f) => walk(f.data))
  return [...byId.values()]
})()
export const STORE = storeOf(ALL_EVIDENCE)
export const evidence = (id: string): Evidence => {
  const e = ALL_EVIDENCE.find((x) => x.evidenceId === id)
  if (!e) throw new Error(`no fixture evidence ${id}`)
  return e
}

/** A confirmed case for one parcel and year, from the shared CaseState fixture. */
export function caseFor(parcelId: string, fiscalYear: number, asOf = '2026-12-02'): CaseState {
  const state = clone(loadFixture('f09a-case-state-conflict', 'CaseState')) as unknown as Json
  state.parcel = { status: 'confirmed', parcelId, confirmedOn: asOf }
  state.requestedFiscalYear = fiscalYear
  state.asOf = asOf
  state.analysisMode = fiscalYear >= 2027 || asOf >= '2027-02-02' ? 'current-year' : 'historical'
  state.dataset = null
  state.homeownerStatements = []
  const parsed = safeParseContract('CaseState', state)
  if (!parsed.ok) throw new Error(`test case state invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

/** A claim built from plain data, validated so the code under test sees a well-formed Claim. */
export function claim(value: Json): Claim {
  const parsed = safeParseContract('Claim', value)
  if (!parsed.ok) throw new Error(`test claim invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

/* The published f14 claims (parcel 2209990000, FY2026), edited one field at a time. */
export const F14 = loadFixture('f14-verified-result-event', 'AgentEvent') as unknown as { claims: Json[]; evidence: Evidence[] }
export const F14_CASE = caseFor('2209990000', 2026)
export const f14 = (id: string, patch: Json = {}) => claim({ ...clone(F14.claims.find((c) => c.claimId === id)!), ...patch })
/** An f14 claim carrying the given prose. */
export const said = (id: string, text: string) => f14(id, { explanation: { untrusted: true, text } })

/* The f18 abstention: 2 comparable sales found, 3 needed. */
const F18 = loadFixture('f18-insufficient-sales-verified-result', 'AgentEvent') as unknown as { claims: Json[] }
export const f18Abstain = (text: string) => claim({ ...clone(F18.claims.find((c) => c.claimId === 'clm_f18_abstain')!), explanation: { untrusted: true, text } })
