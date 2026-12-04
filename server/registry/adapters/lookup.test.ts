import { describe, expect, it } from 'vitest'
import { safeParseContract, type Evidence, type ToolResult } from '../../../shared/contracts'
import { SourceFailure, type CitywideSource, type LiveParcelLookup } from '../citywide'
import { onceDataset } from '../dataset'
import { sequentialIds } from '../ids'
import { EvidenceLedger } from '../ledger'
import { INVESTIGATION, RESOURCE_2026, RESOURCE_2027, call, caseState, cityProperty, fakeCitywide, type Json } from '../testkit'
import { createDonnaRegistry } from '.'
import { addressTokens, matchAddresses } from './address'

const dataset = onceDataset()
const LOCAL = '2201042000' // GC-01: 3 Westford St area, in the local extract
const ELSEWHERE = '0303456000' // GC-13: not in the local extract

function registry(citywide: CitywideSource | null) {
  const ledger = new EvidenceLedger(sequentialIds('lk'))
  return { ledger, registry: createDonnaRegistry({ ledger, citywide, dataset }) }
}

const searching = (fy = 2026, patch: Json = {}) =>
  caseState({ requestedFiscalYear: fy, status: 'collecting', parcel: { status: 'none' }, asOf: fy === 2027 ? '2027-01-05' : '2026-12-02', analysisMode: fy === 2027 ? 'current-year' : 'historical', ...patch })

async function lookup(citywide: CitywideSource | null, query: Json, fy = 2026) {
  const { registry: r, ledger } = registry(citywide)
  const request = call('lookupParcel', { fiscalYear: fy, query })
  const outcome = await r.execute(request, searching(fy))
  if (outcome.kind !== 'result') throw new Error(`refused: ${outcome.code}`)
  const result = outcome.result.result as Extract<ToolResult, { tool: 'lookupParcel' }>['result']
  const outcomeItem = outcome.issued.find((e) => e.type === 'parcel-lookup-outcome') as Extract<Evidence, { type: 'parcel-lookup-outcome' }> | undefined
  return { result, issued: outcome.issued, outcomeItem, request, ledger }
}

const byId = (parcelId: string) => ({ by: 'parcel-id', parcelId })
const city = (answer: LiveParcelLookup | SourceFailure) =>
  fakeCitywide({
    byParcelId: () => {
      if (answer instanceof SourceFailure) throw answer
      return answer
    },
  })

