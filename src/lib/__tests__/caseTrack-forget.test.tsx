/**
 * @vitest-environment happy-dom
 *
 * A-03 round 3, blocker 1: a forgotten case never comes back.
 *
 * Version 2 is the only authority once it exists (caseTrack.ts; docs/A03_DEADLINES.md, section 6). These
 * tests drive the durable states an interrupted migration or deletion can
 * leave behind, storage that refuses some operations, both orders in which
 * the two stores can fail, and what the page says about each outcome.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Track } from '../../consoles/Track'
import { clearCase, LEGACY_KEY_V1, newCase, readCase, readCases, STORAGE_KEY, writeCase, type CaseRecord, type ForgetOutcome } from '../caseTrack'
import { parseISO } from '../deadline'
import type { Property } from '../types'

type Op = 'get' | 'set' | 'remove'

/** Storage that can refuse any operation on any key, and records every write. */
function storage(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed))
  const writes: string[] = []
  const api = {
    map,
    writes,
    refuse: null as null | ((op: Op, key: string) => boolean),
    getItem(k: string) {
      if (api.refuse?.('get', k)) throw new Error('blocked')
      return map.get(k) ?? null
    },
    setItem(k: string, v: string) {
      if (api.refuse?.('set', k)) throw new Error('blocked')
      writes.push(k)
      map.set(k, v)
    },
    removeItem(k: string) {
      if (api.refuse?.('remove', k)) throw new Error('blocked')
      map.delete(k)
    },
  }
  vi.stubGlobal('localStorage', api)
  return api
}

const PID = '0101010101'
const OTHER = '0202020202'
const NOTE = 'private-example-note'
const legacy = (pid = PID, note = NOTE) => ({
  pid,
  address: 'FICTIONAL EXAMPLE',
  fiscalYear: 2026,
  filedOn: '2026-01-20',
  decidedOn: '2026-03-10', // version 1: the day the notice ARRIVED
  decision: 'denied',
  noticeReceived: true,
  note,
  updated: '2026-03-10',
})
const v1 = (...cases: object[]) => JSON.stringify(cases)
const v2 = (...cases: object[]) => JSON.stringify({ version: 2, cases })
/** Every trace of a case anywhere in storage: its parcel or its private note. */
const traces = (s: ReturnType<typeof storage>, ...needles: string[]) =>
  [...s.map.entries()].filter(([, v]) => needles.some((n) => v.includes(n))).map(([k]) => k)

beforeEach(() => vi.unstubAllGlobals())
afterEach(cleanup)

describe('durable states an interruption can leave behind', () => {
  it('interrupted deletion (empty version 2, version 1 still holding the case): stays forgotten, and the stale copy is erased', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()), [STORAGE_KEY]: v2() })
    expect(readCase(PID)).toBeNull()
    expect(readCases()).toEqual([])
    expect(traces(s, PID, NOTE)).toEqual([])
  })

  it('interrupted deletion with other cases: only the forgotten one stays gone; the others keep every field', () => {
    const kept = { ...legacy(OTHER, 'other note'), decidedOn: null, decisionReceivedOn: '2026-03-10' }
    storage({ [LEGACY_KEY_V1]: v1(legacy(), legacy(OTHER, 'other note')), [STORAGE_KEY]: v2(kept) })
    expect(readCases()).toEqual([kept])
  })

  it('interrupted migration (version 2 written, version 1 not yet emptied) reads the same and finishes the cleanup', () => {
    const migrated = { ...legacy(), decidedOn: null, decisionReceivedOn: '2026-03-10' }
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()), [STORAGE_KEY]: v2(migrated) })
    expect(readCases()).toEqual([migrated])
    expect(s.map.get(LEGACY_KEY_V1)).toBe('[]')
  })

  it('first migration keeps the receipt-date meaning and every unrelated record; repeated reads write nothing more', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy(), legacy(OTHER, 'other note')) })
    const first = readCases()
    expect(first.map((c) => [c.pid, c.decidedOn, c.decisionReceivedOn, c.note])).toEqual([
      [PID, null, '2026-03-10', NOTE],
      [OTHER, null, '2026-03-10', 'other note'],
    ])
    const writes = s.writes.length
    expect(readCases()).toEqual(first)
    expect(readCases()).toEqual(first)
    expect(s.writes.length).toBe(writes)
  })

  it('a migration the browser refuses to write is used in memory, and the version 1 copy is not touched', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op) => op === 'set'
    expect(readCase(PID)).toMatchObject({ decidedOn: null, decisionReceivedOn: '2026-03-10', note: NOTE })
    expect(s.map.get(LEGACY_KEY_V1)).toBe(v1(legacy()))
    expect(s.map.has(STORAGE_KEY)).toBe(false)
  })
})

