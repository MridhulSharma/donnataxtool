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
import * as z from 'zod'
import { CkanError, listAssessmentResources, type AssessmentResource } from '../../src/lib/ckan'
import { fetchLiveCohortIn, lookupLiveByParcelId, searchLiveIn, type Cohort, type LiveParcelLookup } from '../../src/lib/live'
import type { Property } from '../../src/lib/types'
import { snapshot } from './immutable'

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

/* ------------------------------------------------------------------ *
 * The trust boundary
 * ------------------------------------------------------------------ */

const num = z.number().finite()
const flag = z.union([z.literal(0), z.literal(1)]).nullable()

/** A citywide record as the registry will accept it. Unknown fields are dropped. */
const CityProperty = z.object({
  pid: z.string().regex(/^[0-9]{10}$/),
  addr: z.string().min(1).max(500),
  zip: z.string().nullable(),
  la: num.nullable(),
  areaSrc: z.enum(['living', 'gross']).nullable(),
  yr: z.int().nullable(),
  lv: num.nullable(),
  bv: num.nullable(),
  tv: num.positive(),
  gt: num.nullable(),
  ex: flag,
  lu: z.string().nullable(),
  luDesc: z.string().nullable(),
  fy: z.int().min(2000).max(2100),
  src: z.literal('live'),
  lot: num.nullable(),
  cond: z.enum(['P', 'F', 'A', 'G', 'VG', 'E']).nullable(),
  remodel: z.int().nullable(),
  beds: num.nullable(),
  baths: num.nullable(),
  units: num.nullable(),
  lat: num.nullable(),
  lon: num.nullable(),
  ownerOcc: flag,
})
const Resource = z.object({ resourceId: z.string().min(1).max(100), fiscalYear: z.int().min(2000).max(2100) })
const Lookup = z.discriminatedUnion('status', [
  z.object({ status: z.literal('found'), property: CityProperty }),
  z.object({ status: z.literal('absent') }),
  z.object({ status: z.literal('truncated') }),
  z.object({ status: z.literal('unsupported'), why: z.string() }),
])
const Search = z.object({ properties: z.array(CityProperty), complete: z.boolean() })
const CohortShape = z.object({ pool: z.array(CityProperty), scope: z.enum(['same-land-use', 'zip-wide']), complete: z.boolean() })

/** Parse what a source returned, or fail as a source failure. A malformed answer never establishes anything. */
function accept<T>(schema: z.ZodType<T>, value: unknown): T {
  let copy: unknown
  try {
    copy = structuredClone(value)
  } catch {
    throw new SourceFailure('source-unreachable')
  }
  const parsed = schema.safeParse(copy)
  if (!parsed.success) throw new SourceFailure('source-unreachable')
  return snapshot(parsed.data)
}

/**
 * Wrap a citywide source so that everything it returns is validated and
 * snapshotted before any adapter sees it: the source keeps no reference into
 * what the registry holds, so a later change to its objects cannot change a
 * subject, a cohort or the evidence built from them. A found record must be
 * the parcel asked for.
 */
export function trustedCitywide(source: CitywideSource): CitywideSource {
  const resource = (r: AssessmentResource) => accept(Resource, r)
  return Object.freeze({
    resources: async (signal: AbortSignal) => accept(z.array(Resource), await source.resources(signal)),
    byParcelId: async (r: AssessmentResource, parcelId: string, signal: AbortSignal) => {
      const hit = accept(Lookup, await source.byParcelId(resource(r), parcelId, signal)) as LiveParcelLookup
      if (hit.status === 'found' && hit.property.pid !== parcelId) throw new SourceFailure('source-unreachable')
      return hit
    },
    search: async (r: AssessmentResource, text: string, signal: AbortSignal) => accept(Search, await source.search(resource(r), text, signal)) as { properties: Property[]; complete: boolean },
    cohort: async (r: AssessmentResource, subject: Property, options: { widen?: boolean }, signal: AbortSignal) =>
      accept(CohortShape, await source.cohort(resource(r), snapshot(subject), { ...options }, signal)) as Cohort,
  })
}
