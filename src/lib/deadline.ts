/**
 * Every date in the appeal, worked out from the one date that governs it.
 *
 * Two corrections drive the shape of this file:
 *
 *   1. The deadlines after filing run from the DAY THE APPLICATION WAS FILED,
 *      not from February 1. The assessors have three months from filing to
 *      act; three months after their decision, or after the deemed denial,
 *      the right to petition the Appellate Tax Board is gone. Those limits
 *      are jurisdictional, so an owner who files early and is shown a date
 *      counted from February 1 is being shown a deadline that is too late.
 *
 *   2. The filing deadline is a Boston clock time, not the reader's. Someone
 *      checking from another time zone must see the Boston cut-off.
 *
 * A-03 (docs/A03_DEADLINES.md) adds the rules the statute actually states:
 *
 *   3. The deadline is the interest-free due date of the first installment of
 *      the ACTUAL bill (G.L. c. 59, ss. 59, 57C). February 1 is a presumption
 *      that holds only when actual bills were mailed by December 31; a late
 *      bill is due May 1 or 30 days after mailing, whichever is later.
 *   4. A due date on a Saturday, Sunday or Massachusetts legal holiday rolls
 *      to the next day the municipal office is open (s. 57C, holidays.ts).
 *   5. A fiscal year's deadline belongs to that fiscal year. Once it has
 *      passed, nothing here offers the next year's deadline in its place;
 *      `filingWindow` reports the next opportunity separately, for its own
 *      fiscal year.
 *   6. The appeal clock runs from the DECISION date, not from receipt, and a
 *      decision dated after the deemed-denial date does not restart it.
 */
import { useEffect, useState } from 'react'
import { atbRollReason, atbUnresolvedReadings, bostonClosedReason, isStatewideBusinessDay, type AtbUnresolvedReading, type ClosedReason } from './holidays'
import {
  ACTUAL_BILL_FIRST_INSTALLMENT,
  ACTUAL_BILL_MAIL_BY,
  ASSESSORS_MONTHS,
  ATB_MONTHS,
  FILING_CUTOFF_HOUR_ET,
  LATE_BILL_DAYS_AFTER_MAILING,
  LATE_BILL_DUE,
} from './legal'

/** Everything in this file is reckoned in Boston's time zone. */
export const BOSTON_TZ = 'America/New_York'

/** A plain calendar day, with no time zone attached to it. */
export interface CalendarDay {
  year: number
  /** 1-12. */
  month: number
  /** 1-31. */
  day: number
}

const pad = (n: number) => String(n).padStart(2, '0')

export const toISO = (d: CalendarDay): string => `${d.year}-${pad(d.month)}-${pad(d.day)}`

export function parseISO(raw: string): CalendarDay | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  // Reject a day that does not exist in that month, e.g. 2026-02-30.
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null
  return { year, month, day }
}

/** Today's date in Boston, whatever the reader's own clock says. */
export function todayInBoston(now: Date = new Date()): CalendarDay {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BOSTON_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day') }
}

/** Day of the week for a calendar day: 0 Sunday through 6 Saturday. */
export function weekdayOf(d: CalendarDay): number {
  return new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay()
}

/** Add days to a calendar day, rolling months and years correctly. */
export function addDays(d: CalendarDay, days: number): CalendarDay {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day))
  t.setUTCDate(t.getUTCDate() + days)
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() }
}

/**
 * Add calendar months, clamping to the end of a short month: three months
 * from 31 January is 30 April, not 1 May. Statutory periods are counted in
 * months, and overshooting one by a day is the kind of error that loses a
 * jurisdictional deadline.
 */