describe('forgetting: both orders of failure', () => {
  it('normal: erased from every store, nothing kept about it, other cases untouched', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy(), legacy(OTHER, 'other note')) })
    readCases()
    expect(clearCase(PID)).toBe<ForgetOutcome>('erased')
    expect(traces(s, PID, NOTE)).toEqual([])
    expect([...s.map.keys()].sort()).toEqual([LEGACY_KEY_V1, STORAGE_KEY].sort()) // no deletion marker
    expect(readCase(OTHER)?.note).toBe('other note')
  })

  it('version 2 deleted, legacy cleanup refused: "hidden", and the case never returns when storage recovers', () => {
    // Legacy writes fail throughout: the migration cannot empty it, nor can the deletion.
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy(), legacy(OTHER, 'other note')) })
    s.refuse = (op, k) => k === LEGACY_KEY_V1 && op !== 'get'
    readCases()
    expect(clearCase(PID)).toBe<ForgetOutcome>('hidden')
    expect(JSON.parse(s.map.get(STORAGE_KEY)!).cases.map((c: CaseRecord) => c.pid)).toEqual([OTHER])
    expect(s.map.get(LEGACY_KEY_V1)).toContain(NOTE) // the inert copy the page warned about
    expect(readCase(PID)).toBeNull()
    s.refuse = null
    expect(readCase(PID)).toBeNull()
    expect(readCases().map((c) => c.pid)).toEqual([OTHER])
    expect(traces(s, PID, NOTE)).toEqual([]) // the next read finished the physical cleanup
  })

  it('version 2 refuses the deletion: "failed", the case stays saved and readable, nothing is lost', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    readCases()
    s.refuse = (op, k) => op === 'set' && k === STORAGE_KEY
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
    expect(readCase(PID)?.note).toBe(NOTE)
  })

  it('legacy cleanup succeeds but version 2 refuses (the other order): "failed", and the case is still in version 2', () => {
    const migrated = { ...legacy(), decidedOn: null, decisionReceivedOn: '2026-03-10' }
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()), [STORAGE_KEY]: v2(migrated) })
    s.refuse = (op, k) => op === 'set' && k === STORAGE_KEY
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
    expect(s.map.get(LEGACY_KEY_V1)).toBe('[]')
    expect(readCase(PID)).toEqual(migrated)
  })

  it('no version 2 can be written (legacy is the record): removed from version 1 directly, others kept', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy(), legacy(OTHER, 'other note')) })
    s.refuse = (op, k) => op === 'set' && k === STORAGE_KEY
    expect(clearCase(PID)).toBe<ForgetOutcome>('erased')
    expect(traces(s, PID, NOTE)).toEqual([])
    expect(readCases().map((c) => c.pid)).toEqual([OTHER])
  })

  it('no store can be written: "failed", and the page is not told otherwise', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op) => op === 'set'
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
    expect(readCase(PID)?.note).toBe(NOTE)
  })

  it('version 2 cannot be read: nothing is rewritten (it could hold other cases), and forgetting is "failed"', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()), [STORAGE_KEY]: v2({ ...legacy(OTHER), decidedOn: null }) })
    s.refuse = (op, k) => op === 'get' && k === STORAGE_KEY
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
    expect(writeCase(newCase(PID, 'FICTIONAL EXAMPLE', 2026))).toBe(false)
    expect(s.writes).toEqual([])
  })

  it('storage that accepts a write but keeps the old value: checked, and reported "failed"', () => {
    const s = storage({ [STORAGE_KEY]: v2({ ...legacy(), decidedOn: null }) })
    const set = s.setItem
    s.setItem = (k: string, v: string) => (k === STORAGE_KEY ? void s.writes.push(k) : set(k, v))
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
  })

  it('a version 2 that cannot be read back after the deletion: never claimed "erased"', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    readCases()
    let reads = 0
    s.refuse = (op, k) => op === 'get' && k === STORAGE_KEY && ++reads > 1
    expect(clearCase(PID)).toBe<ForgetOutcome>('hidden')
  })
})

