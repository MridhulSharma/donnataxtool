/**
 * lookupParcel: the one composite tool (docs/AGENT_TOOL_MAPPING.md).
 *
 * By parcel id, every source's answer for the REQUESTED parcel and year is
 * recorded in one parcel-lookup-outcome, and the result follows from its
 * derived conclusion:
 *
 *   found                             success (single), requiring confirmation
 *   absent-from-authoritative-source  not-found
 *   requested-year-unavailable        year-mismatch, with the years each source holds
 *   absence-not-established           unavailable, with the unresolved source's reason
 *
 * A local miss alone is never a miss: the extract covers a few ZIPs, so the
 * citywide records are asked. A source that was not reached, timed out, was
 * cut short or cannot answer the question leaves the conclusion unresolved.
 *
 * By address, the matches are candidates (2–25). A single match is looked up
 * by its id as above, so it carries its outcome and still needs confirming.
 */
import {
  deriveLookupConclusion,
  LIMITS,
  type Evidence,
  type SourceOutcome,
} from '../../../shared/contracts'
import type { ParcelDetail } from '../../../src/lib/types'
import { SourceFailure, type AssessmentResource } from '../citywide'
import type { LocalDataset } from '../dataset'
import type { AdapterOutput, ToolContext, TrustedSubject } from '../types'
import { matchAddresses } from './address'
import { citywideRef, recordEvidence, usableResource } from './common'

type Ctx = ToolContext<'lookupParcel'>
type Out = AdapterOutput<'lookupParcel'>

const MAX_YEARS = 10
const newestFirst = (years: Iterable<number>, except: number) =>
  [...new Set(years)].filter((y) => y !== except).sort((a, b) => b - a).slice(0, MAX_YEARS)

/* ------------------------------------------------------------------ *
 * By parcel id
 * ------------------------------------------------------------------ */

interface CitySearch {
  outcome: SourceOutcome
  subject: TrustedSubject | null
}

/** What the citywide records say about one parcel and year. Never throws. */
async function searchCity(ctx: Ctx, parcelId: string): Promise<CitySearch> {
  const fy = ctx.state.requestedFiscalYear
  const source = 'analyze-boston-ckan' as const
  if (!ctx.citywide) return { outcome: { source, status: 'not-searched', reason: 'disabled' }, subject: null }
  try {
    const all = (await ctx.citywide.resources(ctx.citywideSignal())).filter(usableResource)
    const forYear = all.filter((r) => r.fiscalYear === fy)
    if (forYear.length === 0) {
      const years = newestFirst(all.map((r) => r.fiscalYear), fy)
      // Reached, and it publishes no table for the year. With no table at all, nothing is established.
      return years.length
        ? { outcome: { source, status: 'year-unavailable', availableFiscalYears: years }, subject: null }
        : { outcome: { source, status: 'incomplete', reason: 'unsupported-query' }, subject: null }
    }
    let unresolved: SourceOutcome | null = null
    let absentIn: AssessmentResource | null = null
    for (const resource of forYear) {
      const hit = await ctx.citywide.byParcelId(resource, parcelId, ctx.citywideSignal())
      if (hit.status === 'found' && hit.property.fy === fy && hit.property.pid === parcelId) {
        const dataset = citywideRef(resource)
        return {
          outcome: { source, status: 'found', dataset },
          subject: { property: hit.property, dataset, coverage: 'citywide-assessment', resource },
        }
      }
      if (hit.status === 'absent') absentIn ??= resource
      else if (hit.status === 'truncated') unresolved = { source, status: 'incomplete', reason: 'results-truncated' }
      else unresolved ??= { source, status: 'incomplete', reason: 'unsupported-query' }
    }
    // Absent only when every table for the year was searched completely and none holds it.
    if (unresolved) return { outcome: unresolved, subject: null }
    return { outcome: { source, status: 'absent', dataset: citywideRef(absentIn!) }, subject: null }
  } catch (error) {
    const reason = error instanceof SourceFailure ? error.reason : 'source-unreachable'
    return { outcome: { source, status: 'unavailable', reason }, subject: null }
  }
}

