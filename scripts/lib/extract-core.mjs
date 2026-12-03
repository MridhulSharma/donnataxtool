/**
 * The extraction itself, as a pure function of an open database.
 *
 * scripts/extract.mjs is the command-line wrapper: it opens the file, hashes
 * it, writes the payloads and the manifest. Everything that decides WHAT is
 * extracted lives here, so it can be run against a synthetic in-memory
 * database in tests, and so the rules it applies are listed in one place
 * (RULES) and versioned (RULES_VERSION).
 *
 * Nothing here repairs a record. A row is either extracted as it is, left out
 * by a rule listed in RULES and counted, or the whole extraction is refused
 * with an ExtractionError that says why.
 */

/**
 * Bump this whenever a change here alters the payloads for the same source.
 * The manifest records it and the dataset version embeds it, and the command
 * refuses to overwrite a dataset whose output changed under the same source
 * and the same rules version.
 *
 *   1  first versioned extraction (A-02): permit free text removed, the
 *      extraction date moved out of parcels.json into the manifest, and
 *      per-parcel fiscal-year checks added.
 */
export const RULES_VERSION = 1

/** Every rule that decides what is extracted. Recorded in the manifest. */
export const RULES = Object.freeze({
  /** Parcels with no positive assessed value are not extracted (D-02). */
  parcelEligibility: 'total_value > 0 and an address',
  /** A transfer at or below this price is a nominal one, not a sale. */
  nominalPriceCeiling: 10_000,
  /** Permits older than this many years before the fiscal year are not extracted. */
  permitYears: 8,
  /** At most this many permits per parcel, newest first. */
  permitsPerParcel: 12,
  /** At most this many assessment-history years per parcel, newest first. */
  historyYearsPerParcel: 8,
  /** Permit description and comment text is never extracted (D-04). */
  permitFreeText: 'excluded',
  /** Share of parcels whose value must match the fiscal year, or the extract is refused. */
  fiscalYearAgreementMinimum: 0.9,
  /** A parcel whose value is not its fiscal-year history value is withheld (D-05). */
  perParcelFiscalYear: 'withhold-on-disagreement',
})

/** The extraction cannot produce a dataset it can stand behind. */
export class ExtractionError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ExtractionError'
  }
}

const int = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n) : null
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const text = (v) => {
  if (v === null || v === undefined) return null
  const s = String(v).replace(/\s+/g, ' ').trim()
  return s === '' ? null : s
}

/** "A - Average" -> "A". The grade letter is what we compare on. */
const condition = (v) => {
  const s = text(v)
  if (!s) return null
  const code = s.split('-')[0].trim().toUpperCase()
  return ['P', 'F', 'A', 'G', 'VG', 'E', 'EX'].includes(code)
    ? code === 'EX'
      ? 'E'
      : code
    : null
}

/** "3 WESTFORD ST, ALLSTON, MA 02134" -> "3 WESTFORD ST, ALLSTON" */
const cleanAddress = (full, stNum, stName) => {
  const a = text(full)
  if (a) {
    return a
      .replace(/,?\s*MA\s*\d{5}(-\d{4})?\s*$/i, '')
      .replace(/,\s*$/, '')
      .trim()
  }
  const parts = [int(stNum), text(stName)].filter(Boolean)
  return parts.length ? parts.join(' ') : null
}

/**
 * Centroid of a WKT polygon, averaged over its outer ring. Precise enough to
 * measure the distance between two parcels, which is all it is used for.
 */
function centroid(wkt) {
  const s = text(wkt)
  if (!s) return { lat: null, lon: null }
  const open = s.indexOf('((')
  if (open === -1) return { lat: null, lon: null }
  const close = s.indexOf('))', open)
  if (close === -1) return { lat: null, lon: null }
  // The first ring is the outer boundary; inner rings are holes.
  const ring = s.slice(open + 2, close).split('),')[0]
  let sumLon = 0
  let sumLat = 0
  let count = 0
  for (const pair of ring.split(',')) {
    const [lonRaw, latRaw] = pair.trim().split(/\s+/)
    const lon = Number(lonRaw)
    const lat = Number(latRaw)
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    sumLon += lon
    sumLat += lat
    count++
  }
  if (count === 0) return { lat: null, lon: null }
  return {
    lat: Math.round((sumLat / count) * 1e6) / 1e6,
    lon: Math.round((sumLon / count) * 1e6) / 1e6,
  }
}

