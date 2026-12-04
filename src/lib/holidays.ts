/**
 * Massachusetts legal holidays, and the day a deadline rolls to when it falls
 * on one.
 *
 * Source: G.L. c. 4, s. 7, clause Eighteenth (checked 2026-12-04).
 *   https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7
 *
 * Statewide, the clause names January 1, June 19, July 4, November 11 and
 * Christmas Day "or the day following when any of said days occurs on Sunday";
 * the third Monday in January, February and April; the last Monday in May;
 * the first Monday in September; the second Monday in October; and
 * Thanksgiving Day. A fixed-date holiday that falls on a SATURDAY is not moved
 * by the statute: the Saturday itself is the legal holiday.
 *
 * SUFFOLK COUNTY. "'Legal holiday' shall also include, with respect to Suffolk
 * county only, Evacuation Day, on March seventeenth, and Bunker Hill Day, on
 * June seventeenth, or the day following when said days occur on Sunday;
 * provided, however, that all state and municipal agencies ... located in
 * Suffolk county shall be open for business". The proviso keeps offices open;
 * it does not take away the days' status as legal holidays. A deadline rule
 * that rolls for a "legal holiday" therefore rolls for them in Suffolk County,
 * which is where Boston's Board of Assessors sits (see `bostonClosedReason`).
 * (A-03 round 1 wrongly treated them as ordinary days.)
 *
 * Thanksgiving Day is named without a date. It is set by proclamation; this
 * file uses the fourth Thursday in November, the date proclaimed in every
 * recent year. That is a documented assumption, not a statutory rule.
 *
 * Every date here is a plain calendar day (see deadline.ts). No time zone is
 * involved, so nothing here can drift across midnight UTC.
 */
import type { CalendarDay } from './deadline'

export interface LegalHoliday {
  date: CalendarDay
  name: string
}

/** Day of the week for a calendar day: 0 Sunday through 6 Saturday. */
const weekday = (year: number, month: number, day: number): number =>
  new Date(Date.UTC(year, month - 1, day)).getUTCDay()

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

/** The nth (1-based) given weekday of a month. */
function nthWeekday(year: number, month: number, dow: number, n: number): CalendarDay {
  const first = weekday(year, month, 1)
  return { year, month, day: 1 + ((dow - first + 7) % 7) + (n - 1) * 7 }
}

/** The last given weekday of a month. */
function lastWeekday(year: number, month: number, dow: number): CalendarDay {
  const last = daysInMonth(year, month)
  return { year, month, day: last - ((weekday(year, month, last) - dow + 7) % 7) }
}

/** A fixed-date holiday, moved to Monday when it falls on a Sunday (and only then). */
function fixed(year: number, month: number, day: number): CalendarDay {
  return weekday(year, month, day) === 0 ? { year, month, day: day + 1 } : { year, month, day }
}

const MONDAY = 1
const THURSDAY = 4

/** The statewide legal holidays observed in a calendar year, in date order. */
export function massachusettsLegalHolidays(year: number): LegalHoliday[] {
  if (!Number.isInteger(year) || year < 1900 || year > 2999) throw new RangeError('year out of range')
  const list: LegalHoliday[] = [
    { name: "New Year's Day", date: fixed(year, 1, 1) },
    { name: 'Martin Luther King Jr. Day', date: nthWeekday(year, 1, MONDAY, 3) },
    { name: "Washington's Birthday", date: nthWeekday(year, 2, MONDAY, 3) },
    { name: "Patriots' Day", date: nthWeekday(year, 4, MONDAY, 3) },
    { name: 'Memorial Day', date: lastWeekday(year, 5, MONDAY) },
    { name: 'Juneteenth', date: fixed(year, 6, 19) },
    { name: 'Independence Day', date: fixed(year, 7, 4) },
    { name: 'Labor Day', date: nthWeekday(year, 9, MONDAY, 1) },
    { name: 'Columbus Day', date: nthWeekday(year, 10, MONDAY, 2) },
    { name: 'Veterans Day', date: fixed(year, 11, 11) },
    { name: 'Thanksgiving Day', date: nthWeekday(year, 11, THURSDAY, 4) },
    { name: 'Christmas Day', date: fixed(year, 12, 25) },
  ]
  return list.sort((a, b) => a.date.month - b.date.month || a.date.day - b.date.day)
}

/** Suffolk County's two additional legal holidays (Sunday dates move to Monday). */
export function suffolkOnlyHolidays(year: number): LegalHoliday[] {
  return [
    { name: 'Evacuation Day', date: fixed(year, 3, 17) },
    { name: 'Bunker Hill Day', date: fixed(year, 6, 17) },
  ]
}

