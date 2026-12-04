/**
 * A-03: the filing deadline and the appeal timeline against their sources.
 *
 * Every expected date here was worked out by hand from the statute cited in
 * its test (docs/A03_DEADLINES.md), with the weekday checked independently, so
 * these tests state the law rather than echo the implementation. They use no
 * local-time Date methods; `npm test` is run under both TZ=UTC and
 * TZ=America/New_York (see the A-03 report).
 */
import { describe, expect, it } from 'vitest'
import {
  addDays,
  appealTimeline,
  countdown,
  cutoffInstant,
  documentDeadline,
  filingDeadlineForFiscalYear,
  filingWindow,
  isCalendarDay,
  nextFilingDeadline,
  parseISO,
  rollAtbPetitionDay,
  rollToBusinessDay,
  todayInBoston,
  toISO,
  weekdayOf,
  type CalendarDay,
  type FiscalYearDeadline,
} from '../deadline'
import { atbRollReason, bostonClosedReason, legalHolidayOn, massachusettsLegalHolidays, suffolkOnlyHolidays } from '../holidays'

const d = (iso: string): CalendarDay => {
  const parsed = parseISO(iso)
  if (!parsed) throw new Error(`bad test date ${iso}`)
  return parsed
}
const iso = (x: CalendarDay | null | undefined) => (x ? toISO(x) : null)
function determined(x: FiscalYearDeadline) {
  if (x.status !== 'determined') throw new Error(`expected a determined deadline, got ${x.reason}`)
  return x
}

describe('G.L. c. 4, s. 7 cl. 18: Massachusetts legal holidays', () => {
  it('lists the 2027 statewide holidays, moving only a SUNDAY fixed date to Monday', () => {
    // 2027-01-01 is a Friday. July 4 is a Sunday (observed Monday July 5); June 19 and
    // December 25 are Saturdays and the statute does not move them.
    expect(massachusettsLegalHolidays(2027).map((h) => `${toISO(h.date)} ${h.name}`)).toEqual([
      "2027-01-01 New Year's Day",
      '2027-01-18 Martin Luther King Jr. Day',
      "2027-02-15 Washington's Birthday",
      "2027-04-19 Patriots' Day",
      '2027-05-31 Memorial Day',
      '2027-06-19 Juneteenth',
      '2027-07-05 Independence Day',
      '2027-09-06 Labor Day',
      '2027-10-11 Columbus Day',
      '2027-11-11 Veterans Day',
      '2027-11-25 Thanksgiving Day',
      '2027-12-25 Christmas Day',
    ])
  })

  it('observes Juneteenth on Monday when June 19 is a Sunday (2022)', () => {
    expect(weekdayOf(d('2022-06-19'))).toBe(0)
    expect(legalHolidayOn(d('2022-06-20'))?.name).toBe('Juneteenth')
    expect(legalHolidayOn(d('2022-06-19'))).toBeNull()
  })

  it('keeps the Suffolk-only days as legal holidays in Boston: the open-office proviso does not remove the status', () => {
    // c. 4, s. 7 cl. 18: "'Legal holiday' shall also include, with respect to Suffolk county
    // only, Evacuation Day ... and Bunker Hill Day ...; provided, however, that ... offices
    // located in Suffolk county shall be open for business". A-03 round 2 correction.
    expect(suffolkOnlyHolidays(2027).map((h) => toISO(h.date))).toEqual(['2027-03-17', '2027-06-17'])
    expect(bostonClosedReason(d('2027-03-17'))).toBe('legal-holiday') // a Wednesday
    expect(bostonClosedReason(d('2027-06-17'))).toBe('legal-holiday') // a Thursday
    expect(legalHolidayOn(d('2027-06-17'), 'suffolk')?.name).toBe('Bunker Hill Day')
    expect(legalHolidayOn(d('2027-06-17'), 'statewide')).toBeNull()
    // On a Sunday they move to Monday: Bunker Hill Day 2029 is Sunday June 17.
    expect(weekdayOf(d('2029-06-17'))).toBe(0)
    expect(bostonClosedReason(d('2029-06-18'))).toBe('legal-holiday')
  })

  it('never falls on February 1-3 or May 1-3, so the February 1 and May 1 rules only ever roll for weekends', () => {
    // This is why the agent's mandatory `holidays-not-modelled` limitation cannot change a
    // presumed (February 1) deadline: holidays and weekends give the same date.
    const weekendOnly = (x: CalendarDay) => (weekdayOf(x) === 6 ? addDays(x, 2) : weekdayOf(x) === 0 ? addDays(x, 1) : x)
    for (let year = 2000; year <= 2100; year++) {
      for (const [month, day] of [[2, 1], [2, 2], [2, 3], [5, 1], [5, 2], [5, 3]]) {
        expect(legalHolidayOn({ year, month, day }), `${year}-${month}-${day}`).toBeNull()
      }
      expect(toISO(rollToBusinessDay({ year, month: 2, day: 1 }))).toBe(toISO(weekendOnly({ year, month: 2, day: 1 })))
    }
  })
})

