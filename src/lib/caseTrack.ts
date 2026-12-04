/**
 * Tracking a case after it is filed.
 *
 * The dates that follow a filing run from the day the application went in,
 * and both are jurisdictional: three months for the assessors to act, then
 * three months to petition the Appellate Tax Board. A homeowner who files in
 * early January and is told to watch February 1 of the following year will
 * lose the appeal without ever being told why.
 *
 * What the owner enters is kept in their own browser and nowhere else. There
 * is no account, no server and nothing to sign in to, so a cleared browser
 * clears the case with it, and the page says so.
 */
import {
  appealTimeline,
  filingWindow,
  isFiscalYear,
  parseISO,
  toISO,
  type AppealTimeline,
  type CalendarDay,
} from './deadline'
import { longDate } from './format'
import { suffolkOnlyHolidayOn } from './holidays'
import type { IcsEvent } from './ics'

/**
 * Storage keys. Version 1 (`donna.case.v1`, before A-03) stored, under
 * `decidedOn`, the day a decision ARRIVED. Version 2 stores the DATE OF THE
 * DECISION printed on the notice under `decidedOn`, and any arrival date under
 * `decisionReceivedOn`. A version 1 date is never read as a decision date: it
 * is migrated to `decisionReceivedOn`, and the owner is asked for the date on
 * the notice (see `migrateV1Record`).
 *
 * AUTHORITY. Once a version 2 store exists it is the only record, and version
 * 1 is never read again. Every build that has ever written version 2 merged
 * every version 1 case into it first, so its existence proves the migration
 * completed: a case absent from it was deleted, never "not yet migrated".
 * That is what stops a forgotten case coming back from a legacy copy whose
 * cleanup failed. After a completed migration the legacy key is emptied
 * (`[]`, not removed, so an older build open in another tab reads no cases
 * rather than an error); if emptying fails, the stale copy is inert and the
 * next read retries. No per-case deletion markers are kept: nothing about a
 * forgotten case is written anywhere. (docs/A03_DEADLINES.md, section 6.)
 */
export const LEGACY_KEY_V1 = 'donna.case.v1'
export const STORAGE_KEY = 'donna.case.v2'
export const STORAGE_VERSION = 2

export interface CaseRecord {
  /** The parcel the case is about. */
  pid: string
  address: string
  /** The fiscal year of the assessment the case is about. Null if a stored value was unusable. */
  fiscalYear: number | null
  /** ISO date the application was filed. */
  filedOn: string | null
  /**
   * ISO DATE OF THE ASSESSORS' DECISION, as the notice states it (G.L. c. 59,
   * s. 63). The appeal runs from this date (s. 65). Only ever entered by the
   * owner as the decision date; never filled from an arrival date.
   */
  decidedOn: string | null
  /**
   * ISO date the decision notice ARRIVED, when known (records migrated from
   * version 1 carry it). Kept for the owner's reference and as a check: a
   * decision cannot be dated after it arrived. Never counted from.
   */
  decisionReceivedOn?: string | null
  decision: 'granted' | 'denied' | null
  /** Whether the assessors sent written notice of their inaction. */
  noticeReceived: boolean | null
  /** Free-text note the owner keeps for themselves. */
  note: string | null
  /** When this record was last changed. */
  updated: string
}

export type CaseStage =
  | 'not-filed'
  | 'filing-window-passed'
  | 'filing-year-unknown'
  | 'awaiting-assessors'
  | 'decision-details-needed'
  | 'deemed-denied'
  | 'granted'
  | 'denied'
  | 'atb-window-closed'
  /** A provisional (conservative) petition date has passed: whether the period has ended is not established. */
  | 'atb-provisional-date-passed'

export interface CaseStatus {
  stage: CaseStage
  timeline: AppealTimeline
  /** What the timeline was counted from, and why a date may be withheld. */
  decision: DecisionContext
  /** What to do next, in one sentence. */
  nextStep: string
  /** The date that next step is tied to. */
  nextDate: CalendarDay | null
  /** Days until that date; negative once it has passed. */
  daysUntil: number | null
  /** True when the next date is close enough to need attention now. */
  urgent: boolean
}

