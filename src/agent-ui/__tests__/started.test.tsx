/**
 * @vitest-environment happy-dom
 *
 * How investigation-started is shown: always the fiscal year and the analysis
 * mode, and in historical mode that the window for that year has closed, with
 * the date taken from the deadline helper rather than written here.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { longDate } from '../../lib/format'
import { toISO } from '../../lib/deadline'
import { Transcript } from '../components/Transcript'
import type { TranscriptEntry } from '../useInvestigation'
import { filingDeadlineFor } from '../words'
import { parseEvent, rawEvent } from './support/events'

afterEach(cleanup)

function show(requestedFiscalYear: number, analysisMode: 'historical' | 'current-year', asOf: string) {
  const event = parseEvent(rawEvent(0, 'investigation-started', { requestedFiscalYear, analysisMode, asOf }))
  const entries: TranscriptEntry[] = [{ key: 'e0', kind: 'event', event }]
  render(<Transcript entries={entries} />)
  return screen.getByRole('log').textContent ?? ''
}

/*
 * Literal dates from docs/AGENT_HANDOFF.md, not from the helper: if the
 * derivation in filingDeadlineFor ever drifts, these break loudly.
 * February 1, 2026 is a Sunday, so the FY2026 deadline rolls to the Monday.
 */
const FY2026_DEADLINE = { year: 2026, month: 2, day: 2 }
const FY2027_DEADLINE = { year: 2027, month: 2, day: 1 }

describe('filingDeadlineFor', () => {
  it('gives the literal deadline for each fiscal year', () => {
    expect(toISO(filingDeadlineFor(2026).date)).toBe('2026-02-02')
    expect(filingDeadlineFor(2026).fiscalYear).toBe(2026)
    expect(toISO(filingDeadlineFor(2027).date)).toBe('2027-02-01')
    expect(filingDeadlineFor(2027).fiscalYear).toBe(2027)
  })
})

describe('investigation-started, historical', () => {
  it('names the fiscal year and the mode', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toContain('FY2026')
    expect(text).toMatch(/historical review/i)
  })

  it('says the window for that year has closed, on the date the deadline helper gives', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toContain(`The window to file an abatement for FY2026 closed on ${longDate(FY2026_DEADLINE)}`)
  })

  it('never offers the next deadline as the date to appeal the requested year', () => {
    show(2026, 'historical', '2026-12-02')
    const next = longDate(FY2027_DEADLINE)
    const closing = screen.getByText(/The window to file an abatement for FY2026/)
    expect(closing.textContent).not.toContain(next)

    // Where the later date appears, it is tied to FY2027 and to the bill.
    const mention = screen.getByText((_, el) => el?.tagName === 'P' && (el.textContent ?? '').includes(next))
    expect(mention.textContent).toContain('FY2027')
    expect(mention.textContent).toMatch(/different fiscal year/i)
    expect(mention.textContent).toMatch(/confirm the date on your bill/i)
    expect(mention.textContent).not.toMatch(/FY2026/)
  })

  it('treats the review as legitimate and offers the current-year path', () => {
    const text = show(2026, 'historical', '2026-12-02')
    expect(text).toMatch(/can no longer be appealed/i)
    expect(text).toMatch(/start a new check.*FY2027/i)
    expect(text).not.toMatch(/error|stopped/i)
  })
})

describe('investigation-started, current year', () => {
  it('names the fiscal year and the mode, and says no window has closed', () => {
    const text = show(2027, 'current-year', '2026-12-02')
    expect(text).toContain('FY2027')
    expect(text).toMatch(/current-year check/i)
    expect(text).not.toMatch(/closed/i)
    expect(text).not.toMatch(/can no longer/i)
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
