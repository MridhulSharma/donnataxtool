/**
 * The extraction against synthetic databases: eligibility (D-02), permit
 * privacy (D-04), per-parcel fiscal year (D-05), determinism, and that the
 * existing sale screen is unchanged (new screens belong to A-04).
 */
import { describe, expect, it } from 'vitest'
import {
  ExtractionError,
  RULES,
  RULES_VERSION,
  extractDataset,
  screenSale,
  sourceQuality,
} from '../lib/extract-core.mjs'
import { checkPayloads } from '../lib/integrity.mjs'
import { serialize } from '../lib/provenance.mjs'
import { SENTINEL, makeDb, parcel, pid, tenParcels } from './synthetic.mjs'

const bytesOf = (out) =>
  Object.fromEntries(Object.entries(out.payloads).map(([k, v]) => [k, serialize(v)]))

describe('D-02: parcel eligibility', () => {
  it('extracts only parcels with a positive assessed value, and counts the rest by class', () => {
    const db = makeDb({
      parcels: [
        ...tenParcels(),
        parcel(20, { lu: 'CM', total_value: 0 }),
        parcel(21, { lu: 'CM', total_value: 0 }),
        parcel(22, { lu: 'E', total_value: null }),
        parcel(23, { lu: 'R2', total_value: -5 }),
      ],
    })
    const out = extractDataset(db)
    const pids = out.payloads['parcels.json'].parcels.map((p) => p.p)
    expect(pids).toHaveLength(10)
    expect(pids).not.toContain(pid(20))
    expect(out.counts.parcels).toMatchObject({
      inSource: 14,
      notPositiveAssessment: 4,
      notPositiveAssessmentByLandUse: { CM: 2, E: 1, R2: 1 },
      eligible: 10,
      written: 10,
    })
  })

  it('records the eligibility rule it applies', () => {
    expect(RULES.parcelEligibility).toBe('total_value > 0 and an address')
    expect(RULES_VERSION).toBe(1)
  })
})

