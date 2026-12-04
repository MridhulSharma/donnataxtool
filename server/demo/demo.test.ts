/**
 * A-05s: the synthetic demonstration source, driven through the actual A-05
 * registry and adapters. Network access is stubbed to fail; every call counts.
 *
 * Analytical results are checked against the deterministic functions run on
 * the same synthetic rows, never against stored answers.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ParcelId, safeParseContract, type CaseState, type Evidence } from '../../shared/contracts'
import { assess as assessCore } from '../../src/lib/assess'
import { valueBySales as valueBySalesCore } from '../../src/lib/valuation'
import { createDonnaRegistry, loadLocalDataset, onceDataset, sequentialIds, type RegistryOutcome, type ToolRegistry } from '../registry'
import { equityData, valuationData } from '../registry/adapters/analysis'
import { constructDataset, DatasetIntegrityError } from '../registry/dataset'
import { call, caseState } from '../registry/testkit'
import {
  createDemoRegistry,
  DEMO_DATASET_VERSION,
  DEMO_PARCELS,
  DemoModeRequired,
  demoPayloads,
  syntheticDemoDataset,
} from '.'

const CURRENT = '2026-12-02' // FY2027's deadline (2027-02-01) has not passed
const HISTORICAL = '2027-03-01' // it has
const DEMO = syntheticDemoDataset()
const REF = DEMO.ref

let fetches = 0
beforeEach(() => {
  fetches = 0
  vi.stubGlobal('fetch', () => {
    fetches++
    throw new Error('network access is not allowed in the demo')
  })
})
afterEach(() => {
  expect(fetches).toBe(0)
  vi.unstubAllGlobals()
})

const registry = () => createDemoRegistry({ mode: 'synthetic-demo', ids: sequentialIds('demo') })

function confirmed(parcelId: string, patch: Record<string, unknown> = {}): CaseState {
  return caseState({
    requestedFiscalYear: 2027,
    analysisMode: 'current-year',
    asOf: CURRENT,
    parcel: { status: 'confirmed', parcelId, confirmedOn: CURRENT },
    dataset: REF,
    ...patch,
  })
}
const collecting = (patch: Record<string, unknown> = {}) =>
  caseState({ requestedFiscalYear: 2027, analysisMode: 'current-year', asOf: CURRENT, status: 'collecting', parcel: { status: 'none' }, dataset: null, ...patch })

/** Every result and item contract-valid; every item resting on data labelled synthetic; nothing real. */
function checked(o: RegistryOutcome, synthetic = true): Extract<RegistryOutcome, { kind: 'result' }> {
  if (o.kind !== 'result') throw new Error(`refused: ${o.code}`)
  expect(safeParseContract('ToolResult', o.result).ok).toBe(true)
  for (const e of o.issued) {
    expect(safeParseContract('Evidence', e).ok).toBe(true)
    const text = JSON.stringify(e)
    if (synthetic) expect(text).not.toMatch(/"source":"(local-extract|analyze-boston-ckan)","datasetVersion"/)
    if (text.includes('"source":"synthetic-fixture"')) expect(e.limitations).toContain('synthetic-data')
  }
  // Evidence carried in the result is exactly what was issued, labels included.
  if (o.result.result.status === 'success' && 'evidence' in o.result.result) {
    for (const e of o.result.result.evidence) expect(o.issued.find((i) => i.evidenceId === e.evidenceId)).toEqual(e)
  }
  return o
}

const only = <T extends Evidence['type']>(o: Extract<RegistryOutcome, { kind: 'result' }>, type: T) => {
  const found = o.issued.filter((e) => e.type === type)
  expect(found).toHaveLength(1)
  return found[0] as Extract<Evidence, { type: T }>
}

async function run(r: ToolRegistry, tool: string, parcelId: string, state = confirmed(parcelId)) {
  return checked(await r.execute(call(tool, { parcelId, fiscalYear: 2027 }), state))
}