describe('G.L. c. 59, ss. 59 and 57C: the ordinary (presumed February 1) deadline', () => {
  it.each([
    // [fiscal year, deadline, why]
    [2025, '2025-02-03', 'February 1 2025 is a Saturday'],
    [2026, '2026-02-02', 'February 1 2026 is a Sunday'],
    [2027, '2027-02-01', 'a Monday: Boston lists February 1, 2027'],
    [2028, '2028-02-01', 'a Tuesday'],
    [2031, '2031-02-03', 'a Saturday'],
    [2032, '2032-02-02', 'a Sunday'],
  ] as const)('FY%i: %s (%s)', (fy, expected, _why) => {
    const x = determined(filingDeadlineForFiscalYear(fy))
    expect(toISO(x.date)).toBe(expected)
    expect(toISO(x.nominal)).toBe(`${fy}-02-01`)
    expect(x.rolled).toBe(expected !== `${fy}-02-01`)
    expect(x.basis).toBe('presumed-february-1')
    expect(x.fiscalYear).toBe(fy)
  })

  it('records why the date moved', () => {
    expect(determined(filingDeadlineForFiscalYear(2025)).rolledPast).toEqual(['saturday', 'sunday'])
    expect(determined(filingDeadlineForFiscalYear(2026)).rolledPast).toEqual(['sunday'])
    expect(determined(filingDeadlineForFiscalYear(2027)).rolledPast).toEqual([])
  })
})

describe('s. 57C: an actual bill mailed after December 31', () => {
  const byMailing = (fy: number, mailed: string) => determined(filingDeadlineForFiscalYear(fy, { mailedOn: d(mailed) }))

  it('a bill mailed on December 31 is on time: February 1', () => {
    expect(toISO(byMailing(2027, '2026-12-31').date)).toBe('2027-02-01')
  })

  it('a bill mailed on January 1 is late: May 1, a Saturday in 2027, rolls to Monday May 3', () => {
    const x = byMailing(2027, '2027-01-01')
    expect(toISO(x.nominal)).toBe('2027-05-01')
    expect(toISO(x.date)).toBe('2027-05-03')
    expect(x.basis).toBe('bill-mailing-date')
  })

  it('May 1 governs when 30 days after mailing is earlier', () => {
    expect(toISO(byMailing(2027, '2027-01-15').nominal)).toBe('2027-05-01') // +30 = Feb 14
  })

  it('30 days after mailing governs when it is later than May 1', () => {
    expect(toISO(byMailing(2027, '2027-04-10').date)).toBe('2027-05-10') // a Monday
  })

  it('rolls past a Sunday AND the Memorial Day holiday after it', () => {
    // 2027-04-30 + 30 = Sunday May 30; Monday May 31 is Memorial Day; Tuesday June 1 is open.
    const x = byMailing(2027, '2027-04-30')
    expect(toISO(x.nominal)).toBe('2027-05-30')
    expect(toISO(x.date)).toBe('2027-06-01')
    expect(x.rolledPast).toEqual(['sunday', 'legal-holiday'])
  })

  it('a Saturday Juneteenth is not moved by the statute, so the roll ends on Monday', () => {
    // 2027-05-20 + 30 = Saturday June 19 → Monday June 21 (open).
    expect(toISO(byMailing(2027, '2027-05-20').date)).toBe('2027-06-21')
  })

  it('a Sunday Juneteenth observed on Monday moves the due date to Tuesday (2022)', () => {
    // 2022-05-21 + 30 = Monday June 20, the observed Juneteenth → Tuesday June 21.
    expect(toISO(byMailing(2022, '2022-05-21').date)).toBe('2022-06-21')
  })

  it('rolls past Bunker Hill Day, a Suffolk County legal holiday (s. 57C)', () => {
    // 2027-05-18 + 30 = Thursday June 17, Bunker Hill Day → Friday June 18.
    const x = byMailing(2027, '2027-05-18')
    expect([toISO(x.nominal), toISO(x.date), x.rolledPast]).toEqual(['2027-06-17', '2027-06-18', ['legal-holiday']])
  })

  it('counts days across a leap February correctly', () => {
    // 2028-01-30 + 30 = 2028-02-29 (a leap day), earlier than May 1 → May 1 2028, a Monday.
    expect(toISO(addDays(d('2028-01-30'), 30))).toBe('2028-02-29')
    expect(toISO(byMailing(2028, '2028-01-30').date)).toBe('2028-05-01')
  })

  it('abstains when the mailing date is outside the fiscal year', () => {
    expect(filingDeadlineForFiscalYear(2027, { mailedOn: d('2026-06-30') })).toEqual({ status: 'undetermined', fiscalYear: 2027, reason: 'bill-mailed-outside-fiscal-year' })
    expect(filingDeadlineForFiscalYear(2027, { mailedOn: d('2027-07-01') })).toMatchObject({ status: 'undetermined' })
  })
})

