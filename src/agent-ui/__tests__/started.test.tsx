/**
 * @vitest-environment happy-dom
 *
 * How investigation-started is shown: always the fiscal year and the analysis
 * mode, then where that year's filing window stands, exactly as
 * src/lib/deadline.ts (filingWindow) reports it. A presumed date says it is
 * presumed; a deadline the helper declines to give is never printed.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { filingDeadlineForFiscalYear, toISO, type ActualBillFacts, type CalendarDay } from '../../lib/deadline'
import { longDate } from '../../lib/format'
import { PASSED_PRESUMED_NOTE, PRESUMED_DEADLINE_NOTE } from '../../lib/legal'
import { Transcript } from '../components/Transcript'
import type { TranscriptEntry } from '../useInvestigation'
import { ABSTENTION_WORDS, BASIS_WORDS, startedWords } from '../words'
import { parseEvent, rawEvent } from './support/events'

afterEach(cleanup)

function show(requestedFiscalYear: number, analysisMode: 'historical' | 'current-year', asOf: string) {
  const event = parseEvent(rawEvent(0, 'investigation-started', { requestedFiscalYear, analysisMode, asOf }))
  const entries: TranscriptEntry[] = [{ key: 'e0', kind: 'event', event }]
  render(<Transcript entries={entries} />)
  return screen.getByRole('log').textContent ?? ''
}

const day = (iso: string): CalendarDay => {
  const [year, month, d] = iso.split('-').map(Number)
  return { year, month, day: d }
}

/** Any written date ("February 2, 2026") or ISO date. */
const ANY_DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\b|\b\d{4}-\d{2}-\d{2}\b/

/*
 * Literal dates from docs/AGENT_HANDOFF.md, not from the helper: if the
 * deadline function ever drifts, these break loudly.
 * February 1, 2026 is a Sunday, so the FY2026 deadline rolls to the Monday.
 */
const FY2026_DEADLINE = { year: 2026, month: 2, day: 2 }
const FY2027_DEADLINE = { year: 2027, month: 2, day: 1 }

describe('filingDeadlineForFiscalYear, fixed dates', () => {
  it('gives the literal presumed deadline for each fiscal year', () => {
    const fy2026 = filingDeadlineForFiscalYear(2026)
    const fy2027 = filingDeadlineForFiscalYear(2027)
    expect(fy2026.status).toBe('determined')
    expect(fy2027.status).toBe('determined')
    if (fy2026.status !== 'determined' || fy2027.status !== 'determined') return
    expect(toISO(fy2026.date)).toBe('2026-02-02')
    expect(fy2026.fiscalYear).toBe(2026)
    expect(fy2026.basis).toBe('presumed-february-1')
    expect(toISO(fy2027.date)).toBe('2027-02-01')
    expect(fy2027.fiscalYear).toBe(2027)
    expect(fy2027.basis).toBe('presumed-february-1')
  })
})

describe('investigation-started, historical (presumed deadline passed)', () => {
  it('names the fiscal year and the mode', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toContain('FY2026')
    expect(text).toMatch(/historical review/i)
  })

  it('says the presumed deadline passed, on the literal date, and why it is only presumed', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toContain(`The presumed deadline to file an abatement for FY2026, ${longDate(FY2026_DEADLINE)}, has passed.`)
    expect(text).toContain(PASSED_PRESUMED_NOTE)
    expect(text).toMatch(/confirm the due date printed on your actual tax bill/i)
  })

  it('never offers the next deadline as the date to appeal the requested year', () => {
    show(2026, 'historical', '2026-12-02')
    const next = longDate(FY2027_DEADLINE)
    const closing = screen.getByText(/The presumed deadline to file an abatement for FY2026/)
    expect(closing.textContent).not.toContain(next)

    // Where the later date appears, it is tied to FY2027 and to the bill.
    const mention = screen.getByText((_, el) => el?.tagName === 'P' && (el.textContent ?? '').includes(next))
    expect(mention.textContent).toContain('FY2027')
    expect(mention.textContent).toMatch(/different fiscal year/i)
    expect(mention.textContent).toMatch(/presumed/i)
    expect(mention.textContent).toMatch(/confirm the due date printed on your actual tax bill/i)
    expect(mention.textContent).not.toMatch(/FY2026/)
  })

  it('treats the review as legitimate and offers the current-year path', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toMatch(/nothing here can start an appeal for FY2026/i)
    expect(text).toMatch(/start a new check.*FY2027/i)
    expect(text).not.toMatch(/error|stopped/i)
  })
})

