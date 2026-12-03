/**
 * Synthetic fixtures for building and testing against the agent contracts
 * without a backend or a model.
 *
 * Every fixture is SYNTHETIC: invented parcel ids (checked not to match any
 * record in src/data/parcels.json), invented values, and a dataset whose
 * source is `synthetic-fixture`. Legal figures in them (deadlines, the fee,
 * the appeal timeline) were produced by the real functions in src/lib and are
 * re-checked by shared/tests/alignment.test.ts.
 *
 * Each file is { "fixture": { id, contract, synthetic, description, many? }, "data": ... }.
 * `data` is one value of the named contract, or an array of them when `many`.
 *
 *   import { loadFixture } from '../shared/fixtures'
 *   const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream')
 */
import { safeParseContract, type ContractName, type ContractOf } from '../contracts'
import f00ClientStartRequest from './f00-client-start-request.json'
import f01LookupSuccess from './f01-lookup-success.json'
import f02ValuationAboveRange from './f02-valuation-above-range.json'
import f03ValuationWithinRange from './f03-valuation-within-range.json'
import f04ValuationBelowRange from './f04-valuation-below-range.json'
import f05aValuationInsufficientSales from './f05a-valuation-insufficient-sales.json'
import f05bValuationAbstentionEvidence from './f05b-valuation-abstention-evidence.json'
import f06YearMismatch from './f06-year-mismatch.json'
import f06bYearMismatchOutcome from './f06b-year-mismatch-outcome.json'
import f06cSourceYearUnavailableLookup from './f06c-source-year-unavailable-lookup.json'
import f07aParcelNotFound from './f07a-parcel-not-found.json'
import f07aParcelNotFoundOutcome from './f07a-parcel-not-found-outcome.json'
import f07aParcelNotFoundRequest from './f07a-parcel-not-found-request.json'
import f07bCitywideLookup from './f07b-citywide-lookup.json'
import f07cSalesUnavailable from './f07c-sales-unavailable.json'
import f07eCitywideUnreachable from './f07e-citywide-unreachable.json'
import f07eCitywideUnreachableOutcome from './f07e-citywide-unreachable-outcome.json'
import f08RecordDiscrepancy from './f08-record-discrepancy.json'
import f09aCaseStateConflict from './f09a-case-state-conflict.json'
import f09bPartialResultConflict from './f09b-partial-result-conflict.json'
import f10ExemptionLead from './f10-exemption-lead.json'
import f10bOwnerOccupiedStatement from './f10b-owner-occupied-statement.json'
import f11aTimelineNeedsFilingDate from './f11a-timeline-needs-filing-date.json'
import f11bNextFilingDeadline from './f11b-next-filing-deadline.json'
import f11cTimelineFromFilingDate from './f11c-timeline-from-filing-date.json'
import f11dTimelineAwaitingFilingDate from './f11d-timeline-awaiting-filing-date.json'
import f12aRejectedClaims from './f12a-rejected-claims.json'
import f12bVerificationRejection from './f12b-verification-rejection.json'
import f13ClarificationEvent from './f13-clarification-event.json'
import f14VerifiedResultEvent from './f14-verified-result-event.json'
import f15ToolFailureStream from './f15-tool-failure-stream.json'
import f16FullStreamAboveRange from './f16-full-stream-above-range.json'
import f17aNotFoundVerifiedResult from './f17a-not-found-verified-result.json'
import f17bUnsupportedNotFoundClaim from './f17b-unsupported-not-found-claim.json'
import f17cNotFoundRejection from './f17c-not-found-rejection.json'
import f18InsufficientSalesVerifiedResult from './f18-insufficient-sales-verified-result.json'
import f19YearSearchUnresolved from './f19-year-search-unresolved.json'
import f19bYearSearchUnresolvedOutcome from './f19b-year-search-unresolved-outcome.json'
import f19cYearSearchUnresolvedVerifiedResult from './f19c-year-search-unresolved-verified-result.json'

export interface FixtureMeta {
  id: string
  contract: ContractName
  synthetic: true
  description: string
  /** True when `data` is an array of values of `contract`. */
  many?: boolean
}

export interface Fixture {
  fixture: FixtureMeta
  data: unknown
}

export const FIXTURES: readonly Fixture[] = [
  f00ClientStartRequest,
  f01LookupSuccess,
  f02ValuationAboveRange,
  f03ValuationWithinRange,
  f04ValuationBelowRange,
  f05aValuationInsufficientSales,
  f05bValuationAbstentionEvidence,
  f06YearMismatch,
  f06bYearMismatchOutcome,
  f06cSourceYearUnavailableLookup,
  f07aParcelNotFound,
  f07aParcelNotFoundOutcome,
  f07aParcelNotFoundRequest,
  f07bCitywideLookup,
  f07cSalesUnavailable,
  f07eCitywideUnreachable,
  f07eCitywideUnreachableOutcome,
  f08RecordDiscrepancy,
  f09aCaseStateConflict,
  f09bPartialResultConflict,
  f10ExemptionLead,
  f10bOwnerOccupiedStatement,
  f11aTimelineNeedsFilingDate,
  f11bNextFilingDeadline,
  f11cTimelineFromFilingDate,
  f11dTimelineAwaitingFilingDate,
  f12aRejectedClaims,
  f12bVerificationRejection,
  f13ClarificationEvent,
  f14VerifiedResultEvent,
  f15ToolFailureStream,
  f16FullStreamAboveRange,
  f17aNotFoundVerifiedResult,
  f17bUnsupportedNotFoundClaim,
  f17cNotFoundRejection,
  f18InsufficientSalesVerifiedResult,
  f19YearSearchUnresolved,
  f19bYearSearchUnresolvedOutcome,
  f19cYearSearchUnresolvedVerifiedResult,
] as unknown as readonly Fixture[]

export function fixtureById(id: string): Fixture {
  const found = FIXTURES.find((f) => f.fixture.id === id)
  if (!found) throw new Error(`No fixture "${id}".`)
  return found
}

function checked<N extends ContractName>(fixture: Fixture, contract: N, value: unknown): ContractOf<N> {
  const parsed = safeParseContract(contract, value)
  if (!parsed.ok) {
    const first = parsed.issues[0]
    throw new Error(`Fixture "${fixture.fixture.id}" is not a valid ${contract}: ${parsed.code} at "${first?.path}" (${first?.message}).`)
  }
  return parsed.value
}

/** A fixture's data, validated against its contract and typed. Throws if the fixture is invalid. */
export function loadFixture<N extends ContractName>(id: string, contract: N): ContractOf<N> {
  const fixture = fixtureById(id)
  if (fixture.fixture.contract !== contract || fixture.fixture.many) {
    throw new Error(`Fixture "${id}" holds ${fixture.fixture.many ? 'many ' : ''}${fixture.fixture.contract}, not one ${contract}.`)
  }
  return checked(fixture, contract, fixture.data)
}

/** For a fixture holding many values (`many: true`): each validated and typed. */
export function loadFixtureMany<N extends ContractName>(id: string, contract: N): ContractOf<N>[] {
  const fixture = fixtureById(id)
  if (fixture.fixture.contract !== contract || !fixture.fixture.many || !Array.isArray(fixture.data)) {
    throw new Error(`Fixture "${id}" does not hold many ${contract}.`)
  }
  return fixture.data.map((value) => checked(fixture, contract, value))
}