describe('the due date printed on the actual bill', () => {
  it('is used when it is consistent with s. 57C', () => {
    const late = determined(filingDeadlineForFiscalYear(2027, { dueOn: d('2027-05-10') }))
    expect([toISO(late.date), late.basis]).toEqual(['2027-05-10', 'bill-due-date'])
    // A printed Saturday May 1 still rolls to Monday.
    expect(toISO(determined(filingDeadlineForFiscalYear(2027, { dueOn: d('2027-05-01') })).date)).toBe('2027-05-03')
    // A printed February 1, or its already-rolled date, is the ordinary deadline.
    expect(toISO(determined(filingDeadlineForFiscalYear(2026, { dueOn: d('2026-02-02') })).date)).toBe('2026-02-02')
    expect(toISO(determined(filingDeadlineForFiscalYear(2026, { dueOn: d('2026-02-01') })).date)).toBe('2026-02-02')
  })

  it('abstains when it contradicts the statute rather than correcting it', () => {
    // Between February and May 1, or in another fiscal year: not a quarterly actual-bill due date.
    expect(filingDeadlineForFiscalYear(2027, { dueOn: d('2027-03-15') })).toEqual({ status: 'undetermined', fiscalYear: 2027, reason: 'bill-due-date-inconsistent' })
    expect(filingDeadlineForFiscalYear(2027, { dueOn: d('2026-02-02') })).toMatchObject({ reason: 'bill-due-date-inconsistent' })
  })

  it('abstains when the due date and the mailing date imply different deadlines', () => {
    // Mailed in December (on time → February 1) yet printed due May 10.
    expect(filingDeadlineForFiscalYear(2027, { mailedOn: d('2026-12-20'), dueOn: d('2027-05-10') })).toMatchObject({ status: 'undetermined', reason: 'bill-facts-disagree' })
    // Agreeing facts are accepted.
    expect(determined(filingDeadlineForFiscalYear(2027, { mailedOn: d('2027-04-10'), dueOn: d('2027-05-10') })).basis).toBe('bill-due-date')
  })
})

describe('a fiscal year’s own window versus the next filing opportunity', () => {
  it('on 2026-12-04 the FY2026 window has passed and is never given FY2027’s date', () => {
    const w = filingWindow(2026, d('2026-12-04'))
    expect(w.timing).toBe('passed')
    expect(w.deadline.status === 'determined' && toISO(w.deadline.date)).toBe('2026-02-02')
    expect(w.nextOpportunity?.fiscalYear).toBe(2027)
    expect(iso(w.nextOpportunity?.date)).toBe('2027-02-01')
  })

  it('before, on and after the FY2027 deadline', () => {
    expect(filingWindow(2027, d('2026-12-04'))).toMatchObject({ timing: 'upcoming', daysLeft: 59, nextOpportunity: null })
    expect(filingWindow(2027, d('2027-02-01'))).toMatchObject({ timing: 'due-today', daysLeft: 0, nextOpportunity: null })
    const after = filingWindow(2027, d('2027-02-02'))
    expect(after).toMatchObject({ timing: 'passed', daysLeft: -1 })
    expect([after.nextOpportunity?.fiscalYear, iso(after.nextOpportunity?.date)]).toEqual([2028, '2028-02-01'])
  })

  it('a late actual bill keeps the year open past February 1', () => {
    expect(filingWindow(2027, d('2027-03-01'), { mailedOn: d('2027-01-15') })).toMatchObject({ timing: 'upcoming', daysLeft: 63 })
  })

  it('reports an undetermined window, with no date and no next opportunity, when the bill facts conflict', () => {
    expect(filingWindow(2027, d('2027-03-01'), { dueOn: d('2027-03-15') })).toMatchObject({ timing: 'undetermined', daysLeft: null, nextOpportunity: null })
  })

  it('nextFilingDeadline crosses the calendar year in Boston days', () => {
    expect(nextFilingDeadline(d('2026-12-31')).fiscalYear).toBe(2027)
    expect(nextFilingDeadline(d('2027-01-01')).fiscalYear).toBe(2027)
    expect(nextFilingDeadline(d('2026-02-02')).fiscalYear).toBe(2026) // the rolled FY2026 deadline day itself
    expect(nextFilingDeadline(d('2026-02-03')).fiscalYear).toBe(2027)
  })

  it('a document about an expired year states that year’s deadline as passed, and the next one as another year’s', () => {
    expect(documentDeadline(2026, d('2027-02-01'))).toEqual({ own: d('2026-02-02'), passed: true, next: { date: d('2027-02-01'), fiscalYear: 2027 } })
    expect(documentDeadline(2027, d('2027-02-01'))).toEqual({ own: d('2027-02-01'), passed: false, next: null })
  })
})