describe('investigation-started, current year', () => {
  it('names the fiscal year and the mode, and says no window has closed', () => {
    const text = show(2027, 'current-year', '2026-12-02')
    expect(text).toContain('FY2027')
    expect(text).toMatch(/current-year check/i)
    expect(text).toContain(`The presumed filing deadline for FY2027 is ${longDate(FY2027_DEADLINE)}.`)
    expect(text).not.toMatch(/closed/i)
    expect(text).not.toMatch(/can no longer/i)
  })

  it('on the deadline day itself, says it is today', () => {
    const [, line] = startedWords(2027, '2027-02-01')
    expect(line).toContain(`The presumed filing deadline for FY2027 is today, ${longDate(FY2027_DEADLINE)}.`)
  })
})

describe('investigation-started, either mode', () => {
  it.each([
    [2026, 'historical'],
    [2027, 'current-year'],
  ] as const)('FY%i in %s mode never says "can still file"', (fy, mode) => {
    const text = show(fy, mode, '2026-12-02')
    expect(text).not.toMatch(/can still file/i)
  })
})

/* One case per DeadlineBasis: the date shown is the function's, and its basis is named. */
describe('each deadline basis', () => {
  it('presumed-february-1: says it is presumed and sends the reader to the bill', () => {
    const lines = startedWords(2027, '2026-12-02')
    expect(lines[1]).toContain(`The presumed filing deadline for FY2027 is ${longDate(FY2027_DEADLINE)}.`)
    expect(lines[1]).toContain(PRESUMED_DEADLINE_NOTE)
    expect(lines[1]).toMatch(/confirm the due date printed on your actual tax bill/i)
  })

  it('bill-mailing-date: a late-mailed bill gives the later date, credited to the mailing date', () => {
    const bill: ActualBillFacts = { mailedOn: day('2027-01-10') }
    const d = filingDeadlineForFiscalYear(2027, bill)
    expect(d.status === 'determined' && d.basis).toBe('bill-mailing-date')
    if (d.status !== 'determined') return
    const [, line] = startedWords(2027, '2026-12-02', bill)
    expect(line).toBe(`The filing deadline for FY2027 is ${longDate(d.date)}. ${BASIS_WORDS['bill-mailing-date']}`)
    expect(line).not.toMatch(/presumed/i)
  })

  it('bill-due-date: the printed due date governs, and a passed one is closed', () => {
    const bill: ActualBillFacts = { dueOn: day('2026-02-02') }
    const d = filingDeadlineForFiscalYear(2026, bill)
    expect(d.status === 'determined' && d.basis).toBe('bill-due-date')
    const lines = startedWords(2026, '2026-12-02', bill)
    expect(lines[1]).toContain(`The window to file an abatement for FY2026 closed on ${longDate(FY2026_DEADLINE)}.`)
    expect(lines[1]).toContain(BASIS_WORDS['bill-due-date'])
    expect(lines[1]).toMatch(/can no longer be appealed/i)
    expect(lines[1]).not.toMatch(/presumed/i)
  })
})

/* One case per DeadlineAbstention: the reason is stated and NO date is printed as the deadline. */
describe('each deadline abstention', () => {
  it.each([
    ['bill-mailed-outside-fiscal-year', { mailedOn: day('2026-05-15') }],
    ['bill-due-date-inconsistent', { dueOn: day('2027-03-15') }],
    ['bill-facts-disagree', { mailedOn: day('2026-12-20'), dueOn: day('2027-05-03') }],
  ] as const)('%s: says why, and prints no date', (reason, bill) => {
    const d = filingDeadlineForFiscalYear(2027, bill)
    expect(d).toEqual({ status: 'undetermined', fiscalYear: 2027, reason })

    const [first, ...rest] = startedWords(2027, '2026-12-02', bill)
    expect(first).toMatch(/^Started checking FY2027/)
    const after = rest.join(' ')
    expect(after).toContain(ABSTENTION_WORDS[reason])
    expect(after).toContain('Donna is not stating a filing deadline for FY2027.')
    expect(after).not.toMatch(ANY_DATE)
    expect(after).not.toMatch(/presumed|closed|passed/i)
  })
})
