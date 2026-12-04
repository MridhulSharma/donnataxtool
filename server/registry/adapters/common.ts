/**
 * Helpers the tool adapters share: mapping a `Property` onto evidence,
 * finding the trusted subject of a parcel tool, and recording the homeowner's
 * statements as evidence when a tool reads them.
 */
import {
  DatasetRef,
  valuationDateOf,
  type Evidence,
  type HomeownerStatement,
  type LegalSourceId,
  type LegalSourceRef,
  type StatementTopic,
} from '../../../shared/contracts'
import { FACTS_CHECKED } from '../../../src/lib/legal'
import type { Property } from '../../../src/lib/types'
import { SourceFailure, type AssessmentResource } from '../citywide'
import type { CaseContext, TrustedSubject } from '../types'

export type CitywideRef = Extract<DatasetRef, { source: 'analyze-boston-ckan' }>

/** The legal-source citation, pinned to the date the facts were last checked. */
export const legalRef = (legalSourceId: LegalSourceId): LegalSourceRef => ({
  legalSourceId,
  factsChecked: FACTS_CHECKED as LegalSourceRef['factsChecked'],
})

/* ------------------------------------------------------------------ *
 * Datasets
 * ------------------------------------------------------------------ */

const RESOURCE_ID = /^[A-Za-z0-9-]{8,64}$/

/** A citywide resource is usable only if its id can be named in a DatasetRef. */
export const usableResource = (r: AssessmentResource): boolean =>
  RESOURCE_ID.test(r.resourceId) && Number.isInteger(r.fiscalYear) && r.fiscalYear >= 2000 && r.fiscalYear <= 2100

/** The DatasetRef of one citywide table: its id is discovered, never hardcoded. */
export function citywideRef(resource: AssessmentResource): CitywideRef {
  const parsed = DatasetRef.parse({
    source: 'analyze-boston-ckan',
    datasetVersion: `analyze-boston-ckan.fy${resource.fiscalYear}.${resource.resourceId.toLowerCase()}`,
    fiscalYear: resource.fiscalYear,
    valuationDate: valuationDateOf(resource.fiscalYear),
    resourceId: resource.resourceId,
    hasSalePrices: false,
  })
  return parsed as CitywideRef
}

/* ------------------------------------------------------------------ *
 * The record
 * ------------------------------------------------------------------ */

const whole = (n: number | null | undefined): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n))
const nonNegative = (n: number | null | undefined): number | null => {
  const w = whole(n)
  return w === null || w < 0 ? null : w
}
const year = (n: number | null | undefined): number | null => {
  const w = whole(n)
  return w === null || w < 1600 || w > 2100 ? null : w
}
const text = (s: string | null | undefined, max: number): string | null => {
  const t = s?.trim()
  return t ? t.slice(0, max) : null
}
const flag = (v: 0 | 1 | null): boolean | null => (v === null ? null : v === 1)

/** `Property` → `PropertyRecordData` (docs/AGENT_TOOL_MAPPING.md, lookupParcel, "Mapping"). */
export function recordData(p: Property, valuationDate: string) {
  const area = whole(p.la)
  const hasArea = area !== null && area >= 1 && p.areaSrc !== null
  return {
    address: text(p.addr, 200) ?? p.pid,
    zip: p.zip && /^[0-9]{5}$/.test(p.zip) ? p.zip : null,
    landUse: text(p.lu, 20),
    landUseDescription: text(p.luDesc, 100),
    floorArea: hasArea ? area : null,
    areaSource: hasArea ? p.areaSrc : null,
    yearBuilt: year(p.yr),
    yearRemodelled: year(p.remodel),
    condition: p.cond,
    assessedTotal: Math.round(p.tv),
    assessedLand: nonNegative(p.lv),
    assessedBuilding: nonNegative(p.bv),
    // A citywide row can carry cents; the contract carries whole dollars.
    grossTax: nonNegative(p.gt),
    residentialExemptionApplied: flag(p.ex),
    ownerOccupiedOnRecord: flag(p.ownerOcc),
    lotArea: nonNegative(p.lot),
    bedrooms: nonNegative(p.beds),
    bathrooms: p.baths === null || !Number.isFinite(p.baths) || p.baths < 0 ? null : Math.round(p.baths * 2) / 2,
    units: nonNegative(p.units),
    valuationDate,
  }
}