describe('lookupParcel by id: one outcome per call, the result follows its conclusion', () => {
  it('local found: the record, the outcome, history and permits, awaiting confirmation; the city is not asked', async () => {
    const source = fakeCitywide({})
    const { result, issued, outcomeItem, request } = await lookup(source, byId(LOCAL))
    expect(result.status === 'success' && result.match === 'single' && result.coverage).toBe('local-detail')
    expect(result.status === 'success' && result.requiresConfirmation).toBe(true)
    expect(issued.map((e) => e.type)).toEqual(['property-record', 'parcel-lookup-outcome', 'assessment-history', 'permits'])
    expect(outcomeItem!.data).toEqual({ sources: [{ source: 'local-extract', status: 'found', dataset: (await dataset()).ref }], conclusion: 'found' })
    expect(outcomeItem!.provenance.toolCallId).toBe(request.toolCallId)
    const record = issued[0]
    expect(record.type === 'property-record' && record.data.assessedTotal).toBe(1160100)
    expect(record.type === 'property-record' && record.data.valuationDate).toBe('2025-01-01')
    expect(record.scope).toEqual({ kind: 'parcel', parcelId: LOCAL, fiscalYear: 2026 })
    expect(source.asked).toEqual([])
    // Permit text from outside the city's control is wrapped as untrusted data; descriptions are not shipped.
    const permits = issued[3]
    if (permits.type !== 'permits') throw new Error('permits')
    for (const p of permits.data.permits) {
      expect(p.description).toBeNull()
      if (p.workType) expect(p.workType.untrusted).toBe(true)
    }
  })

  it('local absent, city absent: not-found, absent from the authoritative source, and the local miss is labelled', async () => {
    const { result, outcomeItem } = await lookup(city({ status: 'absent' }), byId(ELSEWHERE))
    expect(result).toEqual({ status: 'not-found', evidenceIds: [outcomeItem!.evidenceId] })
    expect(outcomeItem!.data.conclusion).toBe('absent-from-authoritative-source')
    expect(outcomeItem!.limitations).toContain('local-absence-not-citywide')
  })

  it('local absent, city found: success from the citywide record, which carries no sales', async () => {
    const { result, issued } = await lookup(city({ status: 'found', property: cityProperty(ELSEWHERE) }), byId(ELSEWHERE))
    expect(result.status === 'success' && result.match === 'single' && result.coverage).toBe('citywide-assessment')
    const record = issued.find((e) => e.type === 'property-record')!
    expect(record.limitations).toContain('citywide-record-no-sales')
    expect(record.type === 'property-record' && record.provenance.dataset).toMatchObject({ source: 'analyze-boston-ckan', resourceId: RESOURCE_2026.resourceId, hasSalePrices: false, fiscalYear: 2026 })
    expect(record.type === 'property-record' && record.data.grossTax).toBe(7937) // cents rounded to the dollar
    expect(issued.map((e) => e.type)).toEqual(['property-record', 'parcel-lookup-outcome'])
  })

  it.each([
    ['source-unreachable', 'source-unreachable', true],
    ['rate-limited', 'rate-limited', true],
    ['timeout', 'source-unreachable', true],
  ] as const)('local absent, city %s: unavailable (%s), and absence is not established', async (failure, reason, retryable) => {
    const { result, outcomeItem } = await lookup(city(new SourceFailure(failure)), byId(ELSEWHERE))
    expect(result).toEqual({ status: 'unavailable', reason, retryable, evidenceIds: [outcomeItem!.evidenceId] })
    expect(outcomeItem!.data.sources[1]).toEqual({ source: 'analyze-boston-ckan', status: 'unavailable', reason: failure })
    expect(outcomeItem!.data.conclusion).toBe('absence-not-established')
    expect(outcomeItem!.limitations).toEqual(expect.arrayContaining(['absence-not-established', 'local-absence-not-citywide']))
  })

  it('a truncated city answer establishes nothing', async () => {
    const { result, outcomeItem } = await lookup(city({ status: 'truncated' }), byId(ELSEWHERE))
    expect(result.status === 'unavailable' && [result.reason, result.retryable]).toEqual(['not-implemented', false])
    expect(outcomeItem!.data.sources[1]).toEqual({ source: 'analyze-boston-ckan', status: 'incomplete', reason: 'results-truncated' })
  })

  it('a condo main record the city cannot map returns an outcome, not an error', async () => {
    const { result, outcomeItem } = await lookup(city({ status: 'unsupported', why: 'unusable-record' }), byId(ELSEWHERE))
    expect(result.status).toBe('unavailable')
    expect(outcomeItem!.data.sources[1]).toEqual({ source: 'analyze-boston-ckan', status: 'incomplete', reason: 'unsupported-query' })
  })

  it('the city switched off: listed as not searched, never as absent', async () => {
    const { result, outcomeItem } = await lookup(null, byId(ELSEWHERE))
    expect(result.status === 'unavailable' && result.reason).toBe('not-implemented')
    expect(outcomeItem!.data.sources).toEqual([
      { source: 'local-extract', status: 'absent', dataset: (await dataset()).ref },
      { source: 'analyze-boston-ckan', status: 'not-searched', reason: 'disabled' },
    ])
  })

  it('FY2027 held by neither source: year-mismatch, with the years they do hold', async () => {
    const { result, outcomeItem } = await lookup(fakeCitywide({ resources: [RESOURCE_2026] }), byId(LOCAL), 2027)
    expect(result).toEqual({ status: 'year-mismatch', requestedFiscalYear: 2027, availableFiscalYears: [2026], evidenceIds: [outcomeItem!.evidenceId] })
    expect(outcomeItem!.data.sources).toEqual([
      { source: 'local-extract', status: 'year-unavailable', availableFiscalYears: [2026] },
      { source: 'analyze-boston-ckan', status: 'year-unavailable', availableFiscalYears: [2026] },
    ])
  })

  it('FY2027 locally missing, city unreachable: unavailable, never year-mismatch (f19)', async () => {
    const { result, outcomeItem } = await lookup(fakeCitywide({ resources: new SourceFailure('source-unreachable') }), byId(LOCAL), 2027)
    expect(result.status === 'unavailable' && result.reason).toBe('source-unreachable')
    expect(outcomeItem!.data.conclusion).toBe('absence-not-established')
  })

  it('FY2027 locally missing, city holds it: success from the FY2027 citywide table, never the FY2026 value', async () => {
    const source = fakeCitywide({ resources: [RESOURCE_2026, RESOURCE_2027], byParcelId: (r, pid) => ({ status: 'found', property: cityProperty(pid, r.fiscalYear, { tv: 1234500 }) }) })
    const { result, issued } = await lookup(source, byId(LOCAL), 2027)
    expect(result.status === 'success' && result.match === 'single' && result.coverage).toBe('citywide-assessment')
    const record = issued.find((e) => e.type === 'property-record')!
    expect(record.scope).toEqual({ kind: 'parcel', parcelId: LOCAL, fiscalYear: 2027 })
    expect(record.type === 'property-record' && [record.data.assessedTotal, record.data.valuationDate]).toEqual([1234500, '2026-01-01'])
    expect(source.asked).toEqual(['resources', `byParcelId:2027:${LOCAL}`])
  })

  it('every item is valid evidence, held frozen in the store, issued by this call', async () => {
    const { issued, ledger, request } = await lookup(city({ status: 'absent' }), byId(ELSEWHERE))
    for (const e of issued) {
      expect(safeParseContract('Evidence', e).ok).toBe(true)
      expect(ledger.view(INVESTIGATION as never).get(e.evidenceId)).toBe(e)
      expect(ledger.view(INVESTIGATION as never).issuedBy(e.evidenceId)).toBe(request.toolCallId)
    }
  })
})

