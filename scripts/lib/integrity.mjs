/**
 * Integrity checks on the extracted payloads, and on a manifest against them.
 *
 * Two kinds of result, kept apart on purpose:
 *
 *   failures      the dataset is wrong and must not be written or shipped:
 *                 a duplicate or malformed id, a broken reference, a value
 *                 labelled with the wrong year, a non-finite number, a field
 *                 that is not in the published shape.
 *   observations  facts about the data worth recording, which reject
 *                 nothing: how many parcels lack a floor area, how many
 *                 sales post-date the valuation date, and so on.
 *
 * The checker never changes a payload. Run by scripts/extract.mjs before it
 * writes anything, and by the tests against the committed files.
 */
import { createHash } from 'node:crypto'

/** The only keys each record may carry. Anything else is a failure. */
export const SHAPES = Object.freeze({
  parcelsPayload: ['fy', 'valuationDate', 'zips', 'luDesc', 'parcels'],
  parcel: [
    'p', 'a', 'z', 'la', 'as', 'yr', 'lv', 'bv', 'tv', 'gt', 'ex', 'lu', 'lot', 'cd', 'rm',
    'bd', 'bt', 'u', 'y', 'x', 'oo',
  ],
  salesPayload: ['fy', 'valuationDate', 'sales'],
  sale: ['p', 'd', 'v', 't', 'al', 'n'],
  detail: ['h', 'pm'],
  permit: ['d', 'w', 'v', 's'],
})

const PARCEL_ID = /^[0-9]{10}$/
/** The city's permit work-type codes are short uppercase codes (INTREN, ROOF, CHGOCC). */
export const WORK_TYPE_CODE = /^[A-Z0-9]{2,10}$/
const ZIP = /^[0-9]{5}$/
const CONDITIONS = new Set(['P', 'F', 'A', 'G', 'VG', 'E'])
const MAX_EXAMPLES = 5

/** A real calendar date, YYYY-MM-DD. "2024-02-30" is not one. */
export function isCalendarDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = s.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/**
 * Every integer-valued field must be a SAFE integer (|n| <= 2^53 - 1). A larger
 * value cannot be represented exactly, so its digits may already have been lost
 * when SQLite's REAL was converted; Number.isInteger(1e20) is true, which is
 * why it is not used. Contract 0.2's z.int() has the same bound.
 */
const isInt = (v) => Number.isSafeInteger(v)
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)
const nullOr = (test) => (v) => v === null || test(v)
const sameKeys = (obj, keys) => {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return false
  const own = Object.keys(obj)
  return own.length === keys.length && keys.every((k) => Object.hasOwn(obj, k))
}

function collector() {
  const failures = new Map()
  return {
    fail(code, example) {
      const entry = failures.get(code) ?? { code, count: 0, examples: [] }
      entry.count++
      if (example !== undefined && entry.examples.length < MAX_EXAMPLES) {
        entry.examples.push(String(example))
      }
      failures.set(code, entry)
    },
    list: () => [...failures.values()].sort((a, b) => a.code.localeCompare(b.code)),
  }
}

/**
 * Check the three payloads. `payloads` maps file name to the parsed object:
 * { 'parcels.json': ..., 'sales.json': ..., 'details.json': ... }.
 */
