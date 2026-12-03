import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  CalendarDate,
  ClaimId,
  EvidenceId,
  FiscalYear,
  isCalendarDate,
  ParcelId,
  UsdWhole,
  utf8ByteLength,
  valuationDateOf,
} from '../contracts'

describe('ParcelId', () => {
  it('accepts ten digits and keeps a leading zero', () => {
    const parsed = ParcelId.parse('0109990000')
    expect(parsed).toBe('0109990000')
    expect(parsed).toHaveLength(10)
    expect(ParcelId.safeParse('2201042000').success).toBe(true)
  })

  it.each([
    ['too short (Rabia GC-14)', '21011560'],
    ['too long', '22010420001'],
    ['leading space, not trimmed', ' 2201042000'],
    ['trailing space', '2201042000 '],
    ['hyphenated', '22-01042-000'],
    ['letters', '22010420OO'],
    ['full-width digits', '２２０１０４２０００'],
    ['empty', ''],
  ])('rejects a malformed id: %s', (_label, raw) => {
    expect(ParcelId.safeParse(raw).success).toBe(false)
  })

  it('rejects a number rather than repairing it, so a leading zero can never be lost', () => {
    expect(ParcelId.safeParse(109990000).success).toBe(false)
    expect(ParcelId.safeParse(2201042000).success).toBe(false)
  })

  it('is a branded type a raw string cannot satisfy', () => {
    expectTypeOf(ParcelId.parse('2201042000')).toMatchTypeOf<string>()
    // @ts-expect-error A plain string is not a ParcelId until it has been validated.
    const unvalidated: ParcelId = '2201042000'
    expect(unvalidated).toBeDefined()
  })
})

describe('CalendarDate', () => {
  it.each(['2026-12-02', '2024-02-29', '2000-02-29', '2027-02-01', '1999-12-31'])('accepts %s', (raw) => {
    expect(CalendarDate.safeParse(raw).success).toBe(true)
  })

  it.each([
    ['not a leap year', '2026-02-29'],
    ['century, not leap', '2100-02-29'],
    ['century, not leap (1900)', '1900-02-29'],
    ['April has 30 days', '2026-04-31'],
    ['month 13', '2026-13-01'],
    ['month 0', '2026-00-10'],
    ['day 0', '2026-01-00'],
    ['unpadded', '2026-4-1'],
    ['with a time', '2026-12-02T00:00:00Z'],
    ['slashes', '2026/12/02'],
    ['US order', '12-02-2026'],
  ])('rejects %s', (_label, raw) => {
    expect(CalendarDate.safeParse(raw).success).toBe(false)
  })

  it('rejects a Date object and a timestamp', () => {
    expect(CalendarDate.safeParse(new Date('2026-12-02')).success).toBe(false)
    expect(CalendarDate.safeParse(Date.UTC(2026, 11, 2)).success).toBe(false)
  })

  it('does not depend on the time zone it runs in', () => {
    // Pure arithmetic: the same answers in UTC, New York and Los Angeles.
    expect(isCalendarDate('2026-01-01')).toBe(true)
    expect(isCalendarDate('2025-12-31')).toBe(true)
    expect(valuationDateOf(2026)).toBe('2025-01-01')
  })
})

describe('FiscalYear', () => {
  it('is the integer year', () => {
    expect(FiscalYear.safeParse(2026).success).toBe(true)
  })

  it.each([
    ['string', '2026'],
    ['FY label', 'FY2026'],
    ['two digits', 26],
    ['fraction', 2026.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['null', null],
  ])('rejects %s', (_label, raw) => {
    expect(FiscalYear.safeParse(raw).success).toBe(false)
  })
})

describe('money and numbers', () => {
  it('accepts whole dollars and zero', () => {
    expect(UsdWhole.safeParse(0).success).toBe(true)
    expect(UsdWhole.safeParse(1_150_000).success).toBe(true)
  })

  it.each([
    ['negative', -1],
    ['cents', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['unsafe integer', 2 ** 53],
    ['numeric string', '1000'],
    ['null', null],
  ])('rejects %s', (_label, raw) => {
    expect(UsdWhole.safeParse(raw).success).toBe(false)
  })
})

describe('prefixed ids', () => {
  it('cannot be swapped between kinds', () => {
    expect(EvidenceId.safeParse('ev_f02_valuation').success).toBe(true)
    expect(ClaimId.safeParse('ev_f02_valuation').success).toBe(false)
    expect(EvidenceId.safeParse('clm_f14_range').success).toBe(false)
  })

  it('reject ids that are too short, too long or carry odd characters', () => {
    expect(EvidenceId.safeParse('ev_abc').success).toBe(false)
    expect(EvidenceId.safeParse(`ev_${'a'.repeat(65)}`).success).toBe(false)
    expect(EvidenceId.safeParse('ev_abc def').success).toBe(false)
    expect(EvidenceId.safeParse('ev_../../etc').success).toBe(false)
  })
})

describe('utf8ByteLength', () => {
  it('counts encoded bytes, not characters', () => {
    expect(utf8ByteLength('abc')).toBe(3)
    expect(utf8ByteLength('é')).toBe(2)
    expect(utf8ByteLength('€')).toBe(3)
    expect(utf8ByteLength('😀')).toBe(4)
  })
})