/* ------------------------------------------------------------------ *
 * Storage
 * ------------------------------------------------------------------ */

const isoOrNull = (v: unknown): string | null => (typeof v === 'string' && parseISO(v) ? v : null)
const stringOr = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback)

/** One stored entry, checked field by field. Null when it is not a case at all. */
function sanitize(entry: unknown): CaseRecord | null {
  if (typeof entry !== 'object' || entry === null) return null
  const e = entry as Record<string, unknown>
  if (typeof e.pid !== 'string' || e.pid === '') return null
  return {
    pid: e.pid,
    address: stringOr(e.address, ''),
    fiscalYear: isFiscalYear(e.fiscalYear) ? e.fiscalYear : null,
    filedOn: isoOrNull(e.filedOn),
    decidedOn: isoOrNull(e.decidedOn),
    decisionReceivedOn: isoOrNull(e.decisionReceivedOn),
    decision: e.decision === 'granted' || e.decision === 'denied' ? e.decision : null,
    noticeReceived: typeof e.noticeReceived === 'boolean' ? e.noticeReceived : null,
    note: typeof e.note === 'string' ? e.note : null,
    updated: stringOr(e.updated, ''),
  }
}

/**
 * A version 1 record in version 2 terms. Its `decidedOn` was the day the
 * decision ARRIVED, so it becomes `decisionReceivedOn`, and `decidedOn` is left
 * empty for the owner to give the date printed on the notice. Everything else
 * is kept. Applying this to an already-migrated record changes nothing.
 */
export function migrateV1Record(entry: unknown): CaseRecord | null {
  const r = sanitize(entry)
  if (!r) return null
  return { ...r, decidedOn: null, decisionReceivedOn: r.decisionReceivedOn ?? r.decidedOn }
}

function parse(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

/** A stored value, or `unreadable` when the browser refused to read it. */
type Raw = { readable: true; value: string | null } | { readable: false }

function rawGet(key: string): Raw {
  try {
    return { readable: true, value: localStorage.getItem(key) }
  } catch {
    return { readable: false }
  }
}

/** Version 2 cases from a stored value; an unusable store holds no case. */
function v2Cases(raw: string): CaseRecord[] {
  const parsed = parse(raw)
  if (typeof parsed !== 'object' || parsed === null) return []
  const store = parsed as { version?: unknown; cases?: unknown }
  if (store.version !== STORAGE_VERSION || !Array.isArray(store.cases)) return []
  return store.cases.flatMap((c) => sanitize(c) ?? [])
}

/** Version 1 cases, migrated. */
function legacyCases(): CaseRecord[] {
  const raw = rawGet(LEGACY_KEY_V1)
  const parsed = raw.readable ? parse(raw.value) : null
  return Array.isArray(parsed) ? parsed.flatMap((c) => migrateV1Record(c) ?? []) : []
}

/** True when the version 2 store was written. */
function store(cases: CaseRecord[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, cases }))
    return true
  } catch {
    return false
  }
}

const EMPTY_LEGACY = '[]'

/**
 * Physical cleanup of a superseded version 1 store: only ever called once a
 * version 2 store exists. Best effort; a failure leaves an inert copy that the
 * next read tries again to empty.
 */
function retireLegacy(): void {
  const raw = rawGet(LEGACY_KEY_V1)
  if (!raw.readable || raw.value === null || raw.value === EMPTY_LEGACY) return
  try {
    localStorage.setItem(LEGACY_KEY_V1, EMPTY_LEGACY)
  } catch {
    // Inert: version 2 is the authority. Retried on the next read.
  }
}

