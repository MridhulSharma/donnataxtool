/**
 * The integrity checker against deliberately broken synthetic payloads. Each
 * case breaks one invariant and expects exactly that failure code; the
 * observations are shown never to fail anything.
 */
import { describe, expect, it } from 'vitest'
import { extractDataset } from '../lib/extract-core.mjs'
import { checkManifest, checkPayloads, isCalendarDate, sha256 } from '../lib/integrity.mjs'
import { makeDb, pid, tenParcels } from './synthetic.mjs'

function valid() {
  const db = makeDb({
    parcels: tenParcels(),
    sales: [
      { pid: pid(1), sale_date: '2024-03-01', sale_price: 690_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
      { pid: pid(2), sale_date: '2023-03-01', sale_price: 5_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
    ],
    permits: [{ parcel_id: pid(1), issued_date: '2022-01-01', worktype: 'ROOF', declared_valuation: 9000, sq_feet: null }],
  })
  return structuredClone(extractDataset(db).payloads)
}

const codes = (payloads) => checkPayloads(payloads).failures.map((f) => f.code)

describe('checkPayloads', () => {
  it('passes a valid extraction', () => {
    expect(checkPayloads(valid()).failures).toEqual([])
  })

  const cases = [
    ['parcels.duplicate-id', (d) => d['parcels.json'].parcels.push({ ...d['parcels.json'].parcels[0] })],
    ['parcels.id-format', (d) => (d['parcels.json'].parcels[0].p = '123')],
    ['parcels.la-not-integer', (d) => (d['parcels.json'].parcels[0].la = Number.NaN)],
    ['parcels.y-not-finite', (d) => (d['parcels.json'].parcels[0].y = Number.POSITIVE_INFINITY)],
    ['parcels.assessed-value', (d) => (d['parcels.json'].parcels[0].tv = 0)],
    ['parcels.missing-address', (d) => (d['parcels.json'].parcels[0].a = '')],
    ['parcels.record-shape', (d) => (d['parcels.json'].parcels[0].owner = 'anyone')],
    ['parcels.area-source', (d) => (d['parcels.json'].parcels[0].as = null)],
    ['parcels.zip-not-covered', (d) => (d['parcels.json'].parcels[0].z = '02135')],
    ['parcels.condition', (d) => (d['parcels.json'].parcels[0].cd = 'Average')],
    ['parcels.payload-shape', (d) => (d['parcels.json'].generated = '2026-01-01')],
    ['dataset.valuation-date', (d) => (d['parcels.json'].valuationDate = '2026-01-01')],
    ['dataset.sales-year-disagrees', (d) => (d['sales.json'].fy = 2025)],
    ['dataset.zips', (d) => (d['parcels.json'].zips = ['02134', '02134'])],
    ['sales.unknown-parcel', (d) => (d['sales.json'].sales[0].p = '9911111111')],
    ['sales.date', (d) => (d['sales.json'].sales[0].d = '2024-02-30')],
    ['sales.price', (d) => (d['sales.json'].sales[0].v = -1)],
    ['sales.missing-reason', (d) => (d['sales.json'].sales.find((s) => s.al === 0).n = null)],
    ['sales.reason-on-arms-length', (d) => (d['sales.json'].sales.find((s) => s.al === 1).n = 'x')],
    ['sales.duplicate', (d) => d['sales.json'].sales.push({ ...d['sales.json'].sales[0] })],
    ['sales.record-shape', (d) => (d['sales.json'].sales[0].grantor = 'anyone')],
    ['details.unknown-parcel', (d) => (d['details.json']['9911111111'] = { h: [], pm: [] })],
    ['details.missing-for-parcel', (d) => delete d['details.json'][pid(3)]],
    ['details.fiscal-year-value-disagrees', (d) => (d['details.json'][pid(3)].h[0][1] = 1)],
    ['details.history-after-fiscal-year', (d) => d['details.json'][pid(3)].h.unshift([2027, 1])],
    ['details.history-order', (d) => d['details.json'][pid(3)].h.reverse()],
    ['details.history-entry', (d) => d['details.json'][pid(3)].h.push([null, 5])],
    ['details.permit-shape', (d) => (d['details.json'][pid(1)].pm[0].x = 'kitchen')],
    ['details.permit-date', (d) => (d['details.json'][pid(1)].pm[0].d = '2022-13-01')],
  ]

  it.each(cases)('fails with %s', (code, breakIt) => {
    const d = valid()
    breakIt(d)
    expect(codes(d)).toContain(code)
  })

  it('keeps observations apart from failures', () => {
    const d = valid()
    d['parcels.json'].parcels[0].la = null
    d['parcels.json'].parcels[0].as = null
    const result = checkPayloads(d)
    expect(result.failures).toEqual([])
    expect(result.observations.parcelsWithoutFloorArea).toBe(1)
  })

  it('reports at most five examples per failure, with the full count', () => {
    const d = valid()
    for (const p of d['parcels.json'].parcels) p.cd = 'bad'
    const f = checkPayloads(d).failures.find((x) => x.code === 'parcels.condition')
    expect(f.count).toBe(10)
    expect(f.examples).toHaveLength(5)
  })

  it('stops at a payload of the wrong shape rather than reading into it', () => {
    expect(codes({ 'parcels.json': null, 'sales.json': {}, 'details.json': [] })).toEqual([
      'details.payload-shape',
      'parcels.payload-shape',
      'sales.payload-shape',
    ])
  })
})

describe('safe integers (B3)', () => {
  const MAX = Number.MAX_SAFE_INTEGER
  const fields = [
    ['parcels.assessed-value', (d, v) => { d['parcels.json'].parcels[0].tv = v; d['details.json'][pid(1)].h[0][1] = v }],
    ['parcels.la-not-integer', (d, v) => (d['parcels.json'].parcels[0].la = v)],
    ['parcels.gt-not-integer', (d, v) => (d['parcels.json'].parcels[0].gt = v)],
    ['parcels.lot-not-integer', (d, v) => (d['parcels.json'].parcels[0].lot = v)],
    ['sales.price', (d, v) => (d['sales.json'].sales[0].v = v)],
    ['details.history-entry', (d, v) => (d['details.json'][pid(3)].h[1][1] = v)],
    ['details.permit-number', (d, v) => (d['details.json'][pid(1)].pm[0].v = v)],
    ['details.permit-number', (d, v) => (d['details.json'][pid(1)].pm[0].s = v)],
  ]

  it.each(fields)('%s accepts 2^53 − 1', (code, set) => {
    const d = valid()
    set(d, MAX)
    expect(codes(d)).not.toContain(code)
  })

  it.each(fields.flatMap(([code, set]) => [
    [code, set, MAX + 1],
    [code, set, 1e20],
    [code, set, 1.5],
    [code, set, Number.NaN],
  ]))('%s rejects %#', (code, set, value) => {
    const d = valid()
    set(d, value)
    expect(codes(d)).toContain(code)
  })

  it('still applies each field’s own range: a zero assessment or price fails', () => {
    const d = valid()
    d['sales.json'].sales[0].v = 0
    expect(codes(d)).toContain('sales.price')
  })
})

describe('permit work types (D-04)', () => {
  it.each(['INTREN', 'ROOF', 'CHGOCC', 'FA', 'SOL'])('accepts the code %s', (w) => {
    const d = valid()
    d['details.json'][pid(1)].pm[0].w = w
    expect(codes(d)).not.toContain('details.permit-work-type')
  })

  it.each(['Kitchen remodel', 'PRIVATE-SENTINEL', 'roof', 'A', 'TOOLONGCODE1'])('rejects %s', (w) => {
    const d = valid()
    d['details.json'][pid(1)].pm[0].w = w
    expect(codes(d)).toContain('details.permit-work-type')
  })
})

describe('isCalendarDate', () => {
  it.each([
    ['2024-02-29', true],
    ['2023-02-29', false],
    ['2024-02-30', false],
    ['2024-13-01', false],
    ['2024-1-01', false],
    ['2024-01-01T00:00', false],
  ])('%s → %s', (s, ok) => expect(isCalendarDate(s)).toBe(ok))
})

describe('checkManifest', () => {
  const build = () => {
    const payloads = valid()
    const files = Object.fromEntries(Object.entries(payloads).map(([k, v]) => [k, JSON.stringify(v)]))
    const manifest = {
      artifacts: Object.entries(files).map(([name, bytes]) => ({
        name,
        sha256: sha256(bytes),
        bytes: Buffer.byteLength(bytes),
        records:
          name === 'parcels.json' ? 10 : name === 'sales.json' ? 2 : Object.keys(payloads[name]).length,
      })),
      coverage: { fiscalYear: 2026, valuationDate: '2025-01-01', zips: ['02134'] },
      quality: {
        extraction: {
          parcels: { written: 10 },
          sales: { written: 2 },
          history: {
            parcels: Object.keys(payloads['details.json']).length,
            written: Object.values(payloads['details.json']).reduce((t, e) => t + e.h.length, 0),
          },
          permits: {
            written: Object.values(payloads['details.json']).reduce((t, e) => t + e.pm.length, 0),
          },
        },
      },
    }
    return { payloads, files, manifest }
  }

  it('passes a manifest that describes its artifacts', () => {
    const { payloads, files, manifest } = build()
    expect(checkManifest(manifest, files, payloads)).toEqual([])
  })

  it('fails when an artifact changed after the manifest was written', () => {
    const { payloads, files, manifest } = build()
    files['sales.json'] = files['sales.json'].replace('690000', '690001')
    expect(checkManifest(manifest, files, payloads).map((f) => f.code)).toContain(
      'manifest.artifact-digest',
    )
  })

  it.each([
    ['manifest.history-count', (m) => (m.quality.extraction.history.written += 1)],
    ['manifest.permit-count', (m) => (m.quality.extraction.permits.written += 1)],
    ['manifest.detail-parcel-count', (m) => (m.quality.extraction.history.parcels -= 1)],
  ])('fails with %s when a total disagrees with the payload', (code, breakIt) => {
    const { payloads, files, manifest } = build()
    breakIt(manifest)
    expect(checkManifest(manifest, files, payloads).map((f) => f.code)).toEqual([code])
  })

  it('fails on a wrong record count, coverage year or missing artifact', () => {
    const { payloads, files, manifest } = build()
    manifest.artifacts[0].records = 11
    manifest.coverage.fiscalYear = 2025
    delete files['details.json']
    expect(checkManifest(manifest, files, payloads).map((f) => f.code)).toEqual([
      'manifest.artifact-missing',
      'manifest.coverage-year',
      'manifest.record-count',
    ])
  })
})
