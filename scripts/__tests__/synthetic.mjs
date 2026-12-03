/**
 * Synthetic source databases for the extraction tests. In memory, built from
 * a few rows, with only the columns the extract reads (plus the permit text
 * columns it must NOT read). Parcel ids start 99 so none is a real parcel.
 */
import { DatabaseSync } from 'node:sqlite'

const SCHEMA = `
CREATE TABLE parcel (
  pid TEXT, full_address TEXT, st_num TEXT, st_name TEXT, zip_code TEXT, lu TEXT, lu_desc TEXT,
  living_area REAL, gross_area REAL, yr_built INTEGER, yr_remodel INTEGER, land_sf REAL,
  land_value REAL, bldg_value REAL, total_value REAL, gross_tax REAL,
  residential_exemption_flag INTEGER, is_owner_occupied INTEGER,
  bed_rms INTEGER, full_bth INTEGER, hlf_bth INTEGER, res_units INTEGER, overall_cond TEXT,
  geometry_wkt TEXT);
CREATE TABLE assessment_history (pid TEXT, fiscal_year INTEGER, assessed_value REAL, land_use TEXT);
CREATE TABLE sale (pid TEXT, sale_date TEXT, sale_price REAL, doc_type TEXT, confidence TEXT, rank_keep INTEGER);
CREATE TABLE permit (parcel_id TEXT, issued_date TEXT, worktype TEXT, permittypedescr TEXT,
  description TEXT, comments TEXT, applicant TEXT, declared_valuation REAL, sq_feet REAL);
`

/** Text no payload may ever contain: it stands in for personal data in free text. */
export const SENTINEL = 'PRIVATE-SENTINEL'

export const pid = (n) => `99000000${String(n).padStart(2, '0')}`

/** A residential parcel with every field filled. */
export function parcel(n, overrides = {}) {
  return {
    pid: pid(n),
    full_address: `${n} EXAMPLE ST, ALLSTON, MA 02134`,
    st_num: String(n),
    st_name: 'EXAMPLE ST',
    zip_code: '02134',
    lu: 'R1',
    lu_desc: 'Single family',
    living_area: 1500,
    gross_area: 2200,
    yr_built: 1920,
    yr_remodel: null,
    land_sf: 4000,
    land_value: 300_000,
    bldg_value: 400_000,
    total_value: 700_000,
    gross_tax: 7000,
    residential_exemption_flag: 1,
    is_owner_occupied: 1,
    bed_rms: 3,
    full_bth: 1,
    hlf_bth: 1,
    res_units: 1,
    overall_cond: 'A - Average',
    geometry_wkt: 'POLYGON ((-71.13 42.35, -71.12 42.35, -71.12 42.36, -71.13 42.36, -71.13 42.35))',
    ...overrides,
  }
}

function insert(db, table, rows) {
  for (const row of rows) {
    const cols = Object.keys(row)
    db.prepare(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    ).run(...cols.map((c) => row[c]))
  }
}

/**
 * Build a database. `history` defaults to one FY2026 row per parcel at its
 * total_value plus an FY2025 row 10% lower, so every parcel agrees.
 */
export function makeDb({ parcels, history, sales = [], permits = [] }) {
  const db = new DatabaseSync(':memory:')
  db.exec(SCHEMA)
  insert(db, 'parcel', parcels)
  const rows =
    history ??
    parcels
      .filter((p) => p.total_value > 0)
      .flatMap((p) => [
        { pid: p.pid, fiscal_year: 2026, assessed_value: p.total_value, land_use: p.lu },
        { pid: p.pid, fiscal_year: 2025, assessed_value: Math.round(p.total_value * 0.9), land_use: p.lu },
      ])
  insert(db, 'assessment_history', rows)
  insert(db, 'sale', sales)
  insert(db, 'permit', permits)
  return db
}

/** Ten agreeing parcels, enough for the 90% gate to tolerate one withheld. */
export const tenParcels = () => Array.from({ length: 10 }, (_, i) => parcel(i + 1))
