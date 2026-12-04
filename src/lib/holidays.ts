/**
 * Massachusetts legal holidays, and the day a municipal payment due date
 * rolls to when it falls on a closed day.
 *
 * Source: G.L. c. 4, s. 7, clause Eighteenth (checked 2026-12-04).
 *   https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7
 *
 * Statewide, the clause names January 1, June 19, July 4, November 11 and
 * Christmas Day "or the day following when any of said days occurs on Sunday";
 * the third Monday in January, February and April; the last Monday in May;
 * the first Monday in September; the second Monday in October; and
 * Thanksgiving Day. A fixed-date holiday that falls on a SATURDAY is not moved
 * by the statute, and it is a closed day anyway.
 *
 * Evacuation Day (March 17) and Bunker Hill Day (June 17) are legal holidays
 * in Suffolk County only, but the same clause requires state and municipal
 * offices in Suffolk County to be "open for business and appropriately
 * staffed" on them. Boston City Hall is therefore open, and a due date on
 * either day does NOT roll. Rolling on them would show a later date than the
 * true one, which is the unsafe direction.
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

/**
 * Suffolk County's two extra legal holidays. Listed so that tests and
 * documentation can show they are deliberately NOT treated as closed days.
 */
export function suffolkOnlyHolidays(year: number): LegalHoliday[] {
  return [
    { name: 'Evacuation Day', date: fixed(year, 3, 17) },
    { name: 'Bunker Hill Day', date: fixed(year, 6, 17) },
  ]
}

const same = (a: CalendarDay, b: CalendarDay) => a.year === b.year && a.month === b.month && a.day === b.day

/** The statewide legal holiday on this day, if there is one. */
export function legalHolidayOn(d: CalendarDay): LegalHoliday | null {
  return massachusettsLegalHolidays(d.year).find((h) => same(h.date, d)) ?? null
}

/** Why a day is closed for the purpose of a municipal payment deadline, or null when it is open. */
export function closedReason(d: CalendarDay): 'saturday' | 'sunday' | 'legal-holiday' | null {
  const dow = weekday(d.year, d.month, d.day)
  if (dow === 6) return 'saturday'
  if (dow === 0) return 'sunday'
  return legalHolidayOn(d) ? 'legal-holiday' : null
}