/* ------------------------------------------------------------------ */

describe('the dataset', () => {
  it('is synthetic, FY2027, and explicitly versioned', () => {
    expect(REF).toEqual({ source: 'synthetic-fixture', datasetVersion: DEMO_DATASET_VERSION, fiscalYear: 2027, valuationDate: '2026-01-01', hasSalePrices: true })
    expect(DEMO_DATASET_VERSION).toBe('synthetic.demo.fy2027.v1')
    const counts = [DEMO.records.length, [...DEMO.salesByPid.values()].flat().length, DEMO.records.filter((p) => DEMO.detail(p.pid)).length]
    expect(counts).toEqual([20, 10, 2])
  })

  it('every identifier is contract-valid and plainly fictional', () => {
    for (const p of DEMO.records) {
      expect(ParcelId.safeParse(p.pid).success).toBe(true)
      expect(p.pid.startsWith('99')).toBe(true)
      expect(p.addr).toMatch(/\(DEMO\)$/)
      expect(p.zip).toBe('00000')
      expect(p.fy).toBe(2027)
    }
    expect(ParcelId.safeParse(DEMO_PARCELS.unknown).success).toBe(true)
    expect(DEMO.byPid.has(DEMO_PARCELS.unknown)).toBe(false)
  })

  it('shares no parcel id or address with the real extract', async () => {
    const real = await loadLocalDataset()
    const addresses = new Set(real.records.map((p) => p.addr.toUpperCase()))
    for (const p of DEMO.records) {
      expect(real.byPid.has(p.pid)).toBe(false)
      expect(addresses.has(p.addr.toUpperCase())).toBe(false)
    }
  })

  it('is frozen all the way down, and its indices cannot be changed', () => {
    const attempt = (f: () => unknown) => {
      try {
        f()
      } catch {
        /* a frozen object throws in strict mode */
      }
    }
    const before = JSON.stringify({ ref: DEMO.ref, records: DEMO.records, sales: [...DEMO.salesByPid], detail: DEMO.detail(DEMO_PARCELS.aboveRange) })
    attempt(() => ((DEMO.ref as { datasetVersion: string }).datasetVersion = 'local-extract.fy2027.r1.forged'))
    attempt(() => ((DEMO.ref as { source: string }).source = 'local-extract'))
    attempt(() => ((DEMO.records[0] as { tv: number }).tv = 1))
    attempt(() => (DEMO.records as unknown[]).push({}))
    attempt(() => (DEMO.salesByPid as unknown as Map<string, unknown>).set?.('x', []))
    attempt(() => ((DEMO.salesByPid.get('9900010001') as unknown as { price: number }[])[0].price = 1))
    attempt(() => DEMO.detail(DEMO_PARCELS.aboveRange)!.h.splice(0))
    expect(JSON.stringify({ ref: DEMO.ref, records: DEMO.records, sales: [...DEMO.salesByPid], detail: DEMO.detail(DEMO_PARCELS.aboveRange) })).toBe(before)
    expect(Object.isFrozen(DEMO) && Object.isFrozen(DEMO.ref) && Object.isFrozen(DEMO.records[0])).toBe(true)
  })

  it('payloads are fresh copies: changing one changes no dataset', () => {
    const p = demoPayloads()
    ;(p.parcels.parcels[0] as { tv: number }).tv = 1
    expect(syntheticDemoDataset().records[0].tv).toBe(610000)
  })

  it('goes through the same payload validation as the extract', () => {
    const p = demoPayloads()
    ;(p.parcels.parcels[0] as Record<string, unknown>).owner = 'NOBODY'
    const build = () =>
      constructDataset({ coverage: { fiscalYear: 2027, valuationDate: '2026-01-01', zips: ['00000'] }, payloads: p, ref: () => REF, identity: DEMO.identity })
    expect(build).toThrow(DatasetIntegrityError)
    expect(() => constructDataset({ coverage: { fiscalYear: 2027, valuationDate: '2026-01-01', zips: ['00000'] }, payloads: demoPayloads(), ref: () => ({ ...REF, fiscalYear: 2026, valuationDate: '2025-01-01' }) as never, identity: DEMO.identity })).toThrow(DatasetIntegrityError)
  })
})

