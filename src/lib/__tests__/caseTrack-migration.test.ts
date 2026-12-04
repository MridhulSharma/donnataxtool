/**
 * @vitest-environment happy-dom
 *
 * A-03 round 2: the saved case.
 *
 *   - version 1 stored the day a decision ARRIVED as `decidedOn`; it is never
 *     read as a decision date (Correction 1);
 *   - Track, the Deadline console, its copied details and both calendar
 *     exports use one decision context (Correction 3);
 *   - before filing, a case names its own fiscal year's deadline (Correction 4).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Deadline } from '../../consoles/Deadline'
import { FileAppeal } from '../../consoles/File'
import { buildDeadlineDetails } from '../caseSummary'
import {
  appealCalendarEvents,
  atbWithheldReason,
  caseStatus,
  caseTimeline,
  clearCase,
  LEGACY_KEY_V1,
  migrateV1Record,
  readCase,
  readCases,
  STORAGE_KEY,
  writeCase,
  type CaseRecord,
} from '../caseTrack'
import { parseISO, toISO, type CalendarDay } from '../deadline'
import type { Property } from '../types'

const d = (iso: string): CalendarDay => parseISO(iso)!
const iso = (x: CalendarDay | null | undefined) => (x ? toISO(x) : null)

function fakeStorage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed))
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => void map.set(k, v)),
    removeItem: (k: string) => void map.delete(k),
  }
}

/** A version 1 record exactly as the pre-A-03 app wrote it. */
const v1 = (over: Record<string, unknown> = {}) => ({
  pid: '0101010101',
  address: '1 EXAMPLE ST',
  fiscalYear: 2026,
  filedOn: '2026-01-20',
  decidedOn: '2026-03-10', // the day the notice ARRIVED
  decision: 'denied',
  noticeReceived: true,
  note: 'Keep the envelope',
  updated: '2026-03-10',
  ...over,
})

let storage: ReturnType<typeof fakeStorage>
beforeEach(() => {
  storage = fakeStorage()
  vi.stubGlobal('localStorage', storage)
})