function historyEvidence(ctx: Ctx, subject: TrustedSubject, detail: ParcelDetail): Evidence | null {
  const fy = ctx.state.requestedFiscalYear
  const seen = new Set<number>()
  const entries = [...detail.h]
    .filter(([y, v]) => Number.isInteger(y) && y <= fy && Number.isFinite(v) && v >= 0)
    .sort((a, b) => b[0] - a[0])
    .filter(([y]) => (seen.has(y) ? false : (seen.add(y), true)))
    .slice(0, LIMITS.historyEntries)
    .map(([fiscalYear, value]) => ({ fiscalYear, assessedTotal: Math.round(value) }))
  if (entries.length === 0) return null
  return {
    ...ctx.base([]),
    type: 'assessment-history',
    scope: ctx.parcelScope(subject.property.pid),
    provenance: { kind: 'public-record', dataset: subject.dataset },
    data: { entries },
  } as Evidence
}

function permitEvidence(ctx: Ctx, subject: TrustedSubject, detail: ParcelDetail): Evidence {
  const untrusted = (s: string | null) => (s ? { untrusted: true as const, text: s.slice(0, LIMITS.untrustedTextChars) } : null)
  const count = (n: number | null) => (n === null || !Number.isFinite(n) || n < 0 ? null : Math.round(n))
  return {
    ...ctx.base(['permit-text-untrusted']),
    type: 'permits',
    scope: ctx.parcelScope(subject.property.pid),
    provenance: { kind: 'public-record', dataset: subject.dataset },
    data: {
      permits: detail.pm.slice(0, LIMITS.permitsPerParcel).map((p) => ({
        issuedOn: p.d,
        // Work type is the city's code; descriptions are not extracted (docs/DATA_PROVENANCE.md).
        workType: untrusted(p.w),
        description: null,
        declaredValue: count(p.v),
        squareFeet: count(p.s),
      })),
    },
  } as Evidence
}

async function byParcelId(ctx: Ctx, dataset: LocalDataset, parcelId: string): Promise<Out> {
  const fy = ctx.state.requestedFiscalYear
  const local: SourceOutcome =
    dataset.fiscalYear !== fy
      ? { source: 'local-extract', status: 'year-unavailable', availableFiscalYears: [dataset.fiscalYear] }
      : dataset.byPid.has(parcelId)
        ? { source: 'local-extract', status: 'found', dataset: dataset.ref }
        : { source: 'local-extract', status: 'absent', dataset: dataset.ref }

  let subject: TrustedSubject | null = null
  const sources: SourceOutcome[] = [local]
  if (local.status === 'found') {
    // The record is in hand: the city is not asked (as fixture f01 records it).
    subject = { property: dataset.byPid.get(parcelId)!, dataset: dataset.ref, coverage: 'local-detail', resource: null }
  } else {
    const city = await searchCity(ctx, parcelId)
    sources.push(city.outcome)
    subject = city.subject
  }

  const conclusion = deriveLookupConclusion(sources)
  const limitations: Evidence['limitations'] = []
  if (local.status === 'absent' && conclusion !== 'found') limitations.push('local-absence-not-citywide')
  if (conclusion === 'absence-not-established') limitations.push('absence-not-established')
  const outcome = {
    ...ctx.base(limitations),
    type: 'parcel-lookup-outcome',
    scope: ctx.parcelScope(parcelId),
    provenance: { kind: 'tool-outcome', toolCallId: ctx.request.toolCallId, tool: 'lookupParcel' },
    data: { sources, conclusion },
  } as Evidence

  if (conclusion === 'found' && subject) {
    const record = recordEvidence(ctx, subject)
    const evidence: Evidence[] = [record, outcome]
    if (subject.coverage === 'local-detail') {
      const detail = dataset.detail(parcelId)
      if (detail) {
        const history = historyEvidence(ctx, subject, detail)
        if (history) evidence.push(history)
        evidence.push(permitEvidence(ctx, subject, detail))
      }
    }
    return {
      result: { status: 'success', match: 'single', evidence: evidence as never, coverage: subject.coverage, requiresConfirmation: true },
      evidence,
      remember: [subject],
      retain: [{ evidenceId: record.evidenceId, value: { kind: 'subject', subject } }],
    }
  }

  const cite = [outcome.evidenceId]
  if (conclusion === 'absent-from-authoritative-source') {
    return { result: { status: 'not-found', evidenceIds: cite }, evidence: [outcome] }
  }
  if (conclusion === 'requested-year-unavailable') {
    const years = sources.flatMap((s) => (s.status === 'year-unavailable' ? s.availableFiscalYears : []))
    return {
      result: { status: 'year-mismatch', requestedFiscalYear: fy, availableFiscalYears: newestFirst(years, fy), evidenceIds: cite },
      evidence: [outcome],
    }
  }
  // Unresolved. Report the reason of the source that left it so.
  const city = sources.find((s) => s.source === 'analyze-boston-ckan')
  const [reason, retryable] =
    city?.status === 'unavailable'
      ? city.reason === 'rate-limited'
        ? (['rate-limited', true] as const)
        : (['source-unreachable', true] as const)
      : (['not-implemented', false] as const)
  return { result: { status: 'unavailable', reason, retryable, evidenceIds: cite }, evidence: [outcome] }
}