export function checkPayloads(payloads) {
  const { fail, list } = collector()
  const parcelsFile = payloads['parcels.json']
  const salesFile = payloads['sales.json']
  const detailsFile = payloads['details.json']
  const observations = {}

  if (!sameKeys(parcelsFile, SHAPES.parcelsPayload)) fail('parcels.payload-shape')
  if (!sameKeys(salesFile, SHAPES.salesPayload)) fail('sales.payload-shape')
  if (detailsFile === null || typeof detailsFile !== 'object' || Array.isArray(detailsFile)) {
    fail('details.payload-shape')
  }
  const failures = list()
  if (failures.length) return { failures, observations }

  /* Dataset ----------------------------------------------------------- */

  const fy = parcelsFile.fy
  if (!isInt(fy) || fy < 1990 || fy > 2100) fail('dataset.fiscal-year', fy)
  if (parcelsFile.valuationDate !== `${fy - 1}-01-01`) {
    fail('dataset.valuation-date', parcelsFile.valuationDate)
  }
  if (salesFile.fy !== fy || salesFile.valuationDate !== parcelsFile.valuationDate) {
    fail('dataset.sales-year-disagrees', `${salesFile.fy} ${salesFile.valuationDate}`)
  }
  const zips = parcelsFile.zips
  if (
    !Array.isArray(zips) ||
    zips.length === 0 ||
    zips.some((z) => !ZIP.test(z)) ||
    zips.join() !== [...new Set(zips)].sort().join()
  ) {
    fail('dataset.zips', JSON.stringify(zips))
  }

  /* Parcels ----------------------------------------------------------- */

  const parcels = Array.isArray(parcelsFile.parcels) ? parcelsFile.parcels : []
  if (!Array.isArray(parcelsFile.parcels) || parcels.length === 0) fail('parcels.empty')
  const byPid = new Map()
  const optInt = nullOr(isInt)
  const optNum = nullOr(isFiniteNum)
  const flag = (v) => v === null || v === 0 || v === 1

  for (const r of parcels) {
    if (!sameKeys(r, SHAPES.parcel)) {
      fail('parcels.record-shape', r?.p)
      continue
    }
    if (!PARCEL_ID.test(r.p)) fail('parcels.id-format', r.p)
    if (byPid.has(r.p)) fail('parcels.duplicate-id', r.p)
    byPid.set(r.p, r)
    if (typeof r.a !== 'string' || r.a.length === 0) fail('parcels.missing-address', r.p)
    if (!isInt(r.tv) || r.tv <= 0) fail('parcels.assessed-value', r.p)
    if (r.z !== null && !(Array.isArray(zips) && zips.includes(r.z))) fail('parcels.zip-not-covered', r.p)
    for (const k of ['la', 'yr', 'lv', 'bv', 'gt', 'lot', 'rm', 'bd', 'u']) {
      if (!optInt(r[k])) fail(`parcels.${k}-not-integer`, r.p)
    }
    for (const k of ['bt', 'y', 'x']) if (!optNum(r[k])) fail(`parcels.${k}-not-finite`, r.p)
    if ((r.la === null) !== (r.as === null) || !(r.as === null || r.as === 0 || r.as === 1)) {
      fail('parcels.area-source', r.p)
    }
    if (r.la !== null && r.la <= 0) fail('parcels.area-not-positive', r.p)
    if (!flag(r.ex) || !flag(r.oo)) fail('parcels.flag-value', r.p)
    if (r.cd !== null && !CONDITIONS.has(r.cd)) fail('parcels.condition', r.p)
    if (r.lu !== null && typeof r.lu !== 'string') fail('parcels.land-use', r.p)
    if ((r.y === null) !== (r.x === null)) fail('parcels.half-a-location', r.p)
  }
  const luDesc = parcelsFile.luDesc
  if (luDesc === null || typeof luDesc !== 'object' || Object.values(luDesc).some((v) => typeof v !== 'string')) {
    fail('parcels.land-use-descriptions')
  }

  /* Sales ------------------------------------------------------------- */

  const sales = Array.isArray(salesFile.sales) ? salesFile.sales : []
  if (!Array.isArray(salesFile.sales)) fail('sales.not-a-list')
  const saleKeys = new Set()
  let afterValuationDate = 0
  for (const s of sales) {
    if (!sameKeys(s, SHAPES.sale)) {
      fail('sales.record-shape', s?.p)
      continue
    }
    if (!byPid.has(s.p)) fail('sales.unknown-parcel', s.p)
    if (!isCalendarDate(s.d)) fail('sales.date', `${s.p} ${s.d}`)
    if (!isInt(s.v) || s.v <= 0) fail('sales.price', s.p)
    if (s.t !== null && typeof s.t !== 'string') fail('sales.doc-type', s.p)
    if (s.al !== 0 && s.al !== 1) fail('sales.arms-length-flag', s.p)
    // Every sale set aside says why; an arm's-length sale carries no reason.
    if (s.al === 1 && s.n !== null) fail('sales.reason-on-arms-length', s.p)
    if (s.al === 0 && (typeof s.n !== 'string' || s.n.length === 0)) fail('sales.missing-reason', s.p)
    const key = `${s.p}|${s.d}|${s.v}`
    if (saleKeys.has(key)) fail('sales.duplicate', key)
    saleKeys.add(key)
    if (s.d > parcelsFile.valuationDate) afterValuationDate++
  }

  /* Details ----------------------------------------------------------- */

  let historyDepthShort = 0
  let permitsWithoutWorkType = 0
  const workTypes = new Set()
  for (const [pid, d] of Object.entries(detailsFile)) {
    if (!byPid.has(pid)) fail('details.unknown-parcel', pid)
    if (!sameKeys(d, SHAPES.detail) || !Array.isArray(d.h) || !Array.isArray(d.pm)) {
      fail('details.record-shape', pid)
      continue
    }
    let previous = Infinity
    let fyEntry = null
    for (const entry of d.h) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !isInt(entry[0]) ||
        !isInt(entry[1]) ||
        entry[1] <= 0
      ) {
        fail('details.history-entry', pid)
        continue
      }
      const [year, value] = entry
      if (year >= previous) fail('details.history-order', pid)
      if (year > fy) fail('details.history-after-fiscal-year', `${pid} FY${year}`)
      if (year === fy) fyEntry = value
      previous = year
    }
    // D-05: the parcel's value must be its own fiscal-year history value.
    const parcel = byPid.get(pid)
    if (parcel && fyEntry !== parcel.tv) fail('details.fiscal-year-value-disagrees', pid)
    if (d.h.length < 8) historyDepthShort++

    let previousDate = '9999-12-31'
    for (const p of d.pm) {
      if (!sameKeys(p, SHAPES.permit)) {
        fail('details.permit-shape', pid)
        continue
      }
      if (!isCalendarDate(p.d)) fail('details.permit-date', `${pid} ${p.d}`)
      if (p.d > previousDate) fail('details.permit-order', pid)
      previousDate = p.d
      // A work type is a code, never prose: free text must not ship (D-04).
      if (p.w !== null && (typeof p.w !== 'string' || !WORK_TYPE_CODE.test(p.w))) {
        fail('details.permit-work-type', pid)
      }
      if (!optInt(p.v) || !optInt(p.s)) fail('details.permit-number', pid)
      if (p.w === null) permitsWithoutWorkType++
      else workTypes.add(p.w)
    }
  }
  for (const pid of byPid.keys()) {
    if (!Object.hasOwn(detailsFile, pid)) fail('details.missing-for-parcel', pid)
  }

  /* Observations ------------------------------------------------------ */

  Object.assign(observations, {
    parcelsWithoutFloorArea: parcels.filter((r) => r?.la === null).length,
    parcelsWithGrossAreaOnly: parcels.filter((r) => r?.as === 1).length,
    parcelsWithoutLocation: parcels.filter((r) => r?.y === null).length,
    parcelsWithoutLandUse: parcels.filter((r) => r?.lu === null).length,
    parcelsWithoutCondition: parcels.filter((r) => r?.cd === null).length,
    landUseCodesWithoutDescription: [...new Set(parcels.map((r) => r?.lu).filter(Boolean))].filter(
      (lu) => !Object.hasOwn(luDesc ?? {}, lu),
    ).length,
    salesAfterValuationDate: afterValuationDate,
    parcelsWithFewerThan8HistoryYears: historyDepthShort,
    permitsWithoutWorkType,
    distinctPermitWorkTypes: workTypes.size,
  })

  return { failures: list(), observations }
}