describe('Correction 1: version 1 arrival dates are migrated, never reinterpreted', () => {
  it('moves the arrival date to decisionReceivedOn, keeps everything else, and withholds the appeal date', () => {
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
    const saved = readCase('0101010101')!
    expect(saved).toEqual({
      pid: '0101010101',
      address: '1 EXAMPLE ST',
      fiscalYear: 2026,
      filedOn: '2026-01-20',
      decidedOn: null,
      decisionReceivedOn: '2026-03-10',
      decision: 'denied',
      noticeReceived: true,
      note: 'Keep the envelope',
      updated: '2026-03-10',
    })
    const status = caseStatus(saved, d('2026-06-05'), d('2026-02-02'))
    // Counting from the arrival date would give 2026-06-10; the decision dated 2026-03-01
    // would give 2026-06-01. Neither is assumed.
    expect(status.stage).toBe('decision-details-needed')
    expect(status.decision).toBe('decision-date-needed')
    expect(status.timeline.atbPetitionBy).toBeNull()
    expect(status.nextDate).toBeNull()
    expect(status.urgent).toBe(true)
    expect(status.nextStep).toContain('Enter the decision date printed on the assessors’ notice')
    expect(status.nextStep).toContain('Tuesday, March 10, 2026')
  })

  // Round 3 (docs section 6): the superseded version 1 copy is emptied once version 2 is
  // written, so no unused copy of the owner's note lingers. Round 2 left it untouched.
  it('writes a versioned store first, then empties the superseded version 1 key', () => {
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
    readCases()
    expect(JSON.parse(storage.map.get(STORAGE_KEY)!)).toMatchObject({ version: 2, cases: [{ pid: '0101010101', decidedOn: null, decisionReceivedOn: '2026-03-10', note: 'Keep the envelope' }] })
    expect(storage.map.get(LEGACY_KEY_V1)).toBe('[]')
    expect(storage.setItem.mock.calls.map(([k]) => k)).toEqual([STORAGE_KEY, LEGACY_KEY_V1])
  })

  it('is idempotent: reading again, or migrating a migrated record, changes nothing', () => {
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
    const first = readCases()
    const stored = storage.map.get(STORAGE_KEY)
    const writes = storage.setItem.mock.calls.length
    expect(readCases()).toEqual(first)
    expect(storage.map.get(STORAGE_KEY)).toBe(stored)
    expect(storage.setItem.mock.calls.length).toBe(writes) // nothing left to migrate, nothing written
    expect(migrateV1Record(migrateV1Record(v1()))).toEqual(migrateV1Record(v1()))
  })

  it('once the owner confirms the decision date, the appeal runs from it', () => {
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
    const saved = readCase('0101010101')!
    expect(writeCase({ ...saved, decidedOn: '2026-03-01' })).toBe(true)
    const confirmed = readCase('0101010101')!
    expect([confirmed.decidedOn, confirmed.decisionReceivedOn]).toEqual(['2026-03-01', '2026-03-10'])
    const status = caseStatus(confirmed, d('2026-03-15'), d('2026-02-02'))
    expect([status.stage, iso(status.nextDate)]).toEqual(['denied', '2026-06-01'])
    // The version 1 copy cannot bring the old meaning back.
    expect(readCase('0101010101')!.decidedOn).toBe('2026-03-01')
  })

  it('a decision dated after it arrived is inconsistent, and no appeal date is shown', () => {
    const record = { ...migrateV1Record(v1())!, decidedOn: '2026-03-12' }
    const status = caseStatus(record, d('2026-03-15'), d('2026-02-02'))
    expect([status.decision, status.timeline.atbPetitionBy]).toEqual(['inconsistent', null])
  })

  // Round 3 (docs section 6): every build that wrote version 2 merged version 1 into it
  // first, so a version 1 entry that version 2 lacks was deleted, not missed.
  // Round 2 migrated it, which is how a forgotten case came back.
  it('once version 2 exists it is the only authority: an entry it lacks is never restored from version 1', () => {
    storage.map.set(STORAGE_KEY, JSON.stringify({ version: 2, cases: [{ ...v1(), decidedOn: '2026-03-01', decisionReceivedOn: '2026-03-10' }] }))
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1(), v1({ pid: '0202020202', decidedOn: null, decision: null, filedOn: null })]))
    const all = readCases()
    expect(all.map((c) => [c.pid, c.decidedOn])).toEqual([['0101010101', '2026-03-01']])
    expect(storage.map.get(LEGACY_KEY_V1)).toBe('[]')
  })

  it('migrates in memory when storage refuses the write', () => {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (k === LEGACY_KEY_V1 ? JSON.stringify([v1()]) : null),
      setItem: () => {
        throw new Error('blocked')
      },
    })
    expect(readCase('0101010101')).toMatchObject({ decidedOn: null, decisionReceivedOn: '2026-03-10' })
  })

  it('reads only getItem, as the independent control does', () => {
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === LEGACY_KEY_V1 ? JSON.stringify([v1()]) : null) })
    const status = caseStatus(readCase('0101010101'), d('2026-06-05'), d('2026-02-02'))
    expect(iso(status.timeline.atbPetitionBy)).toBeNull()
  })

  it('survives malformed storage, field by field', () => {
    storage.map.set(
      LEGACY_KEY_V1,
      JSON.stringify([
        null,
        7,
        { address: 'no pid' },
        v1({ pid: '0303030303', filedOn: '2026-02-30', decidedOn: 'yesterday', fiscalYear: 'FY26', decision: 'maybe', note: 5 }),
      ]),
    )
    const [only, ...rest] = readCases()
    expect(rest).toEqual([])
    expect(only).toMatchObject({ pid: '0303030303', filedOn: null, decidedOn: null, decisionReceivedOn: null, fiscalYear: null, decision: null, note: null })
    expect(caseStatus(only, d('2026-12-04'), d('2027-02-01')).stage).toBe('filing-year-unknown')
    // A version 2 store that is unusable holds no case, and is not trusted. Its
    // existence still means the migration happened, so version 1 is not read.
    for (const bad of ['not json', JSON.stringify({ version: 3, cases: [v1({ pid: '0404040404' })] })]) {
      storage.map.set(STORAGE_KEY, bad)
      storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
      expect(readCases()).toEqual([])
    }
  })

  it('missing dates: a denial with no dates asks for the decision date; no decision means the deemed denial', () => {
    const noDate = { ...migrateV1Record(v1({ decidedOn: null }))! }
    expect(caseTimeline(noDate).decision).toBe('decision-date-needed')
    const none = { ...migrateV1Record(v1({ decidedOn: null, decision: null }))! }
    const t = caseTimeline(none)
    expect([t.decision, iso(t.timeline.atbPetitionBy)]).toEqual(['none', '2026-07-20'])
  })

  it('forgetting a case removes it from both versions', () => {
    storage.map.set(LEGACY_KEY_V1, JSON.stringify([v1()]))
    readCases()
    clearCase('0101010101')
    expect(readCases()).toEqual([])
    expect(JSON.parse(storage.map.get(LEGACY_KEY_V1)!)).toEqual([])
  })
})

