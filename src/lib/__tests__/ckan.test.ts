import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createdYearOf, datastoreSearchAll, fiscalYearOf } from '../ckan'
import { indexRecord, parseNumber, pickField } from '../fields'
import { mapRow } from '../live'

describe('finding the right fiscal year table', () => {
  it('reads the year out of whatever carries it', () => {
    const at = new Date('2026-11-15')
    expect(fiscalYearOf({ id: 'a', name: 'fy2026-property-assessment-data_rev.csv' }, at)).toBe(
      2026,
    )
    // Two years in the name: the assessment year, not the export date.
    expect(
      fiscalYearOf({ id: 'b', name: 'fy2025-property-assessment-data_12_30_2024.csv' }, at),
    ).toBe(2025)
    expect(fiscalYearOf({ id: 'c', url: 'https://example.org/data2021-full.csv' }, at)).toBe(2021)
  })

  it('falls back to the created date when no year is in the name', () => {
    const at = new Date('2026-11-15')
    expect(
      fiscalYearOf({ id: 'd', name: 'fy19fullpropassess.csv', created: '2018-07-02' }, at),
    ).toBe(2018)
  })

  it('ignores a year too far in the future to be real', () => {
    const at = new Date('2026-11-15')
    expect(fiscalYearOf({ id: 'e', name: 'archive-2099-backup.csv', created: '2020-01-01' }, at)).toBe(
      2020,
    )
  })

  // These run in whatever zone the suite runs in; CI should run them in
  // UTC and in America/New_York, where Boston users are.
  it('reads the created year as written, on and around 1 January', () => {
    const at = new Date('2026-11-15T12:00:00Z')
    const noYear = { id: 'f', name: 'fy19fullpropassess.csv' }
    // Date only: was parsed as UTC midnight, so the year before west of UTC.
    expect(fiscalYearOf({ ...noYear, created: '2020-01-01' }, at)).toBe(2020)
    // No offset: parsed as local time, so reading it with getUTCFullYear()
    // would give the year before east of UTC (00:00 in Tokyo is still
    // 31 December in UTC).
    expect(fiscalYearOf({ ...noYear, created: '2020-01-01T00:00:00' }, at)).toBe(2020)
    expect(fiscalYearOf({ ...noYear, created: '2020-01-01T00:00:00.000000' }, at)).toBe(2020)
    // The last moment of a year stays in that year.
    expect(fiscalYearOf({ ...noYear, created: '2019-12-31' }, at)).toBe(2019)
    expect(fiscalYearOf({ ...noYear, created: '2019-12-31T23:59:59.999999' }, at)).toBe(2019)
    expect(fiscalYearOf({ ...noYear, created: '2019-12-31 23:59:59' }, at)).toBe(2019)
    // A trailing offset or Z does not move the written date.
    expect(createdYearOf('2020-01-01T00:30:00Z')).toBe(2020)
    expect(createdYearOf('2019-12-31T22:00:00-05:00')).toBe(2019)
    expect(createdYearOf('2024-02-29')).toBe(2024)
    // Offsets east and west at the limits of real zones, both offset spellings,
    // and fractional seconds with or without a zone.
    expect(createdYearOf('2020-01-01T00:30:00+14:00')).toBe(2020)
    expect(createdYearOf('2019-12-31T23:30:00-12:00')).toBe(2019)
    expect(createdYearOf('2019-12-31T23:59:59-0500')).toBe(2019)
    expect(createdYearOf('2020-01-01T00:00:00.123456Z')).toBe(2020)
    expect(createdYearOf('2020-01-01T23:59')).toBe(2020)
  })

  it('accepts offsets up to exactly 14:00 either way', () => {
    for (const offset of ['+14:00', '-14:00', '+1400', '-1400', '+13:59', '-13:59', '+1359', '-00:00']) {
      expect(createdYearOf(`2020-01-01T00:00:00${offset}`), offset).toBe(2020)
    }
  })

  it('has no year when the time or offset after a real date is malformed', () => {
    for (const created of [
      '2020-01-01T',
      '2020-01-01 ',
      '2020-01-01Tgarbage',
      '2020-01-01 garbage',
      '2020-01-01T12',
      '2020-01-01T1:00:00',
      '2020-01-01T24:00:00',
      '2020-01-01T99:99:99',
      '2020-01-01T12:60:00',
      '2020-01-01T12:00:60',
      '2020-01-01T12:00:99',
      '2020-01-01T12:00:00.',
      '2020-01-01T12:00:00.1234567890',
      '2020-01-01T12:00:00+99:99',
      '2020-01-01T12:00:00+15:00',
      '2020-01-01T12:00:00+05:60',
      '2020-01-01T12:00:00+5:00',
      '2020-01-01T12:00:00+05',
      // Past 14:00 either way, however the minutes are written.
      '2020-01-01T12:00:00+14:01',
      '2020-01-01T12:00:00-14:01',
      '2020-01-01T12:00:00+1459',
      '2020-01-01T12:00:00-1459',
      '2020-01-01T12:00:00Zgarbage',
      '2020-01-01T12:00:00ZZ',
      '2020-01-01T12:00:00 Z',
    ]) {
      // A trailing space alone is trimmed, so '2020-01-01 ' is valid; the
      // rest name a time or offset that is not one.
      if (created === '2020-01-01 ') expect(createdYearOf(created)).toBe(2020)
      else expect(createdYearOf(created), created).toBeNull()
    }
  })

  it('has no year when the created date is missing', () => {
    const at = new Date('2026-11-15T12:00:00Z')
    const noYear = { id: 'g', name: 'fullpropassess.csv' }
    expect(fiscalYearOf(noYear, at)).toBeNull()
    expect(fiscalYearOf({ ...noYear, created: null }, at)).toBeNull()
    expect(fiscalYearOf({ ...noYear, created: '' }, at)).toBeNull()
    expect(fiscalYearOf({ ...noYear, created: '   ' }, at)).toBeNull()
  })

  it('has no year when the created date is not a real date', () => {
    const at = new Date('2026-11-15T12:00:00Z')
    const noYear = { id: 'h', name: 'fullpropassess.csv' }
    for (const created of [
      'not a date',
      '2020',
      '2020-1-1',
      '20200101',
      '2020-13-01',
      '2020-00-10',
      '2021-02-29',
      '2020-04-31',
      '2020-01-01garbage',
      '01/01/2020',
    ]) {
      expect(fiscalYearOf({ ...noYear, created }, at), created).toBeNull()
    }
    // Metadata of the wrong type, as an untyped API response might carry.
    expect(createdYearOf(20200101 as unknown as string)).toBeNull()
    expect(fiscalYearOf({ ...noYear, created: {} as unknown as string }, at)).toBeNull()
  })

  it('a year in the name still wins over the created date', () => {
    const at = new Date('2026-11-15T12:00:00Z')
    expect(fiscalYearOf({ id: 'i', name: 'fy2024-assessment.csv', created: '2023-12-31' }, at)).toBe(2024)
    expect(fiscalYearOf({ id: 'j', name: 'fy2024-assessment.csv', created: 'garbage' }, at)).toBe(2024)
  })

  it('sets the future-year ceiling by the calendar year in Boston', () => {
    const name = { id: 'k', name: 'fy2028-assessment.csv', created: '2025-07-01' }
    // 31 Dec 2025 at 23:30 in Boston is already 2026 in UTC: the ceiling is 2027.
    expect(fiscalYearOf(name, new Date('2026-01-01T04:30:00Z'))).toBe(2025)
    // 1 Jan 2026 at 00:30 in Boston: the ceiling is 2028.
    expect(fiscalYearOf(name, new Date('2026-01-01T05:30:00Z'))).toBe(2028)
  })
})

