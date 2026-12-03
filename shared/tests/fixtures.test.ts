import { describe, expect, it } from 'vitest'
import { safeParseContract } from '../contracts'
import { FIXTURES, fixtureById, loadFixture, loadFixtureMany } from '../fixtures'

describe('fixtures', () => {
  it.each(FIXTURES.map((f) => [f.fixture.id, f] as const))('%s parses as its declared contract', (_id, fixture) => {
    const values = fixture.fixture.many ? (fixture.data as unknown[]) : [fixture.data]
    expect(values.length).toBeGreaterThan(0)
    for (const value of values) {
      const parsed = safeParseContract(fixture.fixture.contract, value)
      expect(parsed.ok ? [] : parsed.issues).toEqual([])
    }
  })

  it('are all marked synthetic and have unique ids', () => {
    expect(FIXTURES.every((f) => f.fixture.synthetic === true)).toBe(true)
    const ids = FIXTURES.map((f) => f.fixture.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('cover every scenario the handoff promises', () => {
    const required = [
      'f01-lookup-success', // 1 successful lookup
      'f02-valuation-above-range', // 2
      'f03-valuation-within-range', // 3
      'f04-valuation-below-range', // 4
      'f05a-valuation-insufficient-sales', // 5
      'f06-year-mismatch', // 6
      'f07a-parcel-not-found', // 7
      'f08-record-discrepancy', // 8
      'f09a-case-state-conflict', // 9
      'f10-exemption-lead', // 10
      'f11a-timeline-needs-filing-date', // 11
      'f12b-verification-rejection', // 12
      'f13-clarification-event', // 13
      'f14-verified-result-event', // 14
      'f15-tool-failure-stream', // 15
      // negative outcomes (audit B4)
      'f06b-year-mismatch-outcome', // requested year held by no source
      'f06c-source-year-unavailable-lookup', // year missing locally, held citywide
      'f07a-parcel-not-found-outcome', // absent locally and citywide
      'f07b-citywide-lookup', // local miss, citywide hit
      'f07e-citywide-unreachable', // local miss, citywide unreachable: not a not-found
      'f11d-timeline-awaiting-filing-date', // the timeline abstention record
      'f17a-not-found-verified-result', // a supported not-found, published
      'f17c-not-found-rejection', // an unsupported not-found, refused
      'f18-insufficient-sales-verified-result', // a sales abstention, published
      // conservative source coverage (audit R2-B2)
      'f19-year-search-unresolved', // year missing locally, citywide unreachable
      'f19b-year-search-unresolved-outcome', // ...so absence-not-established
      'f19c-year-search-unresolved-verified-result', // published as unresolved
    ]
    for (const id of required) expect(() => fixtureById(id)).not.toThrow()
  })

  it('carry no field for a name, phone number, e-mail address or signature', () => {
    const forbidden = /^(owner|ownerName|name|fullName|phone|telephone|email|e-mail|signature|ssn)$/i
    const keys: string[] = []
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk)
      else if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
          keys.push(key)
          walk(child)
        }
      }
    }
    FIXTURES.forEach((f) => walk(f.data))
    expect(keys.filter((k) => forbidden.test(k))).toEqual([])
  })

  it('use only synthetic datasets', () => {
    // Every dataset object, wherever it sits, is a synthetic one. (A lookup
    // outcome names the ROLE a source plays, e.g. "local-extract"; its dataset
    // is still synthetic.)
    const datasets: unknown[] = []
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') {
        for (const [k, child] of Object.entries(v)) {
          if (k === 'dataset' && child !== null) datasets.push(child)
          walk(child)
        }
      }
    }
    FIXTURES.forEach((f) => walk(f.data))
    expect(datasets.length).toBeGreaterThan(20)
    for (const d of datasets) expect(d).toMatchObject({ source: 'synthetic-fixture' })
  })

  it('load typed through the public helpers', () => {
    const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream')
    expect(stream.at(-1)?.type).toBe('verified-result')
    const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')
    expect(claims).toHaveLength(4)
    expect(() => loadFixture('f16-full-stream-above-range', 'AgentEvent')).toThrow(/not one AgentEvent/)
  })
})