/* ------------------------------------------------------------------ */

describe('demonstration scenarios', () => {
  it('1. lookup finds a synthetic parcel; the city is not searched', async () => {
    const o = checked(await registry().execute(call('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: DEMO_PARCELS.aboveRange } }), collecting()))
    expect(o.result.result).toMatchObject({ status: 'success', match: 'single', coverage: 'local-detail', requiresConfirmation: true })
    const record = only(o, 'property-record')
    expect(record.provenance).toEqual({ kind: 'public-record', dataset: REF })
    expect(record.limitations).toContain('synthetic-data')
    expect(record.data.assessedTotal).toBe(960000)
    const outcome = only(o, 'parcel-lookup-outcome')
    expect(outcome.data.conclusion).toBe('found')
    // Found in hand, so the city is never asked (as A-05 fixture f01 records it).
    expect(outcome.data.sources).toEqual([{ source: 'local-extract', status: 'found', dataset: REF }])
    expect(outcome.limitations).toContain('synthetic-data')
  })

  const valuation = (pid: string) => {
    const subject = DEMO.byPid.get(pid)!
    return valueBySalesCore({ subject, pool: DEMO.records, salesByPid: DEMO.salesByPid, valuationDate: DEMO.valuationDate, fiscalYear: DEMO.fiscalYear })
  }

  it('2. assessed above the estimated sales range', async () => {
    const item = only(await run(registry(), 'valueBySales', DEMO_PARCELS.aboveRange), 'sales-valuation')
    expect(item.data).toEqual(valuationData(valuation(DEMO_PARCELS.aboveRange)))
    expect(item.data).toMatchObject({ status: 'valued', position: 'above-range', assessedValue: 960000, method: 'unadjusted', comparableCount: 7 })
    expect(item.limitations).toEqual(['estimate-not-appraisal', 'range-not-point-value', 'unadjusted-comparison', 'synthetic-data'])
    expect(item.provenance).toMatchObject({ kind: 'deterministic-calculation', calculation: 'valuation.valueBySales', dataset: REF })
  })

  it('3. assessed within the estimated sales range', async () => {
    const item = only(await run(registry(), 'valueBySales', DEMO_PARCELS.withinRange), 'sales-valuation')
    expect(item.data).toEqual(valuationData(valuation(DEMO_PARCELS.withinRange)))
    expect(item.data).toMatchObject({ status: 'valued', position: 'within-range', assessedValue: 684000 })
  })

  it('4. too few sales: the valuation abstains', async () => {
    const o = await run(registry(), 'valueBySales', DEMO_PARCELS.fewSales)
    expect(o.result.result).toMatchObject({ status: 'insufficient-evidence', reason: 'too-few-comparables', found: 1, needed: 3 })
    const item = only(o, 'sales-valuation')
    expect(item.data).toEqual(valuationData(valuation(DEMO_PARCELS.fewSales)))
    expect(item.data).toMatchObject({ status: 'insufficient-sales', found: 1, minimumRequired: 3 })
    expect(item.limitations).toContain('synthetic-data')
  })

  it('5. equity comparison scored', async () => {
    const item = only(await run(registry(), 'assess', DEMO_PARCELS.aboveRange), 'equity-comparison')
    const subject = DEMO.byPid.get(DEMO_PARCELS.aboveRange)!
    expect(item.data).toEqual(equityData(assessCore(subject, DEMO.records, { poolComplete: true })))
    expect(item.data).toMatchObject({ status: 'scored', comparableCount: 13, outOfLine: true, classWidened: false })
    expect(item.limitations).toEqual(['equity-not-overvaluation', 'disproportionate-high-legal-bar', 'synthetic-data'])
  })

  it('6. equity abstains without a floor area', async () => {
    const o = await run(registry(), 'assess', DEMO_PARCELS.noFloorArea)
    expect(o.result.result).toMatchObject({ status: 'insufficient-evidence', reason: 'no-floor-area', found: null, needed: null })
    expect(only(o, 'equity-comparison').data).toMatchObject({ status: 'insufficient-data', reason: 'no-floor-area' })
  })

  it('7. record discrepancies are questions for the assessors', async () => {
    const item = only(await run(registry(), 'checkRecord', DEMO_PARCELS.aboveRange), 'record-checks')
    expect(item.data.checks.map((c) => c.checkId)).toEqual(['condition', 'remodel', 'permit-remodel', 'no-residential-exemption'])
    expect(item.limitations).toEqual(['record-check-is-question', 'synthetic-data'])
  })

  it('8. exemption leads, never an eligibility decision', async () => {
    const item = only(await run(registry(), 'exemptionLeads', DEMO_PARCELS.aboveRange), 'exemption-leads')
    expect(item.data.eligibilityDetermined).toBe(false)
    expect(item.data.leads[0]).toEqual({ leadId: 'residential', status: 'missing', basis: 'record' })
    expect(item.limitations).toEqual(['lead-not-eligibility', 'eligibility-rules-change', 'synthetic-data'])
  })

  it('9. an unknown parcel: absence is not established, and nothing is fetched', async () => {
    const o = checked(await registry().execute(call('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: DEMO_PARCELS.unknown } }), collecting()))
    expect(o.result.result).toMatchObject({ status: 'unavailable', reason: 'not-implemented', retryable: false })
    const outcome = only(o, 'parcel-lookup-outcome')
    expect(outcome.data.conclusion).toBe('absence-not-established')
    expect(outcome.data.sources[1]).toEqual({ source: 'analyze-boston-ckan', status: 'not-searched', reason: 'disabled' })
    expect(outcome.limitations).toEqual(['local-absence-not-citywide', 'absence-not-established', 'synthetic-data'])
  })
})

describe('reference dates and filing status', () => {
  const deadline = async (state: CaseState) => {
    const o = checked(await registry().execute(call('nextFilingDeadline', {}), state))
    return only(o, 'filing-deadline')
  }

  it('on 2026-12-02 FY2027 is current-year: its deadline, 2027-02-01, is upcoming', async () => {
    const item = await deadline(confirmed(DEMO_PARCELS.aboveRange))
    expect(item.scope).toEqual({ kind: 'fiscal-year', fiscalYear: 2027 })
    expect(item.data).toMatchObject({ deadline: '2027-02-01', timing: 'upcoming', computedFrom: CURRENT })
    // A legal calculation, not synthetic data: it is not labelled as such.
    expect(item.limitations).not.toContain('synthetic-data')
  })

  it('on 2027-03-01 FY2027 is historical: the next deadline belongs to FY2028', async () => {
    const item = await deadline(confirmed(DEMO_PARCELS.aboveRange, { asOf: HISTORICAL, analysisMode: 'historical', parcel: { status: 'confirmed', parcelId: DEMO_PARCELS.aboveRange, confirmedOn: HISTORICAL } }))
    expect(item.scope).toEqual({ kind: 'fiscal-year', fiscalYear: 2028 })
    expect(item.data).toMatchObject({ deadline: '2028-02-01', timing: 'upcoming' })
  })
})

/* ------------------------------------------------------------------ */

describe('isolation', () => {
  it('document tools still refuse synthetic evidence', async () => {
    const r = registry()
    const lookup = checked(await r.execute(call('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: DEMO_PARCELS.aboveRange } }), confirmed(DEMO_PARCELS.aboveRange)))
    const record = only(lookup, 'property-record')
    for (const tool of ['buildCaseSummary', 'buildEvidencePacket']) {
      const o = checked(await r.execute(call(tool, { parcelId: DEMO_PARCELS.aboveRange, fiscalYear: 2027, evidenceIds: [record.evidenceId] }), confirmed(DEMO_PARCELS.aboveRange)))
      expect(o.result.result).toEqual({ status: 'invalid-input', code: 'tool-not-permitted', field: 'args.evidenceIds.0' })
      expect(o.issued).toEqual([])
    }
  })

  const REAL_REF = { source: 'local-extract', datasetVersion: 'local-extract.fy2027.r1.000000000000', fiscalYear: 2027, valuationDate: '2026-01-01', generatedOn: '2026-11-15', zips: ['02134'], hasSalePrices: true }
  const CITY_REF = { source: 'analyze-boston-ckan', datasetVersion: 'analyze-boston-ckan.fy2027.abcd0000-0000-4000-8000-000000000001', fiscalYear: 2027, valuationDate: '2026-01-01', resourceId: 'abcd0000-0000-4000-8000-000000000001', hasSalePrices: false }

  it.each([
    ['a case on the local extract', REAL_REF],
    ['a case on the citywide records', CITY_REF],
    ['a case on another synthetic version', { ...REF, datasetVersion: 'synthetic.demo.fy2027.v0' }],
  ])('the demo registry refuses %s', async (_label, dataset) => {
    const o = checked(await registry().execute(call('valueBySales', { parcelId: DEMO_PARCELS.aboveRange, fiscalYear: 2027 }), confirmed(DEMO_PARCELS.aboveRange, { dataset })))
    expect(o.result.result).toEqual({ status: 'execution-error', code: 'source-unavailable', retryable: false })
    expect(o.issued).toEqual([])
  })

  it('the real registry refuses a synthetic case, and still issues local-extract evidence', async () => {
    const real = createDonnaRegistry({ ids: sequentialIds('real'), citywide: null, dataset: onceDataset() })
    const fy2026Synthetic = { source: 'synthetic-fixture', datasetVersion: 'synthetic.demo.fy2026.v1', fiscalYear: 2026, valuationDate: '2025-01-01', hasSalePrices: true }
    const local = (await loadLocalDataset()).records[0]
    const state = caseState({ status: 'collecting', parcel: { status: 'none' }, dataset: fy2026Synthetic })
    const refused = checked(await real.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: local.pid } }), state), false)
    expect(refused.result.result).toEqual({ status: 'execution-error', code: 'source-unavailable', retryable: false })
    const ok = checked(await real.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: local.pid } }), caseState({ status: 'collecting', parcel: { status: 'none' } })), false)
    const record = only(ok, 'property-record')
    expect(record.provenance).toMatchObject({ dataset: { source: 'local-extract' } })
    expect(record.limitations).not.toContain('synthetic-data')
  })

  it('requires explicit synthetic-demo mode', () => {
    expect(() => createDemoRegistry({} as never)).toThrow(DemoModeRequired)
    expect(() => createDemoRegistry({ mode: 'production' } as never)).toThrow(DemoModeRequired)
  })

  it('the real loader still produces only local-extract provenance', async () => {
    expect((await loadLocalDataset()).ref.source).toBe('local-extract')
  })

  it('only explicit composition entry points import the demo, and browser code imports nothing from server/', () => {
    const files = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) files(p, out)
        else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) out.push(p)
      }
      return out
    }
    expect(files('src').filter((f) => /from\s+['"][^'"]*\/server\//.test(readFileSync(f, 'utf8')))).toEqual([])
    expect(files('server').filter((f) => !f.startsWith(join('server', 'demo')) && !f.endsWith('.test.ts') && ![join('server', 'bootstrap.ts'), join('server', 'main.ts')].includes(f) && /from\s+['"][^'"]*demo['"/]/.test(readFileSync(f, 'utf8')))).toEqual([])
  })
})