describe('reading a record whose columns have drifted', () => {
  it('finds a field under any of its known spellings', () => {
    const index = indexRecord({ AV_TOTAL: '193,800' })
    expect(parseNumber(pickField(index, ['TOTAL_VALUE', 'AV_TOTAL']))).toBe(193_800)
  })

  it('survives a stray space in a column name', () => {
    const index = indexRecord({ 'LIVING _AREA': ' 1,410 ' })
    expect(parseNumber(pickField(index, ['LIVING_AREA']))).toBe(1410)
  })

  it('matches a year-stamped column by shape', () => {
    const index = indexRecord({ FY2004_TOTAL: ' $210,000.00 ' })
    expect(parseNumber(pickField(index, ['TOTAL_VALUE'], /^FY\d+TOTAL$/))).toBe(210_000)
  })

  it('maps a row into the shape the rest of the app uses', () => {
    const property = mapRow(
      {
        PID: '0101234000',
        ST_NUM: '3',
        ST_NAME: 'WESTFORD ST',
        CITY: 'ALLSTON',
        ZIP_CODE: '02134',
        LU: 'R1',
        LU_DESC: 'SINGLE FAM DWELLING',
        LIVING_AREA: '1,410',
        YR_BUILT: '1911',
        TOTAL_VALUE: '$902,600',
        GROSS_TAX: '11,192',
      },
      2026,
    )
    expect(property).not.toBeNull()
    expect(property!.tv).toBe(902_600)
    expect(property!.la).toBe(1410)
    expect(property!.areaSrc).toBe('living')
    expect(property!.addr).toBe('3 WESTFORD ST, ALLSTON')
    expect(property!.fy).toBe(2026)
  })

  it('falls back to gross area and remembers that it did', () => {
    const property = mapRow(
      { PID: '1', ST_NAME: 'A ST', TOTAL_VALUE: '100000', LIVING_AREA: '0', GROSS_AREA: '2000' },
      2026,
    )
    expect(property!.areaSrc).toBe('gross')
    expect(property!.la).toBe(2000)
  })

  it('refuses a record with no value, id or address', () => {
    expect(mapRow({ ST_NAME: 'A ST', TOTAL_VALUE: '100000' }, 2026)).toBeNull()
    expect(mapRow({ PID: '1', ST_NAME: 'A ST', TOTAL_VALUE: '0' }, 2026)).toBeNull()
  })
})