const same = (a: CalendarDay, b: CalendarDay) => a.year === b.year && a.month === b.month && a.day === b.day

/** Where a holiday must be observed: statewide only, or in Suffolk County (Boston). */
export type HolidayPlace = 'statewide' | 'suffolk'

/** The legal holiday on this day, if there is one, for the given place. */
export function legalHolidayOn(d: CalendarDay, place: HolidayPlace = 'statewide'): LegalHoliday | null {
  const list = place === 'suffolk' ? [...massachusettsLegalHolidays(d.year), ...suffolkOnlyHolidays(d.year)] : massachusettsLegalHolidays(d.year)
  return list.find((h) => same(h.date, d)) ?? null
}

export type ClosedReason = 'saturday' | 'sunday' | 'legal-holiday'

/**
 * Why a day does not count as the last day for a BOSTON property-tax payment,
 * and so for the abatement deadline tied to it, or null when it does.
 *
 * G.L. c. 59, s. 57C: a last day that "occurs on a Saturday, Sunday or legal
 * holiday" moves to "the next day on which a municipal office is open". The
 * assessors are in Suffolk County, so Suffolk's legal holidays count.
 */
export function bostonClosedReason(d: CalendarDay): ClosedReason | null {
  const dow = weekday(d.year, d.month, d.day)
  if (dow === 6) return 'saturday'
  if (dow === 0) return 'sunday'
  return legalHolidayOn(d, 'suffolk') ? 'legal-holiday' : null
}


/**
 * Why the last day of the Appellate Tax Board petition period moves, or null
 * when it does not. Deliberately NOT the s. 57C rule.
 *
 * The three months are set by statute (G.L. c. 59, s. 65), so G.L. c. 4, s. 9
 * governs: an act whose last day "falls on Sunday or a legal holiday" may be
 * performed "on the next succeeding business day". It names no Saturday.
 * 831 CMR 1.36 also rolls a Saturday, but only for periods "prescribed or
 * allowed by these Rules", which this period is not. A plain Saturday
 * therefore does not move the date (the earlier, conservative reading; a USPS
 * postmark that Saturday is timely under 831 CMR 1.11). A statewide legal
 * holiday that falls on a Saturday does move it.
 *
 * Suffolk-only holidays are not applied: whether the Board's Boston location
 * makes them count for a statewide tribunal is unresolved, so the earlier
 * date is kept (docs/A03_DEADLINES.md).
 */
export function atbRollReason(d: CalendarDay): Exclude<ClosedReason, 'saturday'> | null {
  if (weekday(d.year, d.month, d.day) === 0) return 'sunday'
  return legalHolidayOn(d, 'statewide') ? 'legal-holiday' : null
}

/**
 * An unresolved reading under which the last day to petition the Appellate
 * Tax Board could be LATER than the day computed here:
 *
 *   plain-saturday   the day is a Saturday that is not a statewide legal
 *                    holiday. c. 4, s. 9 names no Saturday; 831 CMR 1.36 rolls
 *                    one only for periods set by the Board's own rules. Not
 *                    settled for this statutory period.
 *   suffolk-holiday  the day is Evacuation Day or Bunker Hill Day, a legal
 *                    holiday in Suffolk County only. Whether it extends a
 *                    petition to the statewide Board, which sits in Boston, is
 *                    not settled.
 *
 * The computed day is then a conservative, PROVISIONAL last day: acting by it
 * is safe, but its passing does not establish that the period has ended. No
 * later date is derived from either reading (docs/A03_DEADLINES.md, section 3).
 */
export type AtbUnresolvedReading = 'plain-saturday' | 'suffolk-holiday'

/** The Suffolk-only legal holiday on this day, if there is one. */
export function suffolkOnlyHolidayOn(d: CalendarDay): LegalHoliday | null {
  if (legalHolidayOn(d, 'statewide')) return null
  return suffolkOnlyHolidays(d.year).find((h) => same(h.date, d)) ?? null
}

/** The unresolved readings that apply to an ATB petition's computed last day, in a fixed order. Empty when none does. */
export function atbUnresolvedReadings(d: CalendarDay): AtbUnresolvedReading[] {
  const out: AtbUnresolvedReading[] = []
  if (weekday(d.year, d.month, d.day) === 6 && !legalHolidayOn(d, 'statewide')) out.push('plain-saturday')
  if (suffolkOnlyHolidayOn(d)) out.push('suffolk-holiday')
  return out
}

/** True when the day is a business day for c. 4, s. 9: not a weekend, not a statewide legal holiday. */
export function isStatewideBusinessDay(d: CalendarDay): boolean {
  const dow = weekday(d.year, d.month, d.day)
  return dow !== 0 && dow !== 6 && !legalHolidayOn(d, 'statewide')
}