describe('D-05: per-parcel fiscal year', () => {
  it('withholds a parcel whose value is an earlier year’s, and says why', () => {
    const parcels = tenParcels()
    parcels[3] = parcel(4, { total_value: 630_000 }) // = 0.9 × 700,000, the FY2025 value
    const history = parcels.flatMap((p) => [
      { pid: p.pid, fiscal_year: 2026, assessed_value: 700_000 },
      { pid: p.pid, fiscal_year: 2025, assessed_value: 630_000 },
    ])
    const out = extractDataset(makeDb({ parcels, history }))
    expect(out.payloads['parcels.json'].parcels.map((p) => p.p)).not.toContain(pid(4))
    expect(out.counts.parcels.withheldForFiscalYear).toEqual({
      'no-history-for-year': 0,
      'value-matches-earlier-year': 1,
      'value-differs-from-year': 0,
    })
    expect(out.payloads['details.json'][pid(4)]).toBeUndefined()
  })

  it('withholds a parcel with no history row for the year, or a value matching no year', () => {
    const parcels = [...tenParcels(), ...Array.from({ length: 10 }, (_, i) => parcel(30 + i))]
    const history = parcels
      .filter((p) => p.pid !== pid(30))
      .map((p) => ({
        pid: p.pid,
        fiscal_year: 2026,
        assessed_value: p.pid === pid(31) ? 1_234_567 : p.total_value,
      }))
    const out = extractDataset(makeDb({ parcels, history }))
    expect(out.counts.parcels.withheldForFiscalYear).toEqual({
      'no-history-for-year': 1,
      'value-matches-earlier-year': 0,
      'value-differs-from-year': 1,
    })
    expect(out.counts.parcels.written).toBe(18)
    expect(out.counts.parcels.fiscalYearAgreement).toBe(0.9)
  })

  it('drops the sales of a withheld parcel with it, counted', () => {
    const parcels = tenParcels()
    const history = parcels.map((p) => ({
      pid: p.pid,
      fiscal_year: 2026,
      assessed_value: p.pid === pid(1) ? 1 : p.total_value,
    }))
    const sales = [
      { pid: pid(1), sale_date: '2024-05-01', sale_price: 650_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
      { pid: pid(2), sale_date: '2024-05-01', sale_price: 650_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
    ]
    const out = extractDataset(makeDb({ parcels, history, sales }))
    expect(out.payloads['sales.json'].sales.map((s) => s.p)).toEqual([pid(2)])
    expect(out.counts.sales.parcelNotExtractedOrFieldMissing).toBe(1)
  })

  it('refuses when fewer than 90% of parcels are the fiscal year’s values (mixed years)', () => {
    const parcels = tenParcels()
    // FY2026 rows exist for every parcel, but two parcels still carry FY2025 values.
    const history = parcels.flatMap((p, i) => [
      { pid: p.pid, fiscal_year: 2026, assessed_value: i < 2 ? 800_000 : p.total_value },
      { pid: p.pid, fiscal_year: 2025, assessed_value: 700_000 },
    ])
    expect(() => extractDataset(makeDb({ parcels, history }))).toThrow(/only 80\.0% of parcels/)
  })

  it('refuses when the newest year is only partly published', () => {
    const parcels = tenParcels()
    const history = parcels.flatMap((p) => [
      { pid: p.pid, fiscal_year: 2026, assessed_value: p.total_value },
      { pid: p.pid, fiscal_year: 2027, assessed_value: 750_000 },
    ])
    expect(() => extractDataset(makeDb({ parcels, history }))).toThrow(ExtractionError)
  })

  it('refuses when history carries no fiscal year at all', () => {
    expect(() => extractDataset(makeDb({ parcels: tenParcels(), history: [] }))).toThrow(
      /carries no fiscal year/,
    )
  })

  it('refuses when a history row has no fiscal year', () => {
    const parcels = tenParcels()
    const history = [
      ...parcels.map((p) => ({ pid: p.pid, fiscal_year: 2026, assessed_value: p.total_value })),
      { pid: pid(1), fiscal_year: null, assessed_value: 500_000 },
    ]
    expect(() => extractDataset(makeDb({ parcels, history }))).toThrow(/with no fiscal year/)
  })

  it('refuses when a parcel-year is recorded twice', () => {
    const parcels = tenParcels()
    const history = [
      ...parcels.map((p) => ({ pid: p.pid, fiscal_year: 2026, assessed_value: p.total_value })),
      { pid: pid(1), fiscal_year: 2026, assessed_value: 1 },
    ]
    expect(() => extractDataset(makeDb({ parcels, history }))).toThrow(/more than once/)
  })

  it('labels the payloads with the year read, and its January 1 valuation date', () => {
    const out = extractDataset(makeDb({ parcels: tenParcels() }))
    expect(out.payloads['parcels.json']).toMatchObject({ fy: 2026, valuationDate: '2025-01-01' })
    expect(out.payloads['sales.json']).toMatchObject({ fy: 2026, valuationDate: '2025-01-01' })
    expect(out.payloads['details.json'][pid(1)].h[0]).toEqual([2026, 700_000])
  })
})

describe('D-04: permit privacy', () => {
  const permits = [
    {
      parcel_id: pid(1),
      issued_date: '2023-06-01 00:00:00',
      worktype: 'INTREN',
      permittypedescr: `Short Form Bldg Permit ${SENTINEL}`,
      description: `Kitchen for ${SENTINEL} call 617-555-0100`,
      comments: `${SENTINEL} comments`,
      applicant: `${SENTINEL} applicant`,
      declared_valuation: 60_000,
      sq_feet: 200,
    },
  ]

  it('extracts only the structured permit fields', () => {
    const out = extractDataset(makeDb({ parcels: tenParcels(), permits }))
    expect(out.payloads['details.json'][pid(1)].pm).toEqual([
      { d: '2023-06-01', w: 'INTREN', v: 60_000, s: 200 },
    ])
  })

  it('never lets description, comment, applicant or permit-type text into any payload', () => {
    const out = extractDataset(makeDb({ parcels: tenParcels(), permits }))
    for (const bytes of Object.values(bytesOf(out))) expect(bytes).not.toContain(SENTINEL)
    expect(JSON.stringify(out.counts)).not.toContain(SENTINEL)
  })

  it('keeps the permit window and per-parcel cap', () => {
    const permit = (issued_date) => ({
      parcel_id: pid(1),
      issued_date,
      worktype: 'GAS',
      declared_valuation: 1000,
      sq_feet: null,
    })
    // Fourteen in the window (it opens 2018-01-01, FY2026 − 8), one before it.
    const inWindow = Array.from({ length: 14 }, (_, i) =>
      permit(`${2022 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`),
    )
    const out = extractDataset(makeDb({ parcels: tenParcels(), permits: [...inWindow, permit('2017-12-31')] }))
    const pm = out.payloads['details.json'][pid(1)].pm
    expect(pm).toHaveLength(RULES.permitsPerParcel)
    expect(pm[0].d).toBe('2023-02-01')
    expect(pm.at(-1).d).toBe('2022-03-01')
    expect(out.counts.permits).toEqual({ written: 12, beyondCap: 2 })
  })
})

describe('the existing sale screen is unchanged by A-02', () => {
  const base = { sale_price: 500_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 }
  it.each([
    [{ sale_price: 10_000 }, false, 'Nominal transfer, not a market sale'],
    [{ sale_price: 10_001 }, true, null],
    [{ doc_type: 'FORCLOSURE DEED' }, false, 'Foreclosure deed'],
    [{ doc_type: 'MASTER DEED' }, false, 'Master deed creating a condominium'],
    [{ doc_type: 'CONFIRMATORY DEED' }, false, 'Confirmatory deed correcting an earlier one'],
    [{ confidence: 'low' }, false, 'Source does not confirm the price'],
    [{ rank_keep: 0 }, false, 'Superseded by another record of the same transfer'],
    [{ sale_price: 25_000_000 }, true, null],
  ])('%o', (change, armsLength, note) => {
    expect(screenSale({ ...base, ...change })).toEqual({ armsLength, note })
  })
})

describe('determinism', () => {
  const content = () => ({
    parcels: tenParcels(),
    sales: [
      { pid: pid(2), sale_date: '2024-01-02', sale_price: 690_000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
      { pid: pid(2), sale_date: '2024-01-02', sale_price: 690_000, doc_type: 'DEED', confidence: 'medium', rank_keep: 1 },
      { pid: pid(3), sale_date: '2020-07-01', sale_price: 100, doc_type: 'DEED', confidence: 'high', rank_keep: 1 },
    ],
    permits: [{ parcel_id: pid(5), issued_date: '2022-02-02', worktype: 'ROOF', declared_valuation: 9000, sq_feet: null }],
  })

  it('extracting the same content twice gives identical bytes', () => {
    const a = bytesOf(extractDataset(makeDb(content())))
    const b = bytesOf(extractDataset(makeDb(content())))
    expect(a).toEqual(b)
  })

  it('writes no timestamp into any payload', () => {
    const out = extractDataset(makeDb(content()))
    expect(Object.keys(out.payloads['parcels.json'])).toEqual(['fy', 'valuationDate', 'zips', 'luDesc', 'parcels'])
    expect(serialize(out.payloads['parcels.json'])).not.toMatch(/generated|T\d\d:\d\d/)
  })

  it('passes every integrity check, and counts the duplicate it removed', () => {
    const out = extractDataset(makeDb(content()))
    expect(checkPayloads(out.payloads).failures).toEqual([])
    expect(out.counts.sales).toMatchObject({ read: 3, duplicate: 1, written: 2, armsLength: 1 })
  })
})

describe('source quality', () => {
  it('counts the source without rejecting anything', () => {
    const db = makeDb({
      parcels: [...tenParcels(), parcel(20, { lu: 'CM', total_value: 0, living_area: null })],
      sales: [{ pid: null, sale_date: '2024-02-30', sale_price: 5000, doc_type: 'DEED', confidence: 'high', rank_keep: 1 }],
      permits: [{ parcel_id: '9999999999', issued_date: '2024-01-01' }],
    })
    const q = sourceQuality(db)
    expect(q.tables).toEqual({ assessment_history: 20, parcel: 11, permit: 1, sale: 1 })
    expect(q.checks).toMatchObject({
      unlinkedSales: 1,
      invalidSaleDates: 1,
      nominalSales: 1,
      parcelsMissingLivingArea: 1,
      unmatchedPermits: 1,
      duplicateParcelIds: 0,
    })
    // Level's price-per-square-foot screen is deliberately not reproduced here (A-04).
    expect(Object.keys(q.checks).join()).not.toMatch(/sqft|perSquare/i)
  })
})