export function addMonths(d: CalendarDay, months: number): CalendarDay {
  const zeroBased = d.month - 1 + months
  const year = d.year + Math.floor(zeroBased / 12)
  const month = ((zeroBased % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return { year, month: month + 1, day: Math.min(d.day, lastDay) }
}

/** True when `d` is a real calendar day: integer parts, a real month and a day that exists in it. */
export function isCalendarDay(d: unknown): d is CalendarDay {
  if (!d || typeof d !== 'object') return false
  const { year, month, day } = d as Record<string, unknown>
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  return parseISO(`${String(year).padStart(4, '0')}-${pad(month as number)}-${pad(day as number)}`) !== null
}

function assertDay(d: unknown, what: string): asserts d is CalendarDay {
  if (!isCalendarDay(d)) throw new RangeError(`${what} is not a real calendar day`)
}

/** The fiscal years the shared contract accepts (FiscalYear: 2000-2100). */
export function isFiscalYear(fy: unknown): fy is number {
  return Number.isInteger(fy) && (fy as number) >= 2000 && (fy as number) <= 2100
}

/**
 * The next day a Boston municipal office is open, counting `d` itself:
 * Saturdays, Sundays and legal holidays, Suffolk County's included, roll
 * forward (G.L. c. 59, s. 57C; holidays.ts). This is the rule for the
 * property-tax payment day and so for the abatement filing deadline. It is NOT
 * the rule for the Appellate Tax Board petition (`rollAtbPetitionDay`).
 * Emergency closures cannot be known and are not assumed.
 */
export function rollToBusinessDay(d: CalendarDay): CalendarDay {
  let out = d
  // At most a weekend plus a Monday holiday; the bound only guards a bad table.
  for (let i = 0; i < 7 && bostonClosedReason(out) !== null; i++) out = addDays(out, 1)
  return out
}

/** What each skipped day was, when rollToBusinessDay moved a date. */
export function rollReasons(d: CalendarDay): ClosedReason[] {
  const out: ClosedReason[] = []
  let day = d
  for (let i = 0; i < 7; i++) {
    const why = bostonClosedReason(day)
    if (why === null) break
    out.push(why)
    day = addDays(day, 1)
  }
  return out
}

/**
 * The last day to petition the Appellate Tax Board, given the unadjusted end
 * of the three months (G.L. c. 4, s. 9; holidays.ts `atbRollReason`). A last
 * day on a Sunday or a statewide legal holiday moves to the next business day:
 * the next day that is not a Saturday, Sunday or statewide legal holiday. A
 * last day on an ordinary Saturday does not move.
 */
export function rollAtbPetitionDay(d: CalendarDay): CalendarDay {
  if (atbRollReason(d) === null) return d
  let out = addDays(d, 1)
  for (let i = 0; i < 7 && !isStatewideBusinessDay(out); i++) out = addDays(out, 1)
  return out
}

const isBefore = (a: CalendarDay, b: CalendarDay) => daysBetween(a, b) > 0
const later = (a: CalendarDay, b: CalendarDay) => (isBefore(a, b) ? b : a)

/** Whole days from one calendar day to another; negative when it has passed. */
export function daysBetween(from: CalendarDay, to: CalendarDay): number {
  const a = Date.UTC(from.year, from.month - 1, from.day)
  const b = Date.UTC(to.year, to.month - 1, to.day)
  return Math.round((b - a) / 86_400_000)
}

/** The instant the cut-off falls, as a real timestamp in Boston's zone. */
export function cutoffInstant(d: CalendarDay): Date {
  // Guess at UTC, then correct by the offset Boston was on at that moment.
  const guess = Date.UTC(d.year, d.month - 1, d.day, FILING_CUTOFF_HOUR_ET, 0, 0)
  const offset = bostonOffsetMs(new Date(guess))
  return new Date(guess + offset)
}

/** How far behind UTC Boston is at a given instant, in milliseconds. */
function bostonOffsetMs(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BOSTON_TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUTC = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  return at.getTime() - asUTC
}

/* ------------------------------------------------------------------ *
 * The filing deadline
 * ------------------------------------------------------------------ */

/**
 * What a deadline was worked out from.
 *
 *   presumed-february-1  no bill facts: the s. 57C February 1 date, which is
 *                        correct only if actual bills were mailed by
 *                        December 31. It is the EARLIEST date the deadline can
 *                        be, so relying on it never makes anyone late.
 *   bill-mailing-date    the actual bill's mailing date was supplied.
 *   bill-due-date        the first-installment due date printed on the
 *                        actual bill was supplied, and it is consistent with
 *                        s. 57C.
 */
export type DeadlineBasis = 'presumed-february-1' | 'bill-mailing-date' | 'bill-due-date'

export interface FilingDeadline {
  /** The operative date, after any roll past a closed day. */
  date: CalendarDay
  /** The statutory due date before the roll. */
  nominal: CalendarDay
  /** True when the nominal date fell on a closed day and the date moved. */
  rolled: boolean
  /** Why each day was skipped, in order (empty when not rolled). */
  rolledPast: ('saturday' | 'sunday' | 'legal-holiday')[]
  /** The fiscal year an application filed by this date would be for. */
  fiscalYear: number
  basis: DeadlineBasis
}

/** Facts from the actual tax bill, when the homeowner has them. Both are Boston calendar days. */
export interface ActualBillFacts {
  /** The day the actual (third-quarter) bill was mailed. */
  mailedOn?: CalendarDay | null
  /** The first-installment due date printed on the actual bill. */
  dueOn?: CalendarDay | null
}

/**
 * Why a deadline cannot be stated. Each is an abstention, never a guess:
 *   bill-mailed-outside-fiscal-year  an actual bill for FY n is mailed in FY n
 *                                    (July 1 of n-1 onward); anything else is
 *                                    not that year's actual bill.
 *   bill-due-date-inconsistent       a quarterly actual bill is due February 1
 *                                    (rolled) or on or after May 1; a date in
 *                                    between, or outside the fiscal year,
 *                                    contradicts s. 57C.
 *   bill-facts-disagree              the due date and the mailing date imply
 *                                    different deadlines.
 */
export type DeadlineAbstention = 'bill-mailed-outside-fiscal-year' | 'bill-due-date-inconsistent' | 'bill-facts-disagree'

export type FiscalYearDeadline =
  | ({ status: 'determined' } & FilingDeadline)
  | { status: 'undetermined'; fiscalYear: number; reason: DeadlineAbstention }

const on = (year: number, md: { month: number; day: number }): CalendarDay => ({ year, month: md.month, day: md.day })

function deadlineFrom(nominal: CalendarDay, fiscalYear: number, basis: DeadlineBasis): FilingDeadline {
  const date = rollToBusinessDay(nominal)
  return { date, nominal, rolled: toISO(date) !== toISO(nominal), rolledPast: rollReasons(nominal), fiscalYear, basis }
}

/**
 * The abatement filing deadline of ONE fiscal year (G.L. c. 59, ss. 59, 57C).
 *
 * Fiscal year n runs July 1 of n-1 to June 30 of n. Its actual bill is
 * normally mailed in late December of n-1 and due February 1 of n. If it was
 * mailed after December 31, the first (and only) actual payment is due May 1
 * of n or 30 days after mailing, whichever is later. Either date then rolls
 * past a Saturday, Sunday or legal holiday.
 *
 * Bill facts that contradict the statute are not "corrected": the deadline is
 * reported as undetermined, so the caller abstains.
 */
export function filingDeadlineForFiscalYear(fiscalYear: number, bill: ActualBillFacts = {}): FiscalYearDeadline {
  if (!isFiscalYear(fiscalYear)) throw new RangeError('fiscal year out of range')
  const mailedOn = bill.mailedOn ?? null
  const dueOn = bill.dueOn ?? null
  if (mailedOn !== null) assertDay(mailedOn, 'bill mailing date')
  if (dueOn !== null) assertDay(dueOn, 'bill due date')

  const ordinary = on(fiscalYear, ACTUAL_BILL_FIRST_INSTALLMENT)
  let fromMailing: FilingDeadline | null = null
  if (mailedOn !== null) {
    const fyStart: CalendarDay = { year: fiscalYear - 1, month: 7, day: 1 }
    const fyEnd: CalendarDay = { year: fiscalYear, month: 6, day: 30 }
    if (isBefore(mailedOn, fyStart) || isBefore(fyEnd, mailedOn)) {
      return { status: 'undetermined', fiscalYear, reason: 'bill-mailed-outside-fiscal-year' }
    }
    const mailBy = on(fiscalYear - 1, ACTUAL_BILL_MAIL_BY)
    fromMailing = isBefore(mailBy, mailedOn)
      ? deadlineFrom(later(on(fiscalYear, LATE_BILL_DUE), addDays(mailedOn, LATE_BILL_DAYS_AFTER_MAILING)), fiscalYear, 'bill-mailing-date')
      : deadlineFrom(ordinary, fiscalYear, 'bill-mailing-date')
  }

  let fromDue: FilingDeadline | null = null
  if (dueOn !== null) {
    // A printed date may already show the roll (e.g. 2026-02-02 for a Sunday February 1).
    const isOrdinary = toISO(dueOn) === toISO(ordinary) || toISO(dueOn) === toISO(rollToBusinessDay(ordinary))
    const lateWindow = !isBefore(dueOn, on(fiscalYear, LATE_BILL_DUE)) && !isBefore({ year: fiscalYear, month: 12, day: 31 }, dueOn)
    if (!isOrdinary && !lateWindow) return { status: 'undetermined', fiscalYear, reason: 'bill-due-date-inconsistent' }
    fromDue = deadlineFrom(isOrdinary ? ordinary : dueOn, fiscalYear, 'bill-due-date')
  }

  if (fromDue && fromMailing && toISO(fromDue.date) !== toISO(fromMailing.date)) {
    return { status: 'undetermined', fiscalYear, reason: 'bill-facts-disagree' }
  }
  const chosen = fromDue ?? fromMailing ?? deadlineFrom(ordinary, fiscalYear, 'presumed-february-1')
  return { status: 'determined', ...chosen }
}

/** The presumed (February 1) deadline of a fiscal year. Always determined. */
function presumedDeadline(fiscalYear: number): FilingDeadline {
  const d = filingDeadlineForFiscalYear(fiscalYear)
  if (d.status !== 'determined') throw new Error('unreachable: no bill facts')
  const { status: _status, ...deadline } = d
  return deadline
}

/**
 * The next PRESUMED filing deadline that has not yet passed.
 *
 * It is the earliest date the deadline can be for its fiscal year: a late
 * actual bill only moves the deadline later. A February 1 deadline belongs to
 * the fiscal year that began the previous July, so the fiscal year is the
 * calendar year the deadline falls in.
 */
export function nextFilingDeadline(today: CalendarDay = todayInBoston()): FilingDeadline {
  assertDay(today, 'today')
  const thisYear = presumedDeadline(today.year)
  return daysBetween(today, thisYear.date) >= 0 ? thisYear : presumedDeadline(today.year + 1)
}

export interface FilingWindow {
  /** The fiscal year asked about. */
  fiscalYear: number
  /** That fiscal year's own deadline, or why it cannot be stated. */
  deadline: FiscalYearDeadline
  /**
   * upcoming / due-today / passed for a determined deadline. `passed` is
   * final: nothing re-opens that fiscal year.
   *   undetermined  the bill facts contradict the statute; no claim is made.
   */
  timing: 'upcoming' | 'due-today' | 'passed' | 'undetermined'
  /** Whole Boston days to the deadline; negative once passed; null when undetermined. */
  daysLeft: number | null
  /**
   * Only when this year's deadline has passed: the next presumed deadline,
   * which belongs to a LATER fiscal year and concerns that year's assessment,
   * not this one.
   */
  nextOpportunity: FilingDeadline | null
}

/**
 * Where a fiscal year's filing window stands on `today`.
 *
 * This is the function to use whenever an assessment of a stated fiscal year
 * is on screen. `nextFilingDeadline` answers a different question (when is
 * the next deadline for anything) and must never be shown as the deadline of
 * an assessment whose own deadline has passed.
 */
export function filingWindow(fiscalYear: number, today: CalendarDay, bill: ActualBillFacts = {}): FilingWindow {
  assertDay(today, 'today')
  const deadline = filingDeadlineForFiscalYear(fiscalYear, bill)
  if (deadline.status !== 'determined') {
    return { fiscalYear, deadline, timing: 'undetermined', daysLeft: null, nextOpportunity: null }
  }
  const daysLeft = daysBetween(today, deadline.date)
  const timing = daysLeft > 0 ? 'upcoming' : daysLeft === 0 ? 'due-today' : 'passed'
  let nextOpportunity: FilingDeadline | null = null
  if (timing === 'passed') {
    const next = nextFilingDeadline(today)
    // A presumed date is the earliest possible; it can never re-open this year.
    nextOpportunity = next.fiscalYear > fiscalYear ? next : presumedDeadline(fiscalYear + 1)
  }
  return { fiscalYear, deadline, timing, daysLeft, nextOpportunity }
}

/**
 * The deadline a DOCUMENT about fiscal year `fiscalYear` may state, given the
 * next deadline the reader is working to (`nextFilingDeadline(today).date`).
 *
 * A document prepared from one year's figures must give that year's own
 * deadline. When it is earlier than the next deadline it has passed, and the
 * next deadline is reported only as belonging to a later fiscal year, never as
 * this assessment's.
 */
export function documentDeadline(fiscalYear: number, nextDeadline: CalendarDay): {
  own: CalendarDay
  passed: boolean
  /** The next deadline and its fiscal year, only when `own` has passed. */
  next: { date: CalendarDay; fiscalYear: number } | null
} {
  assertDay(nextDeadline, 'next deadline')
  const own = presumedDeadline(fiscalYear).date
  const passed = isBefore(own, nextDeadline)
  // A presumed deadline falls in the calendar year that names its fiscal year.
  return { own, passed, next: passed ? { date: nextDeadline, fiscalYear: nextDeadline.year } : null }
}

export interface Countdown {
  deadline: FilingDeadline
  /** Whole days left, counted in Boston. Zero on the deadline day itself. */
  daysLeft: number
  hoursLeft: number
  minutesLeft: number
  secondsLeft: number
  /** Milliseconds to the 5:00 pm Boston in-person cut-off. Zero once it has passed. */
  totalMs: number
  /** True once the 5:00 pm in-person cut-off on the deadline day has gone by. */
  passed: boolean
  /**
   * True after the in-person cut-off on the deadline day itself: an
   * application mailed by US Mail, first class, and postmarked by the US Postal
   * Service that day is still timely (Form 128). False at midnight.
   */
  postmarkStillTimely: boolean
}

export function countdown(now: Date = new Date()): Countdown {
  const today = todayInBoston(now)
  const deadline = nextFilingDeadline(today)
  const cutoff = cutoffInstant(deadline.date)
  const totalMs = Math.max(0, cutoff.getTime() - now.getTime())
  const seconds = Math.floor(totalMs / 1000)
  const daysLeft = Math.max(0, daysBetween(today, deadline.date))
  return {
    deadline,
    // Counted from the calendar, so "1 day left" means tomorrow, whatever
    // the hour. The clock figures below carry the hours.
    daysLeft,
    hoursLeft: Math.floor((seconds % 86_400) / 3600),
    minutesLeft: Math.floor((seconds % 3600) / 60),
    secondsLeft: seconds % 60,
    totalMs,
    passed: totalMs === 0,
    postmarkStillTimely: totalMs === 0 && daysLeft === 0,
  }
}

/* ------------------------------------------------------------------ *
 * What follows the filing
 * ------------------------------------------------------------------ */

export interface AppealTimeline {
  /** The day the application was filed, if the owner has told us. */
  filedOn: CalendarDay | null
  /** The day the assessors' three months run out. */
  assessorsDecideBy: CalendarDay | null
  /** The day the application is deemed denied if they have not acted. */
  deemedDeniedOn: CalendarDay | null
  /**
   * The DATE OF THE ASSESSORS' DECISION denying the application, as the
   * notice states it (s. 63), if there was one. Not the day it arrived.
   */
  deniedOn: CalendarDay | null
  /**
   * True when the stated decision is dated after the deemed-denial date. The
   * appeal is then counted from the deemed denial, the earlier date: a later
   * decision does not restart the three months, and counting from it could
   * show a date later than the true one.
   */
  decisionAfterDeemedDenial: boolean
  /**
   * True when the dates given cannot be right (a decision before the filing).
   * No later date is computed from them.
   */
  inconsistent: boolean
  /**
   * Last day to petition the Appellate Tax Board: three months from the
   * denial, actual or deemed, moved past a Sunday or legal holiday
   * (`rollAtbPetitionDay`). Null until there is a filing date to count from.
   */
  atbPetitionBy: CalendarDay | null
  /** The end of the three months before any Sunday or holiday adjustment. */
  atbPetitionNominal: CalendarDay | null
  /**
   * Unresolved readings under which the true last day could be later than
   * `atbPetitionBy` (holidays.ts `atbUnresolvedReadings`). Empty when the date
   * rests only on established rules. When not empty, `atbPetitionBy` is a
   * conservative, PROVISIONAL last day: safe to act by, but its passing does
   * not establish that the period has ended. Never used to compute a later date.
   */
  atbPetitionUnresolved: AtbUnresolvedReading[]
  /** Which of the two denials the ATB date was counted from. */
  atbCountedFrom: 'written-denial' | 'deemed-denial' | null
  /** True while the dates are hypothetical because nothing has been filed. */
  projected: boolean
}

/**
 * The dates that follow a filing.
 *
 * `filedOn` is the date the application actually went in. When it is not
 * known, the deadline is used and every date is marked `projected`, because
 * filing a day earlier moves all of them a day earlier with it.
 */
export function appealTimeline(input: {
  filedOn?: CalendarDay | null
  deniedOn?: CalendarDay | null
  fallbackFilingDate?: CalendarDay | null
}): AppealTimeline {
  const filedOn = input.filedOn ?? input.fallbackFilingDate ?? null
  const deniedOn = input.deniedOn ?? null
  if (filedOn !== null) assertDay(filedOn, 'filing date')
  if (deniedOn !== null) assertDay(deniedOn, 'decision date')

  const none = (inconsistent: boolean): AppealTimeline => ({
    filedOn,
    assessorsDecideBy: null,
    deemedDeniedOn: null,
    deniedOn,
    atbPetitionBy: null,
    atbPetitionNominal: null,
    atbPetitionUnresolved: [],
    atbCountedFrom: null,
    projected: input.filedOn === null || input.filedOn === undefined,
    decisionAfterDeemedDenial: false,
    inconsistent,
  })
  if (!filedOn) return { ...none(false), filedOn: null, projected: true }

  // Assessors act within three months of filing unless the applicant agrees
  // in writing to extend; an agreed extension is not modelled (docs/A03).
  const deemedDeniedOn = addMonths(filedOn, ASSESSORS_MONTHS)
  // A decision cannot precede the application it decides: keep the filing's
  // own date, withhold the appeal date that would depend on the bad one.
  if (deniedOn && isBefore(deniedOn, filedOn)) {
    return { ...none(true), assessorsDecideBy: deemedDeniedOn, deemedDeniedOn }
  }
  // A decision dated after the deemed denial does not restart the clock.
  const decisionAfterDeemedDenial = deniedOn !== null && isBefore(deemedDeniedOn, deniedOn)
  const fromDecision = deniedOn !== null && !decisionAfterDeemedDenial
  const atbPetitionNominal = addMonths(fromDecision ? deniedOn : deemedDeniedOn, ATB_MONTHS)
  const atbPetitionBy = rollAtbPetitionDay(atbPetitionNominal)

  return {
    filedOn,
    assessorsDecideBy: deemedDeniedOn,
    deemedDeniedOn,
    deniedOn,
    atbPetitionBy,
    atbPetitionNominal,
    atbPetitionUnresolved: atbUnresolvedReadings(atbPetitionBy),
    atbCountedFrom: fromDecision ? 'written-denial' : 'deemed-denial',
    projected: input.filedOn === null || input.filedOn === undefined,
    decisionAfterDeemedDenial,
    inconsistent: false,
  }
}

/**
 * The arithmetic contract 0.2 attaches to a homeowner-REPORTED written denial
 * (`written-denial-on`, the day a denial was RECEIVED): the deemed-denial date
 * from the filing, and the petition date counted from the reported day.
 *
 * The petition date here is NOT the legal deadline. The appeal runs from the
 * date of the decision (s. 65), which can be earlier than the day the notice
 * arrived, so a date counted from receipt can be later than the true one. It
 * exists only so that the agent's evidence and the C-02 verifier compute the
 * same thing; C-02 never verifies a claim built on it (docs/A03_DEADLINES.md).
 */
export function reportedDenialArithmetic(filedOn: CalendarDay, reportedOn: CalendarDay): {
  deemedDeniedOn: CalendarDay
  atbPetitionBy: CalendarDay
} {
  assertDay(filedOn, 'filing date')
  assertDay(reportedOn, 'reported denial date')
  return {
    deemedDeniedOn: addMonths(filedOn, ASSESSORS_MONTHS),
    atbPetitionBy: rollAtbPetitionDay(addMonths(reportedOn, ATB_MONTHS)),
  }
}

/* ------------------------------------------------------------------ *
 * React
 * ------------------------------------------------------------------ */

/**
 * Today's date in Boston, as a value that only changes when the date does.
 *
 * `todayInBoston()` builds a new object every call, which would re-run every
 * calculation downstream on every render. This holds one, and swaps it only
 * when the day actually turns, so a tab left open overnight does not go on
 * counting down to yesterday.
 */
export function useToday(): CalendarDay {
  const [today, setToday] = useState<CalendarDay>(() => todayInBoston())

  useEffect(() => {
    const id = window.setInterval(() => {
      const now = todayInBoston()
      setToday((held) => (toISO(held) === toISO(now) ? held : now))
    }, 60_000)
    return () => window.clearInterval(id)
  }, [])

  return today
}
