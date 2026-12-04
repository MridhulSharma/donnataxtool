/**
 * The deadline tools. Every date is reckoned from the case's asOf, a Boston
 * calendar day the server set; no date comes from the model.
 */
import type { Evidence } from '../../../shared/contracts'
import {
  BOSTON_TZ,
  appealTimeline as appealTimelineCore,
  daysBetween,
  filingDeadlineForFiscalYear,
  nextFilingDeadline as nextFilingDeadlineCore,
  parseISO,
  reportedDenialArithmetic,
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
 * that year, labelled `deadline.filingDeadlineForYear`
 * (docs/AGENT_TOOL_MAPPING.md).
 *
 * Both are the PRESUMED February 1 date (deadline.ts, basis
 * `presumed-february-1`), the earliest the deadline can be. Contract 0.2 has no
 * way for this tool to cite a `bill-due-date` statement or say which basis was
 * used, so the bill is never consulted here and `confirm-date-on-bill` always
 * stands (docs/A03_DEADLINES.md, contract dependency D-1). No statewide legal
 * holiday falls on February 1-3, so the mandatory `holidays-not-modelled`
 * limitation cannot change these dates (tested in deadline-rules.test.ts).
 */
export function filingDeadlineEvidence(ctx: CaseContext, fiscalYear: number | 'next'): Evidence {
  const today = day(ctx.asOf)
  const next = nextFilingDeadlineCore(today)
  const isNext = fiscalYear === 'next' || fiscalYear === next.fiscalYear
  const forYear = isNext ? null : filingDeadlineForFiscalYear(fiscalYear as number)
  if (forYear && forYear.status !== 'determined') throw new Error('a presumed deadline is always determined')
  const nominal: CalendarDay = forYear ? forYear.nominal : next.nominal
  const date = forYear ? forYear.date : next.date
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
  // A reported denial is the day a notice was RECEIVED (contract 0.2). It is
  // never dropped: a notice means the assessors acted, so neither the
  // deemed-denial assumption of inaction nor a petition date counted from
  // receipt is established. The timeline records the notice and the contract's
  // receipt-counted arithmetic (reportedDenialArithmetic), and C-02 refuses
  // every milestone claim on such a timeline (docs/A03_DEADLINES.md, D-2).
  const usableDenial = denial && denial.value.date >= filed.value.date && denial.value.date <= ctx.asOf ? denial : null
  const filedOn = day(filed.value.date)

  let dates: { deemedDeniedOn: string; writtenDenialOn: string | null; atbPetitionBy: string; atbCountedFrom: 'written-denial' | 'deemed-denial' }
  if (usableDenial) {
    const r = reportedDenialArithmetic(filedOn, day(usableDenial.value.date))
    dates = { deemedDeniedOn: toISO(r.deemedDeniedOn), writtenDenialOn: usableDenial.value.date, atbPetitionBy: toISO(r.atbPetitionBy), atbCountedFrom: 'written-denial' }
  } else {
    // No notice reported: the deemed denial governs. Never a fallback date: only the reported filing.
    const t = appealTimelineCore({ filedOn })
    if (!t.filedOn || !t.deemedDeniedOn || !t.atbPetitionBy || t.atbCountedFrom !== 'deemed-denial' || t.projected) throw new Error('timeline was not computed from a filing date')
    dates = { deemedDeniedOn: toISO(t.deemedDeniedOn), writtenDenialOn: null, atbPetitionBy: toISO(t.atbPetitionBy), atbCountedFrom: 'deemed-denial' }
  }

  const statements = [statementEvidence(ctx, filed), ...(usableDenial ? [statementEvidence(ctx, usableDenial)] : [])]
  const timeline = {
    ...ctx.base(['unverified-homeowner-statement']),
    type: 'appeal-timeline',
    scope,
    provenance: provenance(statements.map((s) => s.evidenceId)),
    data: { status: 'computed', filedOn: filed.value.date, ...dates },
  } as Evidence
  const evidence = [timeline, ...statements]
  return { result: { status: 'success', evidence: evidence as never }, evidence }
}