/**
 * Where the cases came from:
 *   current     a version 2 store exists and is the only authority
 *   legacy      no version 2 store yet; version 1 cases, migrated in memory
 *               (the browser refused to write the migration)
 *   unreadable  the version 2 store could not be read, so whether one exists
 *               is unknown. No case is returned and nothing is written:
 *               version 1 may hold a case that version 2 records as
 *               forgotten, so it is consulted only once version 2 is known
 *               to be absent.
 */
type Authority = 'current' | 'legacy' | 'unreadable'

function load(): { cases: CaseRecord[]; authority: Authority } {
  const current = rawGet(STORAGE_KEY)
  if (!current.readable) return { cases: [], authority: 'unreadable' }
  if (current.value !== null) {
    retireLegacy()
    return { cases: v2Cases(current.value), authority: 'current' }
  }
  // No version 2 store: the one-time migration. Written first, legacy emptied after.
  const migrated = legacyCases()
  if (migrated.length > 0 && store(migrated)) {
    retireLegacy()
    return { cases: migrated, authority: 'current' }
  }
  return { cases: migrated, authority: 'legacy' }
}

/**
 * Every saved case. Version 1 cases are migrated once, when no version 2
 * store exists; after that version 1 is never consulted. When storage refuses
 * the migration, it still applies to what is returned.
 */
export function readCases(): CaseRecord[] {
  return load().cases
}

/** True when the case was written. False when storage refused it, or could not be read safely. */
export function writeCase(record: CaseRecord): boolean {
  const { cases, authority } = load()
  // Writing without knowing what version 2 holds could overwrite other cases.
  if (authority === 'unreadable') return false
  if (!store([...cases.filter((c) => c.pid !== record.pid), record])) return false
  retireLegacy()
  return true
}

export function readCase(pid: string): CaseRecord | null {
  return readCases().find((c) => c.pid === pid) ?? null
}

/**
 * What forgetting achieved. The page says which, and never claims more.
 *   erased   the case is gone, and no copy of it is left in this browser's storage
 *   hidden   the case is forgotten (never shown or restored again), but the
 *            browser refused to erase an inert legacy copy, or would not let
 *            the page check: what was entered may still be on this device
 *   failed   the case could not be removed; it is still saved
 */
export type ForgetOutcome = 'erased' | 'hidden' | 'failed'

/** Whether a stored value still holds a case for this property; null when that cannot be told. */
function holds(key: string, pid: string): boolean | null {
  const raw = rawGet(key)
  if (!raw.readable) return null
  if (raw.value === null) return false
  const parsed = parse(raw.value)
  if (parsed === null) return null
  const list = Array.isArray(parsed) ? parsed : (parsed as { cases?: unknown }).cases
  if (!Array.isArray(list)) return null
  return list.some((c) => typeof c === 'object' && c !== null && (c as { pid?: unknown }).pid === pid)
}

/** Removes one property's entries from the version 1 store. True when it holds none afterwards. */
function dropFromLegacy(pid: string): boolean {
  const raw = rawGet(LEGACY_KEY_V1)
  if (!raw.readable) return false
  const parsed = parse(raw.value)
  if (!Array.isArray(parsed)) return raw.value === null
  try {
    localStorage.setItem(
      LEGACY_KEY_V1,
      JSON.stringify(parsed.filter((c) => !(typeof c === 'object' && c !== null && (c as { pid?: unknown }).pid === pid))),
    )
    return true
  } catch {
    return false
  }
}

/**
 * Forgets the case for a property.
 *
 * Logical deletion first: the version 2 store, the authority, is rewritten
 * without the case. Only then is the legacy copy cleaned up, and a failure
 * there cannot undo the deletion, because version 1 is never read once
 * version 2 exists. Where no version 2 store exists and none can be written,
 * version 1 is the record, so the case is removed from it directly. The result
 * is then checked against what storage actually holds.
 */