describe('Boston time, not the reader’s or UTC', () => {
  it('reads today in Boston: 03:30 UTC on February 2 is still February 1 in Boston', () => {
    expect(toISO(todayInBoston(new Date('2027-02-02T03:30:00Z')))).toBe('2027-02-01')
    expect(toISO(todayInBoston(new Date('2027-02-02T05:00:00Z')))).toBe('2027-02-02')
  })

  it('uses daylight time for a May deadline: 5:00 pm EDT is 21:00 UTC', () => {
    expect(cutoffInstant(d('2027-05-03')).toISOString()).toBe('2027-05-03T21:00:00.000Z')
  })

  it('after the 5:00 pm in-person cut-off a USPS postmark that day is still on time; at midnight it is not', () => {
    const evening = countdown(new Date('2027-02-01T23:30:00Z')) // 6:30 pm Boston
    expect([evening.passed, evening.postmarkStillTimely, evening.deadline.fiscalYear]).toEqual([true, true, 2027])
    const morning = countdown(new Date('2027-02-01T15:00:00Z')) // 10:00 am Boston
    expect([morning.passed, morning.postmarkStillTimely]).toEqual([false, false])
    const nextDay = countdown(new Date('2027-02-02T05:30:00Z')) // 00:30 Boston, February 2
    expect([nextDay.postmarkStillTimely, nextDay.deadline.fiscalYear]).toEqual([false, 2028])
  })
})

describe('what follows the filing: G.L. c. 59, ss. 63-65', () => {
  const filed = d('2027-01-05') // deemed denied 2027-04-05

  it('counts the appeal from the decision date when the decision came first', () => {
    const t = appealTimeline({ filedOn: filed, deniedOn: d('2027-02-20') })
    expect([iso(t.atbPetitionBy), t.atbCountedFrom, t.decisionAfterDeemedDenial]).toEqual(['2027-05-20', 'written-denial', false])
  })

  it('a decision dated after the deemed denial does not restart the clock', () => {
    // Counted from 2027-04-05: Monday 2027-07-05 is the observed Independence Day → 07-06.
    const t = appealTimeline({ filedOn: filed, deniedOn: d('2027-04-20') })
    expect([iso(t.deemedDeniedOn), iso(t.atbPetitionBy), t.atbCountedFrom, t.decisionAfterDeemedDenial]).toEqual(['2027-04-05', '2027-07-06', 'deemed-denial', true])
  })

  it('a decision on the deemed-denial day itself gives the same date either way', () => {
    expect(iso(appealTimeline({ filedOn: filed, deniedOn: d('2027-04-05') }).atbPetitionBy)).toBe('2027-07-06')
  })

  it('withholds the appeal date when the decision precedes the filing, but keeps the filing’s own date', () => {
    const t = appealTimeline({ filedOn: filed, deniedOn: d('2027-01-01') })
    expect([t.inconsistent, iso(t.deemedDeniedOn), t.atbPetitionBy, t.atbCountedFrom]).toEqual([true, '2027-04-05', null, null])
  })

  it('clamps three months to a short February, in leap and common years', () => {
    expect(iso(appealTimeline({ filedOn: d('2027-11-30') }).deemedDeniedOn)).toBe('2028-02-29')
    expect(iso(appealTimeline({ filedOn: d('2026-11-30') }).deemedDeniedOn)).toBe('2027-02-28')
  })
})

