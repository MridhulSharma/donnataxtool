/**
 * The citywide assessment records (Analyze Boston CKAN), as the registry sees them.
 *
 * The registry depends on this interface, not on ckan.ts, so that every
 * branch of a lookup (found, absent, year missing, unreachable, rate-limited,
 * timed out, truncated) can be tested without the network, and so that a
 * deployment can switch the source off (`disabled`) honestly.
 *
 * Every failure reaches the registry as a `SourceFailure` with one of the
 * three reasons the contract can record. Nothing else about the failure (no
 * message, no URL, no status text) travels further.
 */
import { CkanError, listAssessmentResources, type AssessmentResource } from '../../src/lib/ckan'
import { fetchLiveCohortIn, lookupLiveByParcelId, searchLiveIn, type Cohort, type LiveParcelLookup } from '../../src/lib/live'
import type { Property } from '../../src/lib/types'

export type { AssessmentResource, Cohort, LiveParcelLookup }

export type SourceFailureReason = 'source-unreachable' | 'rate-limited' | 'timeout'

export class SourceFailure extends Error {
  readonly reason: SourceFailureReason
  constructor(reason: SourceFailureReason) {
    super(`Citywide source failed: ${reason}`)
    this.name = 'SourceFailure'
    this.reason = reason
  }
}

export interface CitywideSource {
  /** Every published fiscal-year table. Throws SourceFailure. */
  resources(signal: AbortSignal): Promise<readonly AssessmentResource[]>
  /** What one table says about one parcel id. Throws SourceFailure. */
  byParcelId(resource: AssessmentResource, parcelId: string, signal: AbortSignal): Promise<LiveParcelLookup>
  /** Address search in one table. Throws SourceFailure. */
  search(resource: AssessmentResource, text: string, signal: AbortSignal): Promise<{ properties: Property[]; complete: boolean }>
  /** The subject's ZIP, in its own land-use class unless widened, from its own table. Throws SourceFailure. */
  cohort(resource: AssessmentResource, subject: Property, options: { widen?: boolean }, signal: AbortSignal): Promise<Cohort>
}

/** Map anything a CKAN call threw onto the three reasons the contract records. */
export function classifyFailure(error: unknown, signal?: AbortSignal): SourceFailure {
  if (error instanceof SourceFailure) return error
  if (signal?.aborted) return new SourceFailure('timeout')
  if (error instanceof CkanError) {
    if (error.kind === 'timeout') return new SourceFailure('timeout')
    if (error.kind === 'http' && error.status === 429) return new SourceFailure('rate-limited')
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return new SourceFailure('timeout')
  return new SourceFailure('source-unreachable')
}

const guarded =
  <A extends unknown[], R>(fn: (...args: [...A, AbortSignal]) => Promise<R>) =>
  async (...args: [...A, AbortSignal]): Promise<R> => {
    const signal = args[args.length - 1] as AbortSignal
    try {
      return await fn(...args)
    } catch (error) {
      throw classifyFailure(error, signal)
    }
  }

/** The live Analyze Boston source. Its resource ids are discovered, never hardcoded. */
export function ckanCitywideSource(): CitywideSource {
  return Object.freeze({
    resources: guarded((signal: AbortSignal) => listAssessmentResources(signal)),
    byParcelId: guarded((resource: AssessmentResource, pid: string, signal: AbortSignal) => lookupLiveByParcelId(resource, pid, signal)),
    search: guarded((resource: AssessmentResource, text: string, signal: AbortSignal) => searchLiveIn(resource, text, signal)),
    cohort: guarded((resource: AssessmentResource, subject: Property, options: { widen?: boolean }, signal: AbortSignal) =>
      fetchLiveCohortIn(resource, subject, options, signal),
    ),
  })
}