/* ------------------------------------------------------------------ */

const subject: Property = {
  pid: '0101010101',
  addr: '1 EXAMPLE ST',
  zip: '02134',
  la: 1400,
  areaSrc: 'living',
  yr: 1910,
  lv: 300_000,
  bv: 600_000,
  tv: 900_000,
  gt: 11_000,
  ex: 1,
  lu: 'R1',
  luDesc: 'SINGLE FAM DWELLING',
  fy: 2026,
  src: 'local',
  lot: 3800,
  cond: 'A',
  remodel: null,
  beds: 3,
  baths: 2,
  units: null,
  lat: 42.36,
  lon: -71.13,
  ownerOcc: 1,
} as Property

const record = (over: Partial<CaseRecord> = {}): CaseRecord => ({
  pid: subject.pid,
  address: subject.addr,
  fiscalYear: 2026,
  filedOn: '2026-01-20',
  decidedOn: null,
  decisionReceivedOn: null,
  decision: null,
  noticeReceived: null,
  note: null,
  updated: '2026-01-20',
  ...over,
})

/** Every surface's appeal date for one saved case. */
function surfaces(saved: CaseRecord, today: string) {
  const ctx = caseTimeline(saved)
  const track = caseStatus(saved, d(today), d('2027-02-01'))
  const html = renderToStaticMarkup(createElement(Deadline, { subject, caseRecord: saved }))
  const details = buildDeadlineDetails({
    subject,
    filingDeadline: d('2027-02-01'),
    filedOn: ctx.timeline.filedOn,
    assessorsDecideBy: ctx.timeline.assessorsDecideBy,
    atbPetitionBy: ctx.timeline.atbPetitionBy,
    atbWithheldBecause: atbWithheldReason(ctx),
    atbFee: '$100',
  })
  const calendar = appealCalendarEvents(ctx, '$100').find((e) => e.title.startsWith('Last day to petition'))
  return { ctx, track, html, details, calendar }
}

describe('Correction 3: one decision context across Track, Deadline, copied details and calendars', () => {
  it('a known decision date (filed 2026-01-20, decided 2026-03-01): June 1 everywhere, never July 20', () => {
    const s = surfaces(record({ decidedOn: '2026-03-01', decision: 'denied' }), '2026-05-01')
    expect(iso(s.track.timeline.atbPetitionBy)).toBe('2026-06-01')
    expect(s.html).toMatch(/by [^<]*June 1, 2026/)
    expect(s.html).not.toMatch(/by [^<]*July 20, 2026/)
    expect(s.details).toContain('4. BY Monday, June 1, 2026 — Appellate Tax Board')
    expect(iso(s.calendar?.date)).toBe('2026-06-01')
    expect(appealCalendarEvents(s.ctx, '$100').some((e) => e.title.includes('deemed denied'))).toBe(false)
  })

  it('a migrated arrival date: no surface shows a petition date', () => {
    const s = surfaces(migrateV1Record(v1())!, '2026-05-01')
    expect(s.track.timeline.atbPetitionBy).toBeNull()
    expect(s.html).toContain('date not shown yet')
    expect(s.html).not.toMatch(/June 10, 2026|July 20, 2026/)
    expect(s.details).toContain('4. APPELLATE TAX BOARD — no date given yet')
    expect(s.details).not.toMatch(/June 10, 2026|July 20, 2026/)
    expect(s.calendar).toBeUndefined()
  })

  it('no decision recorded: the deemed denial governs everywhere', () => {
    const s = surfaces(record(), '2026-05-01')
    expect(iso(s.track.timeline.atbPetitionBy)).toBe('2026-07-20')
    expect(s.html).toMatch(/by [^<]*July 20, 2026/)
    expect(s.details).toContain('4. BY Monday, July 20, 2026 — Appellate Tax Board')
    expect(iso(s.calendar?.date)).toBe('2026-07-20')
  })
})