describe('the Appellate Tax Board petition day: G.L. c. 4, s. 9, not the s. 57C rule', () => {
  // 831 CMR 1.36 rolls Saturdays too, but only for periods "prescribed or allowed by these
  // Rules"; the three months are prescribed by G.L. c. 59, s. 65. Section 9 names only a
  // Sunday or a legal holiday, and moves the act to the next business day.
  const atb = (filed: string, decided?: string) => appealTimeline({ filedOn: d(filed), deniedOn: decided ? d(decided) : null })

  it('a Sunday last day moves to Monday: decision 2026-08-29 → Sunday 2026-11-29 → 2026-11-30', () => {
    const t = atb('2026-07-15', '2026-08-29')
    expect([iso(t.atbPetitionNominal), iso(t.atbPetitionBy)]).toEqual(['2026-11-29', '2026-11-30'])
  })

  it('an observed holiday moves it: Monday 2027-07-05 (Independence Day observed) → 2027-07-06', () => {
    expect(iso(atb('2027-01-05').atbPetitionBy)).toBe('2027-07-06')
  })

  it('an ordinary Saturday does NOT move it (the earlier reading; a USPS postmark that day is timely)', () => {
    // Filed 2027-02-01 (deemed denied 2027-05-01); decision 2027-04-10 → Saturday 2027-07-10.
    expect(weekdayOf(d('2027-07-10'))).toBe(6)
    expect(iso(atb('2027-02-01', '2027-04-10').atbPetitionBy)).toBe('2027-07-10')
    expect(atbRollReason(d('2027-07-10'))).toBeNull()
  })

  it('a statewide holiday on a Saturday moves it past the weekend: Saturday Juneteenth 2027 → Monday 06-21', () => {
    // Decision 2027-03-19 → Saturday 2027-06-19, Juneteenth.
    expect(atbRollReason(d('2027-06-19'))).toBe('legal-holiday')
    expect(iso(atb('2027-01-05', '2027-03-19').atbPetitionBy)).toBe('2027-06-21')
  })

  it('consecutive closed days: Sunday 2027-05-30 then Memorial Day → Tuesday 2027-06-01', () => {
    expect(iso(rollAtbPetitionDay(d('2027-05-30')))).toBe('2027-06-01')
    // Through the timeline: filed 2026-11-30, deemed denied 2027-02-28, + 3 months = 2027-05-28,
    // a Friday, so no roll; a decision dated 2027-02-28 gives the same.
    expect(iso(atb('2026-11-30').atbPetitionBy)).toBe('2027-05-28')
    // A Friday holiday rolls over the weekend: Veterans Day 2022 was Friday November 11.
    expect(iso(rollAtbPetitionDay(d('2022-11-11')))).toBe('2022-11-14')
    // Christmas on Sunday 2022: observed Monday 12-26, so Sunday 12-25 → Tuesday 12-27.
    expect(iso(rollAtbPetitionDay(d('2022-12-25')))).toBe('2022-12-27')
  })

  it('does not apply the Suffolk-only days (unresolved for a statewide tribunal; the earlier date is kept)', () => {
    expect(atbRollReason(d('2027-06-17'))).toBeNull()
    expect(iso(rollAtbPetitionDay(d('2027-06-17')))).toBe('2027-06-17')
  })

  it('never moves the deemed-denial date itself, which is when an event happens, not an act', () => {
    // Filed 2026-11-28: deemed denied 2027-02-28, a Sunday, and that date stays.
    expect(weekdayOf(d('2027-02-28'))).toBe(0)
    expect(iso(atb('2026-11-28').deemedDeniedOn)).toBe('2027-02-28')
  })
})

describe('invalid input is refused, never guessed', () => {
  it('rejects dates that do not exist', () => {
    expect(parseISO('2027-02-29')).toBeNull()
    expect(parseISO('2028-02-29')).toEqual({ year: 2028, month: 2, day: 29 })
    expect(parseISO('2027-13-01')).toBeNull()
    expect(parseISO('02/01/2027')).toBeNull()
    expect(isCalendarDay({ year: 2027, month: 2, day: 30 })).toBe(false)
    expect(isCalendarDay({ year: 2027.5, month: 2, day: 1 })).toBe(false)
  })

  it('throws on an impossible day or fiscal year instead of computing from it', () => {
    expect(() => filingDeadlineForFiscalYear(1999)).toThrow(RangeError)
    expect(() => filingDeadlineForFiscalYear(2101)).toThrow(RangeError)
    expect(() => filingDeadlineForFiscalYear(2026.5)).toThrow(RangeError)
    expect(() => filingDeadlineForFiscalYear(2027, { mailedOn: { year: 2027, month: 2, day: 30 } })).toThrow(RangeError)
    expect(() => nextFilingDeadline({ year: 2026, month: 13, day: 1 })).toThrow(RangeError)
    expect(() => filingWindow(2027, { year: 2027, month: 2, day: 29 })).toThrow(RangeError)
    expect(() => appealTimeline({ filedOn: { year: 2027, month: 4, day: 31 } })).toThrow(RangeError)
  })
})
