/**
 * A small, entirely fictional dataset for the assisted-mode demonstration.
 *
 * Nothing here comes from the property extract, the source database or any
 * real record. Every parcel, address, value, sale, assessment history and
 * permit was written by hand for this file. It is built through the same
 * validation and immutable indexing as the real extract (`constructDataset`),
 * and its reference is `synthetic-fixture`, so every evidence item resting on
 * it carries the `synthetic-data` limitation.
 *
 * Fictional by construction, not by geography alone:
 *   - parcel ids are `99` + eight digits (Boston wards run 01–22);
 *   - addresses are on streets named Fictional, Sample, Example and Demo, each
 *     marked "(DEMO)";
 *   - the ZIP is 00000, which is not issued;
 *   - coordinates are in open water in Massachusetts Bay.
 *
 * FY2027: valued as of 2026-01-01, sales in the 24 months before.
 * The analyses are run by the registry on these rows; no answer is stored here.
 */
import { createHash } from 'node:crypto'
import { valuationDateOf } from '../../shared/contracts'
import { constructDataset, type DatasetOf, type SyntheticDatasetRef } from '../registry/dataset'

export const DEMO_FISCAL_YEAR = 2027
export const DEMO_VALUATION_DATE = valuationDateOf(DEMO_FISCAL_YEAR)
export const DEMO_DATASET_VERSION = 'synthetic.demo.fy2027.v1'
export const DEMO_ZIP = '00000'

/** The demonstration parcels and what each one shows. */
export const DEMO_PARCELS = Object.freeze({
  /** Assessed above the sales range; record questions; residential-exemption lead; equity compared. */
  aboveRange: '9900010101',
  /** Assessed within the sales range. */
  withinRange: '9900010102',
  /** No floor area on file: equity abstains (no-floor-area). */
  noFloorArea: '9900010103',
  /** A condominium with one comparable sale: the sales valuation abstains. */
  fewSales: '9900020101',
  /** Not in the dataset: absence is not established (the citywide source is off). */
  unknown: '9900099999',
} as const)

const BASE = { lat: 42.33, lon: -70.8 } // open water, Massachusetts Bay
const at = (dLat: number, dLon: number) => ({ y: +(BASE.lat + dLat).toFixed(5), x: +(BASE.lon + dLon).toFixed(5) })

type Row = Record<string, unknown>
const house = (p: string, a: string, la: number | null, yr: number, tv: number, where: { y: number; x: number }, extra: Row = {}): Row => ({
  p, a, z: DEMO_ZIP, la, as: la === null ? null : 0, yr, lv: null, bv: null, tv, gt: null, ex: null, lu: 'R1',
  lot: 4000, cd: 'A', rm: null, bd: 3, bt: 1.5, u: 1, ...where, oo: null, ...extra,
})
const condo = (p: string, a: string, la: number, yr: number, tv: number, where: { y: number; x: number }): Row => ({
  p, a, z: DEMO_ZIP, la, as: 0, yr, lv: null, bv: null, tv, gt: null, ex: null, lu: 'CD',
  lot: null, cd: 'A', rm: null, bd: 2, bt: 1, u: 1, ...where, oo: null,
})

