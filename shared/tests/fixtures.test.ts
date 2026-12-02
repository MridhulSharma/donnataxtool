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
    const text = JSON.stringify(FIXTURES.map((f) => f.data))
    expect(text).not.toMatch(/"source":"(local-extract|analyze-boston-ckan)"/)
  })

  it('load typed through the public helpers', () => {
    const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream')
    expect(stream.at(-1)?.type).toBe('verified-result')
    const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')
    expect(claims).toHaveLength(4)
    expect(() => loadFixture('f16-full-stream-above-range', 'AgentEvent')).toThrow(/not one AgentEvent/)
  })
})
