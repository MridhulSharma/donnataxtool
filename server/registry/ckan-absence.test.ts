/**
 * B4: only a valid, complete, explicitly empty answer from the city's
 * datastore establishes that a parcel is absent. Driven through the real CKAN
 * adapter (ckanCitywideSource → live.ts → ckan.ts) with HTTP mocked: no
 * network.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeParseContract, type CaseState } from '../../shared/contracts'
import { datastoreSearch, datastoreSearchStrict } from '../../src/lib/ckan'
import { ckanCitywideSource, createDonnaRegistry, onceDataset, sequentialIds } from '.'
import { caseState, call, type Json } from './testkit'

const PID = '0303456000'
const FIELDS = [
  { id: '_id', type: 'int' },
  { id: 'PID', type: 'text' },
  { id: 'full_address', type: 'text' },
  { id: 'ZIP_CODE', type: 'text' },
  { id: 'TOTAL_VALUE', type: 'numeric' },
]
const ROW = { _id: 1, PID, full_address: '12 EXAMPLE ST', ZIP_CODE: '02129', TOTAL_VALUE: 640000 }

let resourceCounter = 0
/** A fresh resource id per test: live.ts caches each table's columns by id. */
const nextResource = () => `abcd${String(++resourceCounter).padStart(4, '0')}-0000-4000-8000-000000000001`

/** Mock the city's API: discovery, a one-row column probe, and the exact parcel query's answer. */
function city(answer: unknown, options: { probeFields?: unknown[] } = {}) {
  const resourceId = nextResource()
  const asked: string[] = []
  vi.stubGlobal('fetch', async (input: URL | string) => {
    const url = new URL(String(input))
    asked.push(url.pathname.split('/').pop()! + (url.searchParams.has('filters') ? ':filtered' : ''))
    let result: unknown
    if (url.pathname.endsWith('package_show')) result = { resources: [{ id: resourceId, name: 'FY2026 Property Assessment', datastore_active: true }] }
    else if (!url.searchParams.has('filters')) result = { fields: options.probeFields ?? FIELDS, records: [ROW], total: 180000 }
    else result = answer
    return new Response(JSON.stringify({ success: true, result }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  return asked
}

afterEach(() => vi.unstubAllGlobals())

async function lookup(parcelId = PID) {
  const registry = createDonnaRegistry({ ids: sequentialIds('ckan'), citywide: ckanCitywideSource(), dataset: onceDataset() })
  const state = caseState({ status: 'collecting', parcel: { status: 'none' } }) as CaseState
  const o = await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId } }), state)
  if (o.kind !== 'result') throw new Error(`refused: ${o.code}`)
  // Contract-valid, and the outcome is correlated with the result.
  expect(safeParseContract('ToolResult', o.result).ok).toBe(true)
  for (const e of o.issued) expect(safeParseContract('Evidence', e).ok).toBe(true)
  const outcome = o.issued.find((e) => e.type === 'parcel-lookup-outcome')!
  if (outcome.type !== 'parcel-lookup-outcome') throw new Error('no outcome')
  expect(outcome.provenance.kind === 'tool-outcome' && outcome.provenance.toolCallId).toBe(o.result.toolCallId)
  return { status: o.result.result.status, conclusion: outcome.data.conclusion, city: outcome.data.sources.find((s) => s.source === 'analyze-boston-ckan'), issued: o.issued }
}

const UNRESOLVED = { status: 'unavailable', conclusion: 'absence-not-established' }
const valid = (patch: Json = {}) => ({ fields: FIELDS, records: [], total: 0, ...patch })