describe('lookupParcel by address: whole-token matching, candidates until confirmed', () => {
  it('normalises suffixes and unit words, and matches whole tokens (docs/LEVEL_DONNA_AUDIT.md §6)', async () => {
    const { records } = await dataset()
    const count = (q: string) => matchAddresses(q, records).length
    expect(count('59 Brighton Avenue')).toBe(8)
    expect(count('59 brighton avenue unit 59-3')).toBe(1)
    expect(count('3 westford street')).toBe(2)
    expect(count('3 westford st')).toBe(2)
    expect(matchAddresses('3 westford st', records).map((r) => r.addr)).not.toContain('13 WESTFORD ST, ALLSTON')
    expect(addressTokens("3 Westford St., Apt #2")).toEqual(['3', 'WESTFORD', 'ST', '2'])
  })

  it('several matches are candidates, with no outcome and no values', async () => {
    const { result, issued } = await lookup(fakeCitywide({}), { by: 'address', text: '59 Brighton Avenue' })
    if (result.status !== 'success' || result.match !== 'candidates') throw new Error('expected candidates')
    expect(result.candidates).toHaveLength(8)
    expect(result.requiresConfirmation).toBe(true)
    expect(Object.keys(result.candidates[0]).sort()).toEqual(['address', 'parcelId', 'zip'])
    expect(issued).toEqual([])
  })

  it('one match is looked up by its id, with its outcome, still awaiting confirmation', async () => {
    const { result, outcomeItem } = await lookup(fakeCitywide({}), { by: 'address', text: '59 brighton avenue unit 59-3' })
    expect(result.status === 'success' && result.match).toBe('single')
    expect(outcomeItem!.data.conclusion).toBe('found')
  })

  it('citywide matches join the local ones, once each', async () => {
    const source = fakeCitywide({ search: () => [cityProperty('0303456000', 2026, { addr: '59 BRIGHTON AV, BOSTON' }), cityProperty('2200425000', 2026, { addr: '59 BRIGHTON AV 59-A, ALLSTON' })] })
    const { result } = await lookup(source, { by: 'address', text: '59 Brighton Avenue' })
    if (result.status !== 'success' || result.match !== 'candidates') throw new Error('expected candidates')
    const ids = result.candidates.map((c) => c.parcelId)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('0303456000')
  })

  it('nothing matched: the query is reported unusable, and nothing is said about any parcel', async () => {
    const { result, issued } = await lookup(fakeCitywide({}), { by: 'address', text: '1 Nowhere Plaza' })
    expect(result).toEqual({ status: 'invalid-input', code: 'invalid-schema', field: 'args.query.text' })
    expect(issued).toEqual([])
  })

  it('nothing matched locally and the city is down: a retryable source failure, not a miss', async () => {
    const { result } = await lookup(fakeCitywide({ resources: new SourceFailure('rate-limited') }), { by: 'address', text: '1 Nowhere Plaza' })
    expect(result).toEqual({ status: 'execution-error', code: 'rate-limited', retryable: true })
  })
})
