/**
 * @vitest-environment happy-dom
 *
 * A-03 round 3, blocker 2: a provisional ATB petition date is never presented
 * as a definitive expiry.
 *
 * When the computed last day is a plain Saturday or a Suffolk-only legal
 * holiday, an unresolved reading could make the true last day later. The
 * earlier date is kept (it is the safe one to act by), every surface says it
 * is provisional, and once it passes nothing says the period has ended. No
 * later date is ever stated.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from '../clipboard'
import { Deadline } from '../../consoles/Deadline'
import { Track } from '../../consoles/Track'
import { buildDeadlineDetails } from '../caseSummary'
import { appealCalendarEvents, atbProvisionalReason, caseStatus, caseTimeline, newCase, type CaseRecord } from '../caseTrack'
import { appealTimeline, parseISO, toISO, type CalendarDay } from '../deadline'
import { atbUnresolvedReadings } from '../holidays'
import type { Property } from '../types'

vi.mock('../clipboard', () => ({ copyText: vi.fn(async () => true) }))
afterEach(cleanup)

const d = (iso: string): CalendarDay => parseISO(iso)!
const iso = (x: CalendarDay | null | undefined) => (x ? toISO(x) : null)
const denied = (filedOn: string, decidedOn: string): CaseRecord => ({ ...newCase('9900010101', 'FICTIONAL (DEMO)', 2027), filedOn, decidedOn, decision: 'denied' })
const deemed = (filedOn: string): CaseRecord => ({ ...newCase('9900010101', 'FICTIONAL (DEMO)', 2027), filedOn })
const FILING = d('2028-02-01')

describe('which computed days are provisional', () => {
  it.each([
    ['2027-06-05', ['plain-saturday']], // a plain Saturday
    ['2027-06-17', ['suffolk-holiday']], // Bunker Hill Day, Thursday
    ['2027-03-17', ['suffolk-holiday']], // Evacuation Day, Wednesday
    ['2028-06-17', ['plain-saturday', 'suffolk-holiday']], // Bunker Hill Day on a Saturday
    ['2027-06-10', []], // an ordinary Thursday
    ['2026-07-04', []], // statewide holiday on a Saturday: it rolls, by established rule
  ])('%s → %j', (day, expected) => {
    expect(atbUnresolvedReadings(d(day))).toEqual(expected)
  })

  it('carries through the timeline: the conservative date is kept, flagged, and nothing later is computed', () => {
    const sat = appealTimeline({ filedOn: d('2027-01-20'), deniedOn: d('2027-03-05') })
    expect([iso(sat.atbPetitionBy), sat.atbPetitionUnresolved]).toEqual(['2027-06-05', ['plain-saturday']])
    // A date rolled forward by established rule can land on a Suffolk-only holiday too:
    // 2030-06-16 is a Sunday, so the period ends Monday 2030-06-17, Bunker Hill Day.
    const rolled = appealTimeline({ filedOn: d('2030-01-20'), deniedOn: d('2030-03-16') })
    expect([iso(rolled.atbPetitionNominal), iso(rolled.atbPetitionBy), rolled.atbPetitionUnresolved]).toEqual(['2030-06-16', '2030-06-17', ['suffolk-holiday']])
    // Established adjustments are unchanged and not provisional.
    const july = appealTimeline({ filedOn: d('2026-01-20'), deniedOn: d('2026-04-04') })
    expect([iso(july.atbPetitionBy), july.atbPetitionUnresolved]).toEqual(['2026-07-06', []])
    expect(appealTimeline({ filedOn: d('2027-01-20') }).atbPetitionUnresolved).toEqual([])
  })
})

describe('case status: provisional before, qualified after, never definitive', () => {
  it.each([
    ['plain Saturday', '2027-03-05', 'Saturday, June 5, 2027', /it fell on a Saturday/, ['June 6', 'June 7', 'June 8']],
    ['Suffolk-only holiday', '2027-03-17', 'Thursday, June 17, 2027', /it fell on Bunker Hill Day, a legal holiday in Suffolk County only/, ['June 18', 'June 19', 'June 21']],
  ])('%s, decided %s', (_label, decision, shown, why, laterDays) => {
    const record = denied('2027-01-20', decision)
    const before = caseStatus(record, d('2027-06-01'), FILING)
    expect([before.stage, before.urgent]).toEqual(['denied', true])
    expect(before.nextStep).toContain(`This is a provisional, conservative date. ${shown}`)
    expect(before.nextStep).toContain(`Treat ${shown} as your last day; do not count on any later one.`)

    const on = caseStatus(record, parseISO(toISO(before.nextDate!))!, FILING)
    expect([on.stage, on.daysUntil]).toEqual(['denied', 0])

    const after = caseStatus(record, d(toISO(before.nextDate!).replace(/-\d\d$/, (x) => `-${String(Number(x.slice(1)) + 1).padStart(2, '0')}`)), FILING)
    expect(after.stage).toBe('atb-provisional-date-passed')
    expect(after.urgent).toBe(true)
    expect(after.nextStep).toContain(`The conservative last day to petition the Appellate Tax Board, ${shown}, has passed.`)
    expect(after.nextStep).toMatch(why)
    expect(after.nextStep).toContain('This page cannot tell you whether your appeal period has ended.')
    // The definitive statements used for an established date, and any unqualified one, are absent.
    expect(after.nextStep).not.toContain('The three months to petition the Appellate Tax Board have passed')
    expect(after.nextStep.replace('whether your appeal period has ended', '')).not.toMatch(/period has ended|is closed|window closed|too late/i)
    for (const later of laterDays) expect(after.nextStep).not.toContain(later)
    // Months later the statement is still qualified, never upgraded to a definitive expiry.
    expect(caseStatus(record, d('2028-01-01'), FILING).stage).toBe('atb-provisional-date-passed')
  })

  it('the deemed-denial path is qualified the same way, and keeps the late-notice extension', () => {
    // Filed 2026-12-05: deemed denied 2027-03-05; three months end Saturday 2027-06-05.
    const record = deemed('2026-12-05')
    const before = caseStatus(record, d('2027-05-20'), FILING)
    expect(before.stage).toBe('deemed-denied')
    expect(before.nextStep).toContain('This is a provisional, conservative date.')
    const after = caseStatus(record, d('2027-06-06'), FILING)
    expect(after.stage).toBe('atb-provisional-date-passed')
    expect(after.nextStep).toContain('ask too about the extension that can apply when the assessors never sent written notice')
    expect(after.nextStep).toContain('This page cannot tell you whether your appeal period has ended.')
  })

  it('an established date keeps its established wording, before and after (regression)', () => {
    const record = denied('2027-01-20', '2027-03-10') // 2027-06-10, a Thursday
    expect(caseStatus(record, d('2027-06-01'), FILING).nextStep).not.toMatch(/provisional/i)
    const after = caseStatus(record, d('2027-06-11'), FILING)
    expect(after.stage).toBe('denied')
    expect(after.nextStep).toBe('The three months to petition the Appellate Tax Board have passed. A navigator can tell you whether anything remains open.')
    const closed = caseStatus(deemed('2027-01-20'), d('2027-07-21'), FILING)
    expect(closed.stage).toBe('atb-window-closed')
  })
})

describe('every surface that shows the date says it is provisional', () => {
  const record = denied('2027-01-20', '2027-03-17')
  const { timeline, decision } = caseTimeline(record)
  const reason = atbProvisionalReason(timeline)!

  it('reason text names the reading and the date, and no later date', () => {
    expect(reason).toBe(
      'This is a provisional, conservative date. Thursday, June 17, 2027 is Bunker Hill Day, a legal holiday in Suffolk County only, and whether it extends a petition to the statewide Appellate Tax Board is not settled. Treat Thursday, June 17, 2027 as your last day; do not count on any later one.',
    )
    expect(atbProvisionalReason(caseTimeline(denied('2027-01-20', '2027-03-10')).timeline)).toBeNull()
  })

  it('calendar export', () => {
    const [atb] = appealCalendarEvents({ timeline, decision }, '$100')
    expect(atb.title).toBe('Last day to petition the Appellate Tax Board (provisional date)')
    expect(atb.description).toContain(reason)
    const [plain] = appealCalendarEvents(caseTimeline(denied('2027-01-20', '2027-03-10')), '$100')
    expect(plain.title).toBe('Last day to petition the Appellate Tax Board')
  })

  it('copied details', () => {
    const text = buildDeadlineDetails({
      subject: null, filingDeadline: d('2027-02-01'), filedOn: timeline.filedOn, assessorsDecideBy: timeline.assessorsDecideBy,
      atbPetitionBy: timeline.atbPetitionBy, atbProvisional: reason, atbFee: '$100',
    })
    expect(text).toContain('4. BY Thursday, June 17, 2027 — Appellate Tax Board (PROVISIONAL DATE)')
    expect(text).toContain(reason)
  })

  const subject: Property = {
    pid: '9900010101', addr: '1 EXAMPLE ST', zip: '02134', la: 1400, areaSrc: 'living', yr: 1910, lv: 300_000, bv: 600_000,
    tv: 900_000, gt: 11_000, ex: 1, lu: 'R1', luDesc: 'SINGLE FAM DWELLING', fy: 2027, src: 'local', lot: 3800,
    cond: 'A', remodel: null, beds: 3, baths: 2, units: null, lat: null, lon: null, ownerOcc: null,
  }

  it('Deadline console', () => {
    const html = renderToStaticMarkup(createElement(Deadline, { subject, caseRecord: record }))
    expect(html).toContain('by Thursday, June 17, 2027 (provisional)')
    expect(html).toContain('whether it extends a petition to the statewide Appellate Tax Board is not settled')
  })

  it('Deadline console: the text its "Copy your dates" button actually copies', async () => {
    render(createElement(Deadline, { subject, caseRecord: record }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy your dates' }))
    await waitFor(() => expect(copyText).toHaveBeenCalled())
    const copied = vi.mocked(copyText).mock.calls.at(-1)![0]
    expect(copied).toContain('4. BY Thursday, June 17, 2027 — Appellate Tax Board (PROVISIONAL DATE)')
    expect(copied).toContain(reason)
  })

  it('Track console', () => {
    const html = renderToStaticMarkup(createElement(Track, { subject, deadline: FILING, caseRecord: record, onChange: () => undefined }))
    expect(html).toContain('This appeal date is provisional')
    expect(html).toContain('Provisional date — see below')
  })
})