describe('malformed answers to the exact parcel query cannot establish absence', () => {
  const CASES: [string, unknown][] = [
    ['the reviewed response: an empty result object', {}],
    ['no result object', null],
    ['an array for a result', []],
    ['records missing', { fields: FIELDS, total: 0 }],
    ['total missing', { fields: FIELDS, records: [] }],
    ['fields missing', { records: [], total: 0 }],
    ['records not an array', valid({ records: {} })],
    ['a record that is not a row', valid({ records: [null], total: 1 })],
    ['total a string', valid({ total: '0' })],
    ['total negative', valid({ total: -1 })],
    ['total fractional', valid({ total: 0.5 })],
    ['total NaN-like', valid({ total: null })],
    ['more records than the total', valid({ records: [{ ...ROW, PID: '0303456001' }], total: 0 })],
    ['more records than were asked for', valid({ records: Array.from({ length: 11 }, (_, i) => ({ ...ROW, PID: `03034560${String(i + 10)}` })), total: 11 })],
    ['fields not named', valid({ fields: [{ type: 'text' }] })],
  ]
  for (const [label, answer] of CASES) {
    it(label, async () => {
      city(answer)
      const r = await lookup()
      expect({ status: r.status, conclusion: r.conclusion }).toEqual(UNRESOLVED)
      expect(r.city?.status).toBe('unavailable')
    })
  }

  it('success: false is a failure, not an answer', async () => {
    const resourceId = nextResource()
    vi.stubGlobal('fetch', async (input: URL | string) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('package_show')) return Response.json({ success: true, result: { resources: [{ id: resourceId, name: 'FY2026 Property Assessment', datastore_active: true }] } })
      if (!url.searchParams.has('filters')) return Response.json({ success: true, result: { fields: FIELDS, records: [ROW], total: 1 } })
      return Response.json({ success: false, error: { message: 'boom' } })
    })
    expect(await lookup()).toMatchObject(UNRESOLVED)
  })
})

describe('what the city can still establish', () => {
  it('a valid, complete, empty answer is an authoritative absence', async () => {
    const asked = city(valid())
    const r = await lookup()
    expect({ status: r.status, conclusion: r.conclusion, city: r.city?.status }).toEqual({ status: 'not-found', conclusion: 'absent-from-authoritative-source', city: 'absent' })
    expect(asked).toContain('datastore_search:filtered')
  })

  it('a valid exact match is found, with its leading zero kept', async () => {
    city(valid({ records: [ROW], total: 1 }))
    const r = await lookup()
    expect(r.status).toBe('success')
    const record = r.issued.find((e) => e.type === 'property-record')!
    expect(record.scope).toEqual({ kind: 'parcel', parcelId: PID, fiscalYear: 2026 })
    expect(record.type === 'property-record' && record.data.assessedTotal).toBe(640000)
  })

  it('a truncated answer stays unresolved', async () => {
    city(valid({ records: [ROW], total: 3 }))
    expect(await lookup()).toMatchObject(UNRESOLVED)
  })

  it('rows for other parcels only: unresolved, never found and never absent', async () => {
    city(valid({ records: [{ ...ROW, PID: '0303456001' }], total: 1 }))
    expect(await lookup()).toMatchObject(UNRESOLVED)
  })

  it('a parcel-id column that is not text is not queried', async () => {
    const asked = city(valid(), { probeFields: FIELDS.map((f) => (f.id === 'PID' ? { ...f, type: 'numeric' } : f)) })
    expect(await lookup()).toMatchObject(UNRESOLVED)
    expect(asked).not.toContain('datastore_search:filtered')
  })

  it('a local miss with a malformed city answer is not an authoritative not-found', async () => {
    city({})
    const r = await lookup('0303456000')
    expect(r.status).not.toBe('not-found')
    expect(r.issued.map((e) => e.type)).toEqual(['parcel-lookup-outcome'])
  })
})

describe('datastoreSearch itself is unchanged for the browser', () => {
  it('the lenient search still reads a missing page as empty; the strict one refuses it', async () => {
    city({})
    const query = { resourceId: nextResource(), filters: { PID } }
    expect(await datastoreSearch(query)).toEqual({ total: 0, fields: [], records: [] })
    await expect(datastoreSearchStrict(query)).rejects.toThrow(/malformed/)
  })

  it('both read a valid answer identically', async () => {
    const answer = valid({ records: [ROW], total: 1 })
    city(answer)
    const query = { resourceId: nextResource(), filters: { PID }, limit: 10 }
    expect(await datastoreSearchStrict(query)).toEqual(await datastoreSearch(query))
  })
})