/** The property-record item for a trusted subject. */
export function recordEvidence(ctx: CaseContext, subject: TrustedSubject): Evidence {
  return {
    ...ctx.base(subject.dataset.hasSalePrices ? [] : ['citywide-record-no-sales']),
    type: 'property-record',
    scope: ctx.parcelScope(subject.property.pid),
    provenance: { kind: 'public-record', dataset: subject.dataset },
    data: recordData(subject.property, subject.dataset.valuationDate),
  } as Evidence
}

/* ------------------------------------------------------------------ *
 * The subject of a parcel tool
 * ------------------------------------------------------------------ */

/**
 * The record of the case's parcel for the requested year, from trusted data
 * only: the verified local extract when it holds that parcel and year, else
 * the record an earlier lookup in this investigation obtained from the city,
 * else the city's records asked again. Null when no source holds it.
 *
 * Throws SourceFailure when the city cannot be reached; the registry reports
 * that as an execution error, never as an absence.
 */
export async function resolveSubject(ctx: CaseContext, parcelId: string): Promise<TrustedSubject | null> {
  const fy = ctx.state.requestedFiscalYear
  const dataset = await ctx.dataset()
  if (dataset.fiscalYear === fy) {
    const property = dataset.byPid.get(parcelId)
    if (property) return { property, dataset: dataset.ref, coverage: 'local-detail', resource: null }
  }
  const known = ctx.subject(parcelId)
  if (known) return known
  if (!ctx.citywide) return null

  const resources = (await ctx.citywide.resources(ctx.citywideSignal())).filter((r) => usableResource(r) && r.fiscalYear === fy)
  for (const resource of resources) {
    const hit = await ctx.citywide.byParcelId(resource, parcelId, ctx.citywideSignal())
    if (hit.status === 'found' && hit.property.fy === fy) {
      return { property: hit.property, dataset: citywideRef(resource), coverage: 'citywide-assessment', resource }
    }
  }
  return null
}

/** As resolveSubject, but a missing record is a source failure: a confirmed parcel was found once. */
export async function requireSubject(ctx: CaseContext, parcelId: string): Promise<TrustedSubject> {
  const subject = await resolveSubject(ctx, parcelId)
  if (!subject) throw new SourceFailure('source-unreachable')
  return subject
}

/**
 * The pool a citywide subject is compared within, fetched as the app fetches
 * it (src/lib/useSubject.ts): its own ZIP and class, widened to the ZIP when
 * fewer than ten come back. From the subject's own fiscal-year table.
 */
export async function citywidePool(ctx: CaseContext, subject: TrustedSubject): Promise<{ pool: readonly Property[]; complete: boolean }> {
  if (!ctx.citywide || !subject.resource) throw new SourceFailure('source-unreachable')
  let cohort = await ctx.citywide.cohort(subject.resource, subject.property, {}, ctx.citywideSignal())
  if (cohort.pool.length < 10) {
    const wider = await ctx.citywide.cohort(subject.resource, subject.property, { widen: true }, ctx.citywideSignal())
    if (wider.pool.length > cohort.pool.length) cohort = wider
  }
  return { pool: cohort.pool, complete: cohort.complete }
}

/* ------------------------------------------------------------------ *
 * Homeowner statements
 * ------------------------------------------------------------------ */

type Of<T extends StatementTopic> = Extract<HomeownerStatement, { topic: T }>

/**
 * The latest statement on a topic, about this parcel or no parcel, recorded
 * on or before the case's asOf. A statement is never a record; it is what the
 * homeowner said, and it travels as unverified evidence.
 */
export function latestStatement<T extends StatementTopic>(ctx: CaseContext, topic: T, parcelId: string): Of<T> | null {
  const matching = ctx.state.homeownerStatements.filter(
    (s): s is Of<T> => s.topic === topic && (s.parcelId === null || s.parcelId === parcelId) && s.recordedOn <= ctx.asOf,
  )
  return matching.length ? matching[matching.length - 1] : null
}

/** A homeowner-statement item for a statement a tool read. */
export function statementEvidence(ctx: CaseContext, statement: HomeownerStatement): Evidence {
  return {
    ...ctx.base(['unverified-homeowner-statement']),
    type: 'homeowner-statement',
    scope: statement.parcelId === null ? { kind: 'general' } : ctx.parcelScope(statement.parcelId),
    provenance: { kind: 'homeowner-statement', statementId: statement.statementId },
    data: statement,
  } as Evidence
}