const PARCELS = [
  // Single-family homes on Fictional Way and Sample Lane (DEMO): the comparison pool.
  house('9900010001', '1 FICTIONAL WAY (DEMO)', 1500, 1922, 610000, at(0.001, 0.001)),
  house('9900010002', '3 FICTIONAL WAY (DEMO)', 1560, 1926, 630000, at(0.0015, 0.002)),
  house('9900010003', '5 FICTIONAL WAY (DEMO)', 1620, 1924, 650000, at(0.002, 0.003)),
  house('9900010004', '7 FICTIONAL WAY (DEMO)', 1680, 1928, 670000, at(-0.001, 0.001)),
  house('9900010005', '9 FICTIONAL WAY (DEMO)', 1740, 1920, 690000, at(-0.0015, 0.002)),
  house('9900010006', '2 SAMPLE LANE (DEMO)', 1800, 1930, 710000, at(-0.002, -0.001)),
  house('9900010007', '4 SAMPLE LANE (DEMO)', 1550, 1925, 625000, at(0.001, -0.002)),
  house('9900010008', '6 SAMPLE LANE (DEMO)', 1700, 1923, 680000, at(0.0025, -0.001)),
  house('9900010009', '8 SAMPLE LANE (DEMO)', 1640, 1927, 660000, at(-0.0025, 0.0005)),
  house('9900010010', '10 SAMPLE LANE (DEMO)', 1610, 1925, 655000, at(0.0005, 0.0035)),
  house('9900010011', '12 SAMPLE LANE (DEMO)', 1720, 1929, 685000, at(-0.003, -0.002)),
  house('9900010012', '14 SAMPLE LANE (DEMO)', 1590, 1921, 640000, at(0.003, 0.0025)),
  // The single-family subjects on Example Court (DEMO).
  house(DEMO_PARCELS.aboveRange, '101 EXAMPLE COURT (DEMO)', 1640, 1924, 960000, at(0, 0), { cd: 'VG', rm: 2016, ex: 0, oo: 1 }),
  house(DEMO_PARCELS.withinRange, '102 EXAMPLE COURT (DEMO)', 1660, 1926, 684000, at(0.0005, -0.0005), { ex: 1, oo: 1 }),
  house(DEMO_PARCELS.noFloorArea, '103 EXAMPLE COURT (DEMO)', null, 1925, 640000, at(-0.0005, 0.0005)),
  // Condominiums on Demo Row: a class with a single sale.
  condo(DEMO_PARCELS.fewSales, '201 DEMO ROW UNIT 1 (DEMO)', 900, 1985, 520000, at(0.004, 0.004)),
  condo('9900020102', '201 DEMO ROW UNIT 2 (DEMO)', 860, 1985, 505000, at(0.004, 0.004)),
  condo('9900020103', '201 DEMO ROW UNIT 3 (DEMO)', 940, 1985, 530000, at(0.004, 0.004)),
  condo('9900020104', '201 DEMO ROW UNIT 4 (DEMO)', 880, 1985, 512000, at(0.004, 0.004)),
  condo('9900020105', '201 DEMO ROW UNIT 5 (DEMO)', 920, 1985, 525000, at(0.004, 0.004)),
]

const sale = (p: string, d: string, v: number, al: 0 | 1 = 1, n: string | null = null) => ({ p, d, v, t: al ? 'DEED' : 'FAMILY', al, n })

const SALES = [
  sale('9900010001', '2025-03-14', 625000),
  sale('9900010002', '2025-05-02', 648000),
  sale('9900010003', '2025-06-20', 667000),
  sale('9900010004', '2025-08-08', 690000),
  sale('9900010005', '2025-09-26', 712000),
  sale('9900010006', '2025-11-07', 735000),
  sale('9900010007', '2025-02-21', 640000),
  sale('9900010009', '2024-12-05', 660000),
  // Not an open-market sale: screened out by the valuation, as in the real extract.
  sale('9900010008', '2025-10-17', 300000, 0, 'NOT ARMS LENGTH (DEMO)'),
  // The only condominium sale.
  sale('9900020102', '2025-04-11', 505000),
]

const DETAILS = {
  [DEMO_PARCELS.aboveRange]: {
    h: [[2027, 960000], [2026, 880000], [2025, 820000]],
    pm: [{ d: '2016-05-10', w: 'INTREN', v: 85000, s: null }],
  },
  [DEMO_PARCELS.withinRange]: {
    h: [[2027, 684000], [2026, 650000]],
    pm: [],
  },
}

/** The payloads in the extract's compact format. Fresh copies each call: nothing shared is mutable. */
export function demoPayloads() {
  return structuredClone({
    parcels: { fy: DEMO_FISCAL_YEAR, valuationDate: DEMO_VALUATION_DATE, zips: [DEMO_ZIP], luDesc: { R1: 'SINGLE FAM DWELLING', CD: 'CONDOMINIUM' }, parcels: PARCELS },
    sales: { fy: DEMO_FISCAL_YEAR, valuationDate: DEMO_VALUATION_DATE, sales: SALES },
    details: DETAILS,
  })
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Build the synthetic dataset through the same validation and indexing as the real extract. */
export function syntheticDemoDataset(): DatasetOf<SyntheticDatasetRef> {
  const payloads = demoPayloads()
  const digests = (['parcels', 'sales', 'details'] as const).map((k) => sha256(JSON.stringify(payloads[k])))
  return constructDataset({
    coverage: { fiscalYear: DEMO_FISCAL_YEAR, valuationDate: DEMO_VALUATION_DATE, zips: [DEMO_ZIP] },
    payloads,
    ref: () => ({
      source: 'synthetic-fixture',
      datasetVersion: DEMO_DATASET_VERSION as SyntheticDatasetRef['datasetVersion'],
      fiscalYear: DEMO_FISCAL_YEAR,
      valuationDate: DEMO_VALUATION_DATE as SyntheticDatasetRef['valuationDate'],
      hasSalePrices: true,
    }),
    identity: { artifactSetSha256: sha256(digests.join('\n')), datasetSha256: sha256(`${DEMO_DATASET_VERSION}\n${digests.join('\n')}`) },
  })
}