export function clearCase(pid: string): ForgetOutcome {
  const { cases, authority } = load()
  // Whether version 2 exists is unknown: rewriting it could lose other cases.
  if (authority === 'unreadable') return 'failed'
  let logical = store(cases.filter((c) => c.pid !== pid))
  if (logical) retireLegacy()
  else if (authority === 'legacy') logical = dropFromLegacy(pid)
  if (!logical) return 'failed'

  const inCurrent = holds(STORAGE_KEY, pid)
  if (inCurrent === true) return 'failed'
  // A legacy copy left behind is inert once version 2 exists; try once more to remove it.
  let inLegacy = holds(LEGACY_KEY_V1, pid)
  if (inLegacy !== false && dropFromLegacy(pid)) inLegacy = holds(LEGACY_KEY_V1, pid)
  return inCurrent === false && inLegacy === false ? 'erased' : 'hidden'
}

/* ------------------------------------------------------------------ *
 * The decision context: one source for every appeal date on the page
 * ------------------------------------------------------------------ */

/**
 * What the appeal timeline may be counted from.
 *
 *   none                 no decision recorded: the deemed denial governs
 *   decision-dated       a denial with its decision date: counted from it
 *   decision-date-needed a decision arrived, but its date is not known
 *                        (including every version 1 arrival date): withheld
 *   outcome-needed       a decision date without granted/denied: withheld
 *   inconsistent         the dates cannot be right: withheld
 *   granted              nothing to appeal
 */
export type DecisionContext = 'none' | 'decision-dated' | 'decision-date-needed' | 'outcome-needed' | 'inconsistent' | 'granted'

const withheld = (t: AppealTimeline, inconsistent = t.inconsistent): AppealTimeline => ({
  ...t,
  atbPetitionBy: null,
  atbPetitionNominal: null,
  atbPetitionUnresolved: [],
  atbCountedFrom: null,
  decisionAfterDeemedDenial: false,
  inconsistent,
})

/**
 * The appeal timeline for a saved case, used by Track, the Deadline console,
 * its copied details and both calendar exports, so they cannot disagree.
 */
export function caseTimeline(record: CaseRecord | null): { timeline: AppealTimeline; decision: DecisionContext } {
  const filedOn = record?.filedOn ? parseISO(record.filedOn) : null
  const decidedOn = record?.decidedOn ? parseISO(record.decidedOn) : null
  const receivedOn = record?.decisionReceivedOn ? parseISO(record.decisionReceivedOn) : null
  const base = appealTimeline({ filedOn })

  if (record?.decision === 'granted') return { timeline: withheld(base), decision: 'granted' }
  // A decision cannot be dated after the day it arrived.
  if (decidedOn && receivedOn && toISO(decidedOn) > toISO(receivedOn)) {
    return { timeline: withheld(base, true), decision: 'inconsistent' }
  }
  if (record?.decision === 'denied') {
    if (!decidedOn) return { timeline: withheld(base), decision: 'decision-date-needed' }
    const t = appealTimeline({ filedOn, deniedOn: decidedOn })
    return { timeline: t, decision: t.inconsistent ? 'inconsistent' : 'decision-dated' }
  }
  // A notice is known to exist but not what it said, or not when it was dated.
  if (decidedOn) return { timeline: withheld(base), decision: 'outcome-needed' }
  if (receivedOn) return { timeline: withheld(base), decision: 'decision-date-needed' }
  return { timeline: base, decision: 'none' }
}

/** Why no petition date is shown although a filing date is known, or null when one is (or none is due). */
export function atbWithheldReason({ timeline, decision }: { timeline: AppealTimeline; decision: DecisionContext }): string | null {
  if (!timeline.filedOn || timeline.atbPetitionBy) return null
  switch (decision) {
    case 'granted':
      return 'Your abatement was granted, so there is no denial to appeal.'
    case 'inconsistent':
      return 'The dates entered in step 08 cannot all be right. Check them against your paperwork.'
    case 'outcome-needed':
      return 'Say in step 08 whether the decision granted or denied your application.'
    case 'decision-date-needed':
      return 'A decision has arrived, but its date is not recorded. Enter the decision date printed on the notice in step 08: the three months run from that date, not from the day it arrived.'
    default:
      return null
  }
}