describe('fetching a whole cohort', () => {
  const page = (records: unknown[], total: number) => ({
    ok: true,
    json: async () => ({ success: true, result: { total, fields: [{ id: 'PID' }], records } }),
  })

  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('a malformed created date cannot outrank a table named for its fiscal year', async () => {
    // Before the full format was checked, '2027-01-01Tgarbage' read as 2027
    // and this unnamed table won over the real FY2026 one.
    vi.resetModules()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          success: true,
          result: {
            resources: [
              { id: 'real', name: 'fy2026-property-assessment.csv', datastore_active: true },
              { id: 'bad', name: 'fullpropassess.csv', created: '2027-01-01Tgarbage', datastore_active: true },
              { id: 'worse', name: 'fullpropassess.csv', created: '2028-02-30', datastore_active: true },
              { id: 'offset', name: 'fullpropassess.csv', created: '2029-01-01T00:00:00+14:01', datastore_active: true },
              { id: 'offset2', name: 'fullpropassess.csv', created: '2030-01-01T00:00:00-1459', datastore_active: true },
            ],
          },
        }),
      })),
    )
    const { resolveAssessmentResource } = await import('../ckan')
    expect(await resolveAssessmentResource()).toEqual({ resourceId: 'real', fiscalYear: 2026 })
  })

  it('pages until the match is exhausted', async () => {
    // A truncated cohort is biased rather than small: row order follows the
    // parcel id, which runs ward by ward.
    const rows = Array.from({ length: 12 }, (_, i) => ({ PID: String(i) }))
    const fetchMock = vi.fn(async (url: URL | string) => {
      const offset = Number(new URL(String(url)).searchParams.get('offset') ?? 0)
      return page(rows.slice(offset, offset + 5), rows.length)
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await datastoreSearchAll(
      { resourceId: 'r' },
      { pageSize: 5, maxRecords: 100 },
    )
    expect(result.records).toHaveLength(12)
    expect(result.complete).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('says so when it had to stop short', async () => {
    const fetchMock = vi.fn(async () =>
      page(Array.from({ length: 5 }, (_, i) => ({ PID: String(i) })), 10_000),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await datastoreSearchAll({ resourceId: 'r' }, { pageSize: 5, maxRecords: 10 })
    expect(result.complete).toBe(false)
  })

  it('turns a failed request into a sentence a resident can act on', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503, json: async () => ({}) }))
    await expect(datastoreSearchAll({ resourceId: 'r' }, { maxRecords: 10 })).rejects.toThrow(
      /City of Boston/,
    )
  })
})