/* ------------------------------------------------------------------ *
 * By address
 * ------------------------------------------------------------------ */

async function byAddress(ctx: Ctx, dataset: LocalDataset, text: string): Promise<Out> {
  const fy = ctx.state.requestedFiscalYear
  const found = new Map<string, { parcelId: string; address: string; zip: string | null }>()
  const add = (pid: string, addr: string, zip: string | null) => {
    if (!found.has(pid) && /^[0-9]{10}$/.test(pid)) found.set(pid, { parcelId: pid, address: addr.slice(0, 200), zip: zip && /^[0-9]{5}$/.test(zip) ? zip : null })
  }
  for (const p of matchAddresses(text, dataset.records)) add(p.pid, p.addr, p.zip)

  let cityFailure: SourceFailure | null = null
  if (ctx.citywide) {
    try {
      const resources = (await ctx.citywide.resources(ctx.citywideSignal())).filter((r) => usableResource(r) && r.fiscalYear === fy)
      for (const resource of resources) {
        const { properties } = await ctx.citywide.search(resource, text, ctx.citywideSignal())
        for (const p of matchAddresses(text, properties)) add(p.pid, p.addr, p.zip)
      }
    } catch (error) {
      cityFailure = error instanceof SourceFailure ? error : new SourceFailure('source-unreachable')
    }
  }

  const candidates = [...found.values()]
  if (candidates.length === 1) return byParcelId(ctx, dataset, candidates[0].parcelId)
  if (candidates.length >= 2) {
    return {
      result: { status: 'success', match: 'candidates', candidates: candidates.slice(0, LIMITS.candidatesPerLookup) as never, requiresConfirmation: true },
      evidence: [],
    }
  }
  // Nothing matched. If the city could not be searched, that is the honest answer.
  if (cityFailure) throw cityFailure
  // Contract 0.2 has no outcome for an address that matched nothing (an outcome is scoped to a
  // parcel id). Report the query as unusable; this says nothing about any parcel.
  return { result: { status: 'invalid-input', code: 'invalid-schema', field: 'args.query.text' }, evidence: [] }
}

export async function lookupParcel(ctx: Ctx): Promise<Out> {
  const dataset = await ctx.dataset()
  const query = ctx.request.args.query
  return query.by === 'parcel-id' ? byParcelId(ctx, dataset, query.parcelId) : byAddress(ctx, dataset, query.text)
}