describe('round 4: an unreadable version 2 reveals nothing', () => {
  it('a hidden forgotten case and its note stay hidden while version 2 cannot be read, and nothing is written', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op, k) => k === LEGACY_KEY_V1 && op !== 'get'
    readCases()
    expect(clearCase(PID)).toBe<ForgetOutcome>('hidden')
    const after = s.map.get(STORAGE_KEY)
    s.refuse = (op, k) => (k === LEGACY_KEY_V1 && op !== 'get') || (k === STORAGE_KEY && op === 'get')
    expect(s.map.get(LEGACY_KEY_V1)).toContain(NOTE) // still physically present, and readable
    expect(readCase(PID)).toBeNull()
    expect(readCases()).toEqual([])
    expect(writeCase(newCase(PID, 'FICTIONAL EXAMPLE', 2027))).toBe(false)
    expect(clearCase(PID)).toBe<ForgetOutcome>('failed')
    expect(s.map.get(STORAGE_KEY)).toBe(after)
    s.refuse = (op, k) => k === LEGACY_KEY_V1 && op !== 'get'
    expect(readCase(PID)).toBeNull()
  })

  it('version 1 is consulted only once version 2 is known to be absent', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op, k) => k === STORAGE_KEY && op === 'get'
    expect(readCases()).toEqual([])
    expect(s.writes).toEqual([])
    s.refuse = null
    expect(readCase(PID)).toMatchObject({ decidedOn: null, decisionReceivedOn: '2026-03-10', note: NOTE })
  })
})

describe('starting again for the same property', () => {
  it('an explicitly new case does not bring back the old note or dates, even with an inert legacy copy present', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op, k) => k === LEGACY_KEY_V1 && op !== 'get'
    readCases()
    expect(clearCase(PID)).toBe('hidden')
    expect(writeCase({ ...newCase(PID, 'FICTIONAL EXAMPLE', 2027), filedOn: '2027-01-15' })).toBe(true)
    s.refuse = null
    expect(readCase(PID)).toMatchObject({ fiscalYear: 2027, filedOn: '2027-01-15', decidedOn: null, decisionReceivedOn: null, decision: null, note: null })
    expect(traces(s, NOTE)).toEqual([])
  })
})

/* ------------------------------------------------------------------ *
 * What the Track console says
 * ------------------------------------------------------------------ */

const subject: Property = {
  pid: PID, addr: '1 EXAMPLE ST', zip: '02134', la: 1400, areaSrc: 'living', yr: 1910, lv: 300_000, bv: 600_000,
  tv: 900_000, gt: 11_000, ex: 1, lu: 'R1', luDesc: 'SINGLE FAM DWELLING', fy: 2026, src: 'local', lot: 3800,
  cond: 'A', remodel: null, beds: 3, baths: 2, units: null, lat: null, lon: null, ownerOcc: null,
}

function Harness() {
  const [record, setRecord] = useState<CaseRecord | null>(null)
  return createElement(Track, { subject, deadline: parseISO('2026-02-02')!, caseRecord: record, onChange: setRecord })
}

describe('Track: the page claims only what forgetting achieved', () => {
  const forget = () => fireEvent.click(screen.getByRole('button', { name: 'Forget this case' }))

  it('erased: the case leaves the page and the page says nothing is left', () => {
    storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    render(createElement(Harness))
    expect(screen.getAllByText(/Tuesday, March 10, 2026/).length).toBeGreaterThan(0)
    forget()
    expect(screen.getByText(/Nothing about this case is left in this browser’s storage/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Forget this case' })).toBeNull()
  })

  it('hidden: the case leaves the page, with a warning that a copy may remain and how to erase it', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    s.refuse = (op, k) => k === LEGACY_KEY_V1 && op !== 'get'
    render(createElement(Harness))
    forget()
    expect(screen.getByText('Forgotten here, but a copy may remain in this browser')).toBeTruthy()
    expect(screen.getByText(/clear this site’s data/)).toBeTruthy()
    expect(screen.queryByText(/Nothing about this case is left/)).toBeNull()
  })

  it('failed: the case stays on the page, which says it is still saved', () => {
    const s = storage({ [LEGACY_KEY_V1]: v1(legacy()) })
    render(createElement(Harness))
    s.refuse = (op) => op === 'set'
    forget()
    expect(screen.getByText('This case could not be forgotten')).toBeTruthy()
    expect(screen.getByText(/the case is still saved here/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forget this case' })).toBeTruthy()
    expect(screen.getAllByText(/Tuesday, March 10, 2026/).length).toBeGreaterThan(0)
  })

  it('failed with a store that cannot be read back: the case still stays on the page', () => {
    const s = storage({ [STORAGE_KEY]: v2({ ...legacy(), decidedOn: null, decisionReceivedOn: '2026-03-10' }) })
    render(createElement(Harness))
    expect(screen.getAllByText(/Tuesday, March 10, 2026/).length).toBeGreaterThan(0)
    s.refuse = () => true
    forget()
    expect(screen.getByText('This case could not be forgotten')).toBeTruthy()
    expect(screen.getAllByText(/Tuesday, March 10, 2026/).length).toBeGreaterThan(0)
  })
})