/**
 * Why the petition date shown is provisional, in plain words, or null when it
 * rests only on established rules. Every surface that shows the date carries
 * this (Track, the Deadline console, copied details, both calendar files).
 * It names no later date: none is established.
 */
export function atbProvisionalReason(timeline: AppealTimeline): string | null {
  const d = timeline.atbPetitionBy
  if (!d || timeline.atbPetitionUnresolved.length === 0) return null
  const parts: string[] = []
  if (timeline.atbPetitionUnresolved.includes('plain-saturday')) {
    parts.push(
      `${longDate(d)} is a Saturday. The law that extends this deadline names Sundays and legal holidays, not Saturdays, and whether a Saturday extends it is not settled.`,
    )
  }
  if (timeline.atbPetitionUnresolved.includes('suffolk-holiday')) {
    const name = suffolkOnlyHolidayOn(d)?.name ?? 'a Suffolk County holiday'
    parts.push(
      `${longDate(d)} is ${name}, a legal holiday in Suffolk County only, and whether it extends a petition to the statewide Appellate Tax Board is not settled.`,
    )
  }
  return `This is a provisional, conservative date. ${parts.join(' ')} Treat ${longDate(d)} as your last day; do not count on any later one.`
}

/** What to say once a provisional petition date has passed: never that the period has ended. */
function provisionalPassed(timeline: AppealTimeline, extra: string): string {
  const d = timeline.atbPetitionBy!
  const why = timeline.atbPetitionUnresolved.includes('plain-saturday')
    ? 'it fell on a Saturday, and whether a Saturday extends this deadline is not settled'
    : `it fell on ${suffolkOnlyHolidayOn(d)?.name ?? 'a Suffolk County holiday'}, a legal holiday in Suffolk County only, and whether that extends this deadline is not settled`
  return (
    `The conservative last day to petition the Appellate Tax Board, ${longDate(d)}, has passed. ` +
    `That date is provisional: ${why}. This page cannot tell you whether your appeal period has ended. ` +
    `Contact a navigator or the Appellate Tax Board right away${extra}.`
  )
}

/**
 * The calendar events for the dates that follow a filing, from the shared
 * decision context. Both the Track and the Deadline consoles export these, so
 * a calendar can never hold a date the page does not show.
 */
export function appealCalendarEvents(
  { timeline, decision }: { timeline: AppealTimeline; decision: DecisionContext },
  feeText: string,
): IcsEvent[] {
  const events: IcsEvent[] = []
  // The deemed denial is only a milestone while no decision is recorded.
  if (timeline.deemedDeniedOn && decision === 'none') {
    events.push({
      date: timeline.deemedDeniedOn,
      title: 'Abatement deemed denied if the assessors have not acted',
      remindDaysBefore: 7,
      description:
        'Three months from the day you filed. If the assessors have not acted, your application is deemed denied today, and you have three months from here to petition the Appellate Tax Board.',
    })
  }
  if (timeline.atbPetitionBy) {
    const provisional = atbProvisionalReason(timeline)
    events.push({
      date: timeline.atbPetitionBy,
      title: provisional
        ? 'Last day to petition the Appellate Tax Board (provisional date)'
        : 'Last day to petition the Appellate Tax Board',
      remindDaysBefore: 21,
      description: `Three months after the ${timeline.atbCountedFrom === 'written-denial' ? 'date of the decision' : 'deemed denial'}, moved past a Sunday or legal holiday. ${provisional ? `${provisional} ` : ''}This limit is jurisdictional: the Board cannot hear a late appeal. Entry fee for your assessed value: ${feeText}.`,
    })
  }
  return events
}

/* ------------------------------------------------------------------ *
 * Where the case stands
 * ------------------------------------------------------------------ */

const daysBetweenDays = (from: CalendarDay, to: CalendarDay): number =>
  Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) /
      86_400_000,
  )