/**
 * Whether a recorded transfer can stand as evidence of market value.
 *
 * Nominal transfers, foreclosures, and the deeds that create a condominium
 * are all recorded as sales but none of them is an open-market price. Each
 * exclusion carries the reason, so the UI can say why a sale was set aside
 * rather than quietly dropping it.
 *
 * Unchanged by A-02: new screens belong to A-04 and need evaluation first.
 */
export function screenSale(row) {
  const price = int(row.sale_price)
  const docType = text(row.doc_type)
  const upper = (docType ?? '').toUpperCase()

  if (price === null || price <= RULES.nominalPriceCeiling) {
    return { armsLength: false, note: 'Nominal transfer, not a market sale' }
  }
  if (upper.includes('FORCLOSURE') || upper.includes('FORECLOSURE')) {
    return { armsLength: false, note: 'Foreclosure deed' }
  }
  if (upper.includes('MASTER DEED')) {
    return { armsLength: false, note: 'Master deed creating a condominium' }
  }
  if (upper.includes('CONFIRMATORY')) {
    return { armsLength: false, note: 'Confirmatory deed correcting an earlier one' }
  }
  if (text(row.confidence) === 'low') {
    return { armsLength: false, note: 'Source does not confirm the price' }
  }
  if (row.rank_keep === 0) {
    return { armsLength: false, note: 'Superseded by another record of the same transfer' }
  }
  return { armsLength: true, note: null }
}

/* ------------------------------------------------------------------ *
 * Fiscal year
 * ------------------------------------------------------------------ */

/**
 * Read the fiscal year and decide, per parcel, whether its value is that
 * year's value. Refuses the whole extract when the year cannot be read, when
 * the history itself is inconsistent, or when too few parcels agree.
 */
function resolveFiscalYear(db) {
  const missingYear = db
    .prepare('SELECT COUNT(*) AS n FROM assessment_history WHERE fiscal_year IS NULL')
    .get().n
  if (missingYear > 0) {
    throw new ExtractionError(
      `assessment_history has ${missingYear} row(s) with no fiscal year; history cannot be labelled.`,
    )
  }
  const duplicateYears = db
    .prepare(
      `SELECT COUNT(*) AS n FROM (SELECT pid, fiscal_year FROM assessment_history
        GROUP BY pid, fiscal_year HAVING COUNT(*) > 1)`,
    )
    .get().n
  if (duplicateYears > 0) {
    throw new ExtractionError(
      `assessment_history has ${duplicateYears} parcel-year(s) recorded more than once; which value belongs to the year is ambiguous.`,
    )
  }

  const fy = int(db.prepare('SELECT MAX(fiscal_year) AS fy FROM assessment_history').get()?.fy)
  if (!fy) {
    throw new ExtractionError('assessment_history carries no fiscal year; cannot label the data.')
  }

  /** pid -> that parcel's assessed value for the fiscal year. */
  const fyValue = new Map()
  for (const r of db
    .prepare('SELECT pid, assessed_value FROM assessment_history WHERE fiscal_year = ?')
    .all(fy)) {
    fyValue.set(text(r.pid), int(r.assessed_value))
  }
  /** pid -> the set of values recorded for earlier years, to name a stale value. */
  const earlier = new Map()
  for (const r of db
    .prepare('SELECT pid, assessed_value FROM assessment_history WHERE fiscal_year < ?')
    .all(fy)) {
    const pid = text(r.pid)
    if (!earlier.has(pid)) earlier.set(pid, new Set())
    earlier.get(pid).add(int(r.assessed_value))
  }

  /**
   * 'match', or the reason the parcel is withheld:
   *   no-history-for-year      no history row for the fiscal year
   *   value-matches-earlier-year   the value is an earlier year's (stale)
   *   value-differs-from-year  the value is neither this year's nor an earlier one
   */
  const classify = (pid, tv) => {
    if (!fyValue.has(pid)) return 'no-history-for-year'
    if (fyValue.get(pid) === tv) return 'match'
    if (earlier.get(pid)?.has(tv)) return 'value-matches-earlier-year'
    return 'value-differs-from-year'
  }

  return { fy, classify }
}