/** SHA-256 of bytes or a string, hex. */
export const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/**
 * Check a manifest against the artifact bytes it describes:
 * `files` maps artifact name to its exact bytes (Buffer or string).
 */
export function checkManifest(manifest, files, payloads) {
  const { fail, list } = collector()
  const listed = new Map((manifest?.artifacts ?? []).map((a) => [a.name, a]))
  for (const name of Object.keys(files)) {
    if (!listed.has(name)) fail('manifest.artifact-not-listed', name)
  }
  for (const [name, entry] of listed) {
    const bytes = files[name]
    if (bytes === undefined) {
      fail('manifest.artifact-missing', name)
      continue
    }
    if (entry.sha256 !== sha256(bytes)) fail('manifest.artifact-digest', name)
    if (entry.bytes !== Buffer.byteLength(bytes)) fail('manifest.artifact-size', name)
  }
  if (payloads) {
    const p = payloads['parcels.json']
    const s = payloads['sales.json']
    const d = payloads['details.json']
    const records = {
      'parcels.json': p?.parcels?.length,
      'sales.json': s?.sales?.length,
      'details.json': d ? Object.keys(d).length : undefined,
    }
    for (const [name, n] of Object.entries(records)) {
      if (listed.get(name)?.records !== n) fail('manifest.record-count', name)
    }
    const c = manifest?.coverage
    if (c?.fiscalYear !== p?.fy || c?.valuationDate !== p?.valuationDate) {
      fail('manifest.coverage-year', `${c?.fiscalYear} ${c?.valuationDate}`)
    }
    if (JSON.stringify(c?.zips) !== JSON.stringify(p?.zips)) fail('manifest.coverage-zips')
    if (manifest?.quality?.extraction?.parcels?.written !== p?.parcels?.length) {
      fail('manifest.parcel-count')
    }
    if (manifest?.quality?.extraction?.sales?.written !== s?.sales?.length) {
      fail('manifest.sale-count')
    }
    const entries = d && typeof d === 'object' ? Object.values(d) : []
    const total = (key) =>
      entries.reduce((n, e) => n + (Array.isArray(e?.[key]) ? e[key].length : 0), 0)
    const extraction = manifest?.quality?.extraction
    if (extraction?.history?.parcels !== entries.length) fail('manifest.detail-parcel-count')
    if (extraction?.history?.written !== total('h')) fail('manifest.history-count')
    if (extraction?.permits?.written !== total('pm')) fail('manifest.permit-count')
  }
  return list()
}