/** The presumed-date caveat every not-yet-filed step carries. */
const PRESUMED =
  'That is the ordinary deadline, which presumes your actual (third-quarter) tax bill was mailed by December 31; the due date printed on your bill governs.'

/**
 * Where a case stands.
 *
 * `fiscalYear` is the year of the assessment being challenged (the record's
 * own year wins). Before filing, the step names THAT year's deadline, never a
 * later year's: `filingDeadline` (the next deadline) is used only when no
 * fiscal year is known at all.
 */
export function caseStatus(
  record: CaseRecord | null,
  today: CalendarDay,
  filingDeadline: CalendarDay,
  fiscalYear: number | null = null,
): CaseStatus {
  const { timeline, decision } = caseTimeline(record)
  const filedOn = timeline.filedOn

  if (!filedOn) {
    const fy = record ? record.fiscalYear : fiscalYear
    if (record && fy === null) {
      return {
        stage: 'filing-year-unknown',
        timeline,
        decision,
        nextStep:
          'This saved case has no usable fiscal year, so no filing deadline is shown. Check the fiscal year on your actual tax bill and start the case again.',
        nextDate: null,
        daysUntil: null,
        urgent: false,
      }
    }
    if (fy === null || !isFiscalYear(fy)) {
      const daysUntil = daysBetweenDays(today, filingDeadline)
      return {
        stage: 'not-filed',
        timeline,
        decision,
        nextStep: `File your application by ${longDate(filingDeadline)}. ${PRESUMED} Everything after that is counted from the day you actually file.`,
        nextDate: filingDeadline,
        daysUntil,
        urgent: daysUntil <= 30,
      }
    }
    const window = filingWindow(fy, today)
    if (window.deadline.status !== 'determined') throw new Error('a presumed deadline is always determined')
    const own = window.deadline.date
    if (window.timing === 'passed') {
      const next = window.nextOpportunity
      return {
        stage: 'filing-window-passed',
        timeline,
        decision,
        nextStep:
          `The ordinary fiscal year ${fy} deadline, ${longDate(own)}, has passed. ${PRESUMED} ` +
          `If your fiscal year ${fy} actual bill was mailed after December 31, a navigator can check whether that year is still open. ` +
          (next
            ? `The next filing opportunity is for the fiscal year ${next.fiscalYear} assessment, ordinarily ${longDate(next.date)}, and must use that year’s value, not fiscal year ${fy}’s.`
            : ''),
        nextDate: own,
        daysUntil: daysBetweenDays(today, own),
        urgent: false,
      }
    }
    const daysUntil = window.daysLeft ?? daysBetweenDays(today, own)
    return {
      stage: 'not-filed',
      timeline,
      decision,
      nextStep: `File your fiscal year ${fy} application by ${longDate(own)}: in person by 5:00 pm, or by US Mail with a US Postal Service postmark dated that day. ${PRESUMED} Everything after that is counted from the day you actually file.`,
      nextDate: own,
      daysUntil,
      // Missing this date forfeits the year with no cure, so it is called
      // urgent a month out rather than a fortnight.
      urgent: daysUntil <= 30,
    }
  }

  if (decision === 'granted') {
    return {
      stage: 'granted',
      timeline,
      decision,
      nextStep:
        'Your abatement was granted. Check that the reduction appears on your next tax bill, and keep the notice.',
      nextDate: null,
      daysUntil: null,
      urgent: false,
    }
  }

  if (decision === 'decision-date-needed' || decision === 'outcome-needed' || decision === 'inconsistent') {
    const received = record?.decisionReceivedOn ? parseISO(record.decisionReceivedOn) : null
    const nextStep =
      decision === 'inconsistent'
        ? 'The dates entered cannot all be right (a decision dated before the filing, or after it arrived), so no appeal deadline is shown. Check them against your paperwork.'
        : decision === 'outcome-needed'
          ? 'Say whether the decision granted or denied your application. Until then no appeal deadline is shown.'
          : `Enter the decision date printed on the assessors’ notice${received ? ` (you recorded it arriving on ${longDate(received)})` : ''}. The three months to petition the Appellate Tax Board run from the decision date, which may be earlier than the day the notice arrived, so no appeal deadline is shown until you do. The clock is already running.`
    return {
      stage: 'decision-details-needed',
      timeline,
      decision,
      nextStep,
      nextDate: null,
      daysUntil: null,
      urgent: decision !== 'outcome-needed',
    }
  }

  const { deemedDeniedOn, atbPetitionBy } = timeline

  const provisional = atbProvisionalReason(timeline)

  if (decision === 'decision-dated' && atbPetitionBy) {
    const daysUntil = daysBetweenDays(today, atbPetitionBy)
    if (daysUntil < 0 && provisional) {
      return {
        stage: 'atb-provisional-date-passed',
        timeline,
        decision,
        nextStep: provisionalPassed(timeline, ''),
        nextDate: atbPetitionBy,
        daysUntil,
        urgent: true,
      }
    }
    return {
      stage: 'denied',
      timeline,
      decision,
      nextStep:
        daysUntil >= 0
          ? `Your application was denied. You have three months from the decision date to petition the Appellate Tax Board. This deadline is jurisdictional: the Board cannot hear a late appeal.${provisional ? ` ${provisional}` : ''}`
          : 'The three months to petition the Appellate Tax Board have passed. A navigator can tell you whether anything remains open.',
      nextDate: atbPetitionBy,
      daysUntil,
      urgent: daysUntil >= 0 && daysUntil <= 30,
    }
  }

  if (deemedDeniedOn && daysBetweenDays(today, deemedDeniedOn) > 0) {
    const daysUntil = daysBetweenDays(today, deemedDeniedOn)
    return {
      stage: 'awaiting-assessors',
      timeline,
      decision,
      nextStep:
        'The assessors have three months from the day you filed. If they have not acted by then, your application is deemed denied on that date and your three months to appeal start running. If a decision arrives, enter the date printed on it.',
      nextDate: deemedDeniedOn,
      daysUntil,
      urgent: daysUntil <= 14,
    }
  }

  if (atbPetitionBy) {
    const daysUntil = daysBetweenDays(today, atbPetitionBy)
    if (daysUntil < 0 && provisional) {
      return {
        stage: 'atb-provisional-date-passed',
        timeline,
        decision,
        nextStep: provisionalPassed(
          timeline,
          ', and ask too about the extension that can apply when the assessors never sent written notice',
        ),
        nextDate: atbPetitionBy,
        daysUntil,
        urgent: true,
      }
    }
    if (daysUntil < 0) {
      return {
        stage: 'atb-window-closed',
        timeline,
        decision,
        nextStep:
          'The three months to petition the Appellate Tax Board have passed. Speak to a navigator about whether anything remains open, including the extension that can apply when the assessors never sent written notice.',
        nextDate: atbPetitionBy,
        daysUntil,
        urgent: false,
      }
    }
    return {
      stage: 'deemed-denied',
      timeline,
      decision,
      nextStep:
        `Three months have passed with no decision recorded here, so your application is deemed denied. You have three months from that date to petition the Appellate Tax Board. If a decision did arrive, enter the date printed on it.${provisional ? ` ${provisional}` : ''}`,
      nextDate: atbPetitionBy,
      daysUntil,
      urgent: daysUntil <= 30,
    }
  }

  return {
    stage: 'awaiting-assessors',
    timeline,
    decision,
    nextStep: 'Waiting on the assessors.',
    nextDate: null,
    daysUntil: null,
    urgent: false,
  }
}

/** A fresh record for a property. */
export function newCase(pid: string, address: string, fiscalYear: number): CaseRecord {
  return {
    pid,
    address,
    fiscalYear,
    filedOn: null,
    decidedOn: null,
    decisionReceivedOn: null,
    decision: null,
    noticeReceived: null,
    note: null,
    updated: toISO(
      (() => {
        const now = new Date()
        return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
      })(),
    ),
  }
}
