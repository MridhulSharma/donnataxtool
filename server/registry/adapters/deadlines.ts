/**
 * The deadline tools. Every date is reckoned from the case's asOf, a Boston
 * calendar day the server set; no date comes from the model.
 */
import type { Evidence } from '../../../shared/contracts'
import {
  BOSTON_TZ,
  appealTimeline as appealTimelineCore,
  daysBetween,
  nextFilingDeadline as nextFilingDeadlineCore,
  parseISO,
  rollToBusinessDay,
  toISO,
  type CalendarDay,
} from '../../../src/lib/deadline'
import { FILING_CUTOFF_HOUR_ET } from '../../../src/lib/legal'
import type { AdapterOutput, CaseContext, ToolContext } from '../types'
import { latestStatement, legalRef, statementEvidence } from './common'

const day = (iso: string): CalendarDay => {
  const parsed = parseISO(iso)
  if (!parsed) throw new Error('not a calendar day')
  return parsed
}

/**
 * One fiscal year's filing deadline as evidence. For the next deadline this is
 * nextFilingDeadline itself; for any other year it is the same rule applied to
 * that year (February 1, rolled to a business day), labelled
 * `deadline.filingDeadlineForYear` (docs/AGENT_TOOL_MAPPING.md).
 */
export function filingDeadlineEvidence(ctx: CaseContext, fiscalYear: number | 'next'): Evidence {
  const today = day(ctx.asOf)
  const next = nextFilingDeadlineCore(today)
  const isNext = fiscalYear === 'next' || fiscalYear === next.fiscalYear
  const nominal: CalendarDay = isNext ? next.nominal : { year: fiscalYear as number, month: 2, day: 1 }
  const date = isNext ? next.date : rollToBusinessDay(nominal)
  const passed = daysBetween(today, date) < 0
  const limitations: Evidence['limitations'] = ['holidays-not-modelled', 'confirm-date-on-bill']
  if (passed) limitations.push('historical-year-deadline-passed')
  return {
    ...ctx.base(limitations),
    type: 'filing-deadline',
    scope: { kind: 'fiscal-year', fiscalYear: isNext ? next.fiscalYear : (fiscalYear as number) },
    provenance: {
      kind: 'deterministic-calculation',
      calculation: isNext ? 'deadline.nextFilingDeadline' : 'deadline.filingDeadlineForYear',
      dataset: null,
      legalSource: legalRef('legal.FILING_CUTOFF_HOUR_ET'),
      inputs: [],
    },
    data: {
      deadline: toISO(date),
      nominal: toISO(nominal),
      rolled: toISO(date) !== toISO(nominal),
      cutoff: { hour: FILING_CUTOFF_HOUR_ET, timeZone: BOSTON_TZ },
      timing: passed ? 'passed' : 'upcoming',
      computedFrom: ctx.asOf,
    },
  } as unknown as Evidence
}

/**
 * The next abatement deadline on the case's asOf. Its fiscal year can differ
 * from the requested one: on 2026-12-02 it is FY2027's, whatever was asked.
 */
export async function nextFilingDeadline(ctx: ToolContext<'nextFilingDeadline'>): Promise<AdapterOutput<'nextFilingDeadline'>> {
  const item = filingDeadlineEvidence(ctx, 'next')
  return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
}

/**
 * The dates after filing, counted from the FILING DATE the homeowner reported,
 * never from the deadline. With no filing date there are no dates: an
 * `awaiting-filing-date` record, cited by an insufficient-evidence result.
 *
 * A reported date after asOf is not a filing that has happened, and a denial
 * before the filing is impossible; neither is used.
 */
export async function appealTimeline(ctx: ToolContext<'appealTimeline'>): Promise<AdapterOutput<'appealTimeline'>> {
  const parcelId = ctx.request.args.parcelId
  const scope = ctx.parcelScope(parcelId)
  const provenance = (inputs: string[]) => ({
    kind: 'deterministic-calculation',
    calculation: 'deadline.appealTimeline',
    dataset: null,
    legalSource: legalRef('legal.ASSESSORS_MONTHS'),
    inputs,
  })

  const filed = latestStatement(ctx, 'filed-on', parcelId)
  if (!filed || filed.value.date > ctx.asOf) {
    const awaiting = { ...ctx.base([]), type: 'appeal-timeline', scope, provenance: provenance([]), data: { status: 'awaiting-filing-date' } } as Evidence
    return {
      result: { status: 'insufficient-evidence', reason: 'filing-date-required', found: null, needed: null, evidenceIds: [awaiting.evidenceId] },
      evidence: [awaiting],
    }
  }
  const denial = latestStatement(ctx, 'written-denial-on', parcelId)
  const usableDenial = denial && denial.value.date >= filed.value.date && denial.value.date <= ctx.asOf ? denial : null

  // Never a fallback date: only the reported filing.
  const t = appealTimelineCore({ filedOn: day(filed.value.date), deniedOn: usableDenial ? day(usableDenial.value.date) : null })
  if (!t.filedOn || !t.deemedDeniedOn || !t.atbPetitionBy || !t.atbCountedFrom || t.projected) throw new Error('timeline was not computed from a filing date')

  const statements = [statementEvidence(ctx, filed), ...(usableDenial ? [statementEvidence(ctx, usableDenial)] : [])]
  const timeline = {
    ...ctx.base(['unverified-homeowner-statement']),
    type: 'appeal-timeline',
    scope,
    provenance: provenance(statements.map((s) => s.evidenceId)),
    data: {
      status: 'computed',
      filedOn: toISO(t.filedOn),
      deemedDeniedOn: toISO(t.deemedDeniedOn),
      writtenDenialOn: t.deniedOn ? toISO(t.deniedOn) : null,
      atbPetitionBy: toISO(t.atbPetitionBy),
      atbCountedFrom: t.atbCountedFrom,
    },
  } as Evidence
  const evidence = [timeline, ...statements]
  return { result: { status: 'success', evidence: evidence as never }, evidence }
}