/* ------------------------------------------------------------------ *
 * Source quality (adapted from Level's audit queries)
 * ------------------------------------------------------------------ */

/**
 * Counts that describe the source, not the extract. Observations only: none
 * of them rejects a record. Level's price-per-square-foot query is left out
 * on purpose, because it embodies a screening threshold A-04 has yet to
 * evaluate.
 */
export function sourceQuality(db) {
  const count = (sql, ...args) => db.prepare(sql).get(...args).n
  const tables = {}
  for (const { name } of db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()) {
    tables[name] = count(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`)
  }
  return {
    tables,
    checks: {
      duplicateParcelIds: count(
        'SELECT COUNT(*) AS n FROM (SELECT pid FROM parcel GROUP BY pid HAVING COUNT(*) > 1)',
      ),
      duplicateSaleGroups: count(
        `SELECT COUNT(*) AS n FROM (SELECT pid, sale_date, sale_price FROM sale
          GROUP BY pid, sale_date, sale_price HAVING COUNT(*) > 1)`,
      ),
      unlinkedSales: count("SELECT COUNT(*) AS n FROM sale WHERE pid IS NULL OR pid = ''"),
      missingSalePrices: count('SELECT COUNT(*) AS n FROM sale WHERE sale_price IS NULL'),
      zeroOrNegativeSalePrices: count('SELECT COUNT(*) AS n FROM sale WHERE sale_price <= 0'),
      nominalSales: count(
        'SELECT COUNT(*) AS n FROM sale WHERE sale_price <= ?',
        RULES.nominalPriceCeiling,
      ),
      invalidSaleDates: count(
        `SELECT COUNT(*) AS n FROM sale WHERE sale_date IS NOT NULL
          AND (date(substr(sale_date, 1, 10)) IS NULL
               OR date(substr(sale_date, 1, 10)) <> substr(sale_date, 1, 10))`,
      ),
      parcelsMissingLivingArea: count(
        'SELECT COUNT(*) AS n FROM parcel WHERE living_area IS NULL OR living_area <= 0',
      ),
      parcelsMissingLandUse: count("SELECT COUNT(*) AS n FROM parcel WHERE lu IS NULL OR lu = ''"),
      historyRowsMissingYear: count(
        'SELECT COUNT(*) AS n FROM assessment_history WHERE fiscal_year IS NULL',
      ),
      duplicateHistoryYears: count(
        `SELECT COUNT(*) AS n FROM (SELECT pid, fiscal_year FROM assessment_history
          GROUP BY pid, fiscal_year HAVING COUNT(*) > 1)`,
      ),
      unmatchedPermits: count(
        'SELECT COUNT(*) AS n FROM permit WHERE parcel_id IS NULL OR parcel_id NOT IN (SELECT pid FROM parcel)',
      ),
    },
  }
}

/* ------------------------------------------------------------------ *
 * The extraction
 * ------------------------------------------------------------------ */

/**
 * Extract the three payloads from an open database.
 *
 * Returns the payload objects (serialised by the caller) and the counts of
 * every record read, written and left out, by rule.
 */
export function extractDataset(db) {
  const { fy, classify } = resolveFiscalYear(db)

  // Assessed value is fair cash value as of January 1 before the fiscal year.
  const valuationDate = `${fy - 1}-01-01`

  /* Parcels ----------------------------------------------------------- */

  const excludedByClass = {}
  for (const r of db
    .prepare(
      `SELECT lu, COUNT(*) AS n FROM parcel
        WHERE total_value IS NULL OR NOT (total_value > 0)
        GROUP BY lu ORDER BY lu`,
    )
    .all()) {
    excludedByClass[text(r.lu) ?? '(none)'] = r.n
  }

  const rows = db
    .prepare(
      `SELECT pid, full_address, st_num, st_name, zip_code, lu, lu_desc,
              living_area, gross_area, yr_built, yr_remodel, land_sf,
              land_value, bldg_value, total_value, gross_tax,
              residential_exemption_flag, is_owner_occupied,
              bed_rms, full_bth, hlf_bth, res_units, overall_cond, geometry_wkt
         FROM parcel
        WHERE total_value > 0
        ORDER BY st_name, st_num`,
    )
    .all()

  // The dataset-level gate: if most parcels are not this year's values, the
  // label is wrong for the file as a whole, and no per-parcel rule fixes that.
  const fyStatus = new Map()
  let matched = 0
  for (const r of rows) {
    const status = classify(text(r.pid), int(r.total_value))
    fyStatus.set(r, status)
    if (status === 'match') matched++
  }
  const agreement = rows.length > 0 ? matched / rows.length : 0
  if (agreement < RULES.fiscalYearAgreementMinimum) {
    throw new ExtractionError(
      `parcel.total_value matches FY${fy} for only ${(agreement * 100).toFixed(1)}% of parcels. ` +
        'Refusing to label the extract with a fiscal year it may not be.',
    )
  }

  const parcels = []
  const luDesc = {}
  const zips = new Set()
  let noAddressOrValue = 0
  const withheld = {
    'no-history-for-year': 0,
    'value-matches-earlier-year': 0,
    'value-differs-from-year': 0,
  }

  for (const r of rows) {
    const a = cleanAddress(r.full_address, r.st_num, r.st_name)
    const tv = int(r.total_value)
    // A record with no address can never be found, and no value never scored.
    if (!a || !tv) {
      noAddressOrValue++
      continue
    }
    // Never ship another year's value under this year's label.
    const status = fyStatus.get(r)
    if (status !== 'match') {
      withheld[status]++
      continue
    }

    const living = int(r.living_area)
    const gross = int(r.gross_area)
    let la = null
    let as = null
    if (living !== null && living > 0) {
      la = living
      as = 0
    } else if (gross !== null && gross > 0) {
      la = gross
      as = 1
    }

    const lu = text(r.lu)
    const desc = text(r.lu_desc)
    if (lu && desc && !luDesc[lu]) luDesc[lu] = desc

    const zip = text(r.zip_code)
    if (zip) zips.add(zip)

    const full = num(r.full_bth) ?? 0
    const half = num(r.hlf_bth) ?? 0
    const baths = full + half > 0 ? full + half * 0.5 : null

    const { lat, lon } = centroid(r.geometry_wkt)
    const ex = r.residential_exemption_flag
    const oo = r.is_owner_occupied

    parcels.push({
      p: text(r.pid) ?? '',
      a,
      z: zip,
      la,
      as,
      yr: int(r.yr_built),
      lv: int(r.land_value),
      bv: int(r.bldg_value),
      tv,
      gt: int(r.gross_tax),
      ex: ex === null || ex === undefined ? null : Number(ex) ? 1 : 0,
      lu,
      lot: int(r.land_sf),
      cd: condition(r.overall_cond),
      rm: int(r.yr_remodel),
      bd: int(r.bed_rms),
      bt: baths,
      u: int(r.res_units),
      y: lat,
      x: lon,
      oo: oo === null || oo === undefined ? null : Number(oo) ? 1 : 0,
    })
  }

  /* Sales ------------------------------------------------------------- */

  const saleRows = db
    .prepare(
      `SELECT pid, sale_date, sale_price, doc_type, confidence, rank_keep
         FROM sale
        WHERE pid IS NOT NULL AND sale_date IS NOT NULL AND sale_price IS NOT NULL
        ORDER BY sale_date DESC`,
    )
    .all()

  const known = new Set(parcels.map((p) => p.p))
  const seen = new Set()
  const sales = []
  const saleCounts = { read: saleRows.length, parcelNotExtractedOrFieldMissing: 0, badDate: 0, duplicate: 0 }
  for (const r of saleRows) {
    const pid = text(r.pid)
    const date = text(r.sale_date)
    const price = int(r.sale_price)
    if (!pid || !date || price === null || !known.has(pid)) {
      saleCounts.parcelNotExtractedOrFieldMissing++
      continue
    }
    if (!/^\d{4}-\d{2}-\d{2}/.test(date)) {
      saleCounts.badDate++
      continue
    }

    // The same transfer can be recorded by more than one source.
    const key = `${pid}|${date}|${price}`
    if (seen.has(key)) {
      saleCounts.duplicate++
      continue
    }
    seen.add(key)

    const { armsLength, note } = screenSale(r)
    sales.push({
      p: pid,
      d: date.slice(0, 10),
      v: price,
      t: text(r.doc_type),
      al: armsLength ? 1 : 0,
      n: note,
    })
  }

  /* Per-parcel detail ------------------------------------------------- */

  const details = {}
  const historyCounts = { written: 0, beyondCap: 0 }

  for (const r of db
    .prepare(
      `SELECT pid, fiscal_year, assessed_value FROM assessment_history
        WHERE assessed_value > 0 ORDER BY fiscal_year DESC`,
    )
    .all()) {
    const pid = text(r.pid)
    if (!pid || !known.has(pid)) continue
    const entry = (details[pid] ??= { h: [], pm: [] })
    if (entry.h.length < RULES.historyYearsPerParcel) {
      entry.h.push([int(r.fiscal_year), int(r.assessed_value)])
      historyCounts.written++
    } else {
      historyCounts.beyondCap++
    }
  }

  // Only structured permit fields are read. The description, comments and
  // applicant columns are never selected, so free text cannot reach a
  // payload, a log or the manifest (D-04).
  const permitFloor = `${fy - RULES.permitYears}-01-01`
  const permitCounts = { written: 0, beyondCap: 0 }
  for (const r of db
    .prepare(
      `SELECT parcel_id, issued_date, worktype, declared_valuation, sq_feet
         FROM permit
        WHERE parcel_id IS NOT NULL AND issued_date >= ?
        ORDER BY issued_date DESC`,
    )
    .all(permitFloor)) {
    const pid = text(r.parcel_id)
    if (!pid || !known.has(pid)) continue
    const entry = (details[pid] ??= { h: [], pm: [] })
    if (entry.pm.length >= RULES.permitsPerParcel) {
      permitCounts.beyondCap++
      continue
    }
    entry.pm.push({
      d: String(r.issued_date).slice(0, 10),
      w: text(r.worktype),
      v: int(r.declared_valuation),
      s: int(r.sq_feet),
    })
    permitCounts.written++
  }

  const armsLength = sales.filter((s) => s.al === 1).length
  const byReason = {}
  for (const s of sales) if (s.n) byReason[s.n] = (byReason[s.n] ?? 0) + 1

  return {
    fy,
    valuationDate,
    payloads: {
      'parcels.json': { fy, valuationDate, zips: [...zips].sort(), luDesc, parcels },
      'sales.json': { fy, valuationDate, sales },
      'details.json': details,
    },
    counts: {
      parcels: {
        inSource: db.prepare('SELECT COUNT(*) AS n FROM parcel').get().n,
        notPositiveAssessment: Object.values(excludedByClass).reduce((a, b) => a + b, 0),
        notPositiveAssessmentByLandUse: excludedByClass,
        eligible: rows.length,
        noAddressOrValue,
        fiscalYearAgreement: Math.round(agreement * 10_000) / 10_000,
        withheldForFiscalYear: withheld,
        written: parcels.length,
        withFloorArea: parcels.filter((p) => p.la).length,
        withGrossAreaOnly: parcels.filter((p) => p.as === 1).length,
        withLocation: parcels.filter((p) => p.y !== null).length,
      },
      sales: {
        ...saleCounts,
        written: sales.length,
        armsLength,
        excludedByReason: Object.fromEntries(Object.entries(byReason).sort()),
      },
      history: { parcels: Object.keys(details).length, ...historyCounts },
      permits: permitCounts,
    },
  }
}