describe('Correction 4: before filing, a case names its own fiscal year', () => {
  const unfiled = (fiscalYear: number) => record({ fiscalYear, filedOn: null })

  it('expired (FY2026 on 2026-12-04): its own passed ordinary deadline, conditionally, never FY2027’s', () => {
    const s = caseStatus(unfiled(2026), d('2026-12-04'), d('2027-02-01'))
    expect([s.stage, iso(s.nextDate), s.daysUntil, s.urgent]).toEqual(['filing-window-passed', '2026-02-02', -305, false])
    expect(s.nextStep).toContain('The ordinary fiscal year 2026 deadline, Monday, February 2, 2026, has passed')
    expect(s.nextStep).toContain('presumes your actual (third-quarter) tax bill was mailed by December 31')
    expect(s.nextStep).toContain('fiscal year 2027 assessment')
  })

  it('historical (FY2024 on 2026-12-04): the same, for its own year', () => {
    const s = caseStatus(unfiled(2024), d('2026-12-04'), d('2027-02-01'))
    expect([s.stage, iso(s.nextDate)]).toEqual(['filing-window-passed', '2024-02-01'])
  })

  it('current (FY2027 on 2026-12-04, and on its due date): its own date, with the presumption', () => {
    const s = caseStatus(unfiled(2027), d('2026-12-04'), d('2027-02-01'))
    expect([s.stage, iso(s.nextDate), s.daysUntil, s.urgent]).toEqual(['not-filed', '2027-02-01', 59, false])
    expect(s.nextStep).toContain('presumes your actual (third-quarter) tax bill was mailed by December 31')
    expect(s.nextStep).toContain('US Postal Service postmark')
    const today = caseStatus(unfiled(2027), d('2027-02-01'), d('2027-02-01'))
    expect([today.stage, today.daysUntil, today.urgent]).toEqual(['not-filed', 0, true])
  })

  it('upcoming (FY2028 on 2026-12-04): its own later date, not the nearer FY2027 one', () => {
    const s = caseStatus(unfiled(2028), d('2026-12-04'), d('2027-02-01'))
    expect([s.stage, iso(s.nextDate), s.urgent]).toEqual(['not-filed', '2028-02-01', false])
  })

  it('no case yet: the subject’s fiscal year decides, and the next deadline is only the last resort', () => {
    expect(iso(caseStatus(null, d('2026-12-04'), d('2027-02-01'), 2026).nextDate)).toBe('2026-02-02')
    expect(iso(caseStatus(null, d('2026-12-04'), d('2027-02-01')).nextDate)).toBe('2027-02-01')
  })
})

describe('Correction 5: the File warning distinguishes a passed ordinary window from a final ruling', () => {
  const render = (fy: number) =>
    renderToStaticMarkup(createElement(FileAppeal, { subject: { ...subject, fy }, valuation: null, equity: null, checks: [], answers: {} as never, deadline: d('2027-02-01') }))

  it('an expired year: ordinary deadline passed, under the stated presumption, with no unconditional bar', () => {
    const html = render(2026)
    expect(html).toContain('The ordinary fiscal year 2026 filing deadline has passed')
    expect(html).toContain('presumes the actual tax bill was mailed by December 31')
    expect(html).toContain('a navigator can check whether that year is open')
    expect(html).not.toMatch(/can no longer be accepted|cannot be reopened/)
  })

  it('the current year: no warning', () => {
    expect(render(2027)).not.toContain('filing deadline has passed')
  })
})
