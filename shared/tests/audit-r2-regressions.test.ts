/**
 * Permanent regressions for the second independent audit (R2-B1 sparse
 * arrays, R2-B2 lookup conclusions, R2-N1 RFC 8785 Unicode). The audit's own
 * suites are kept outside the repository, unmodified.
 */
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_SCHEMAS,
  LookupConclusion,
  canonicalJson,
  contentDigest,
  deriveLookupConclusion,
  isWellFormedUnicode,
  parseContractJson,
  safeParseContract,
  sha256Hex,
  type ContractName,
  type SourceOutcome,
} from '../contracts'
import { fixtureById } from '../fixtures'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any
const data = (id: string): Loose => structuredClone(fixtureById(id).data)
const issueCode = (name: ContractName, value: unknown) => {
  const parsed = safeParseContract(name, value)
  return parsed.ok ? 'ok' : parsed.issues[0]?.code
}

/**
 * A huge array behind a Proxy that counts every trap and throws past a small
 * budget. If the inspector ever iterated the declared length again, the test
 * would fail at once (the throw becomes `uninspectable_input`) instead of
 * hanging the runner for 2^32 steps.
 */
function bounded<T extends object>(target: T, budget = 200): { proxy: T; calls: () => number } {
  let calls = 0
  const spend = () => {
    if (++calls > budget) throw new Error('inspection was not bounded')
  }
  const proxy = new Proxy(target, {
    get: (t, k, r) => (spend(), Reflect.get(t, k, r)),
    getOwnPropertyDescriptor: (t, k) => (spend(), Reflect.getOwnPropertyDescriptor(t, k)),
    ownKeys: (t) => (spend(), Reflect.ownKeys(t)),
    has: (t, k) => (spend(), Reflect.has(t, k)),
    getPrototypeOf: (t) => (spend(), Reflect.getPrototypeOf(t)),
  })
  return { proxy, calls: () => calls }
}

/* ------------------------------------------------------------------ */

describe('R2-B1: arrays are dense and bounded before anything iterates them', () => {
  it('refuses Array(4294967295) in a bounded number of steps', () => {
    const { proxy, calls } = bounded(Array(4294967295))
    expect(issueCode('AgentEventStream', proxy)).toBe('not_plain_data')
    expect(calls()).toBeLessThan(10)
  })

  it('refuses a very large sparse array nested inside a plausible request', () => {
    const { proxy, calls } = bounded(Array(2 ** 32 - 1))
    const request = data('f00-client-start-request')
    request.message = proxy
    expect(issueCode('ClientRequest', request)).toBe('not_plain_data')
    expect(calls()).toBeLessThan(10)
    const stream = data('f16-full-stream-above-range')
    stream[3].evidence = bounded(Array(2 ** 31)).proxy
    expect(issueCode('AgentEventStream', stream)).toBe('not_plain_data')
  })

  it('refuses a sparse array whose only element sits at a high index', () => {
    const high: unknown[] = []
    high[4294967294] = data('f16-full-stream-above-range')[0]
    const { proxy, calls } = bounded(high)
    expect(issueCode('AgentEventStream', proxy)).toBe('not_plain_data')
    expect(calls()).toBeLessThan(10)
    const small: unknown[] = []
    small[1000] = 1
    expect(issueCode('Claim', small)).toBe('not_plain_data')
  })

  it('refuses small sparse arrays before the validator sees them', () => {
    expect(issueCode('AgentEventStream', Array(100))).toBe('not_plain_data')
    const holed = data('f16-full-stream-above-range')
    delete holed[4]
    expect(issueCode('AgentEventStream', holed)).toBe('not_plain_data')
    const event = data('f14-verified-result-event')
    event.claims[1].evidenceIds = ['ev_f02_valuation', , 'ev_f02_valuation'] // eslint-disable-line no-sparse-arrays
    expect(issueCode('AgentEvent', event)).toBe('not_plain_data')
  })

  it('refuses an accessor element without running it, and a non-enumerable one', () => {
    let ran = 0
    const event = data('f14-verified-result-event')
    Object.defineProperty(event.claims, '0', { enumerable: true, get: () => { ran++; return {} } })
    expect(issueCode('AgentEvent', event)).toBe('not_plain_data')
    expect(ran).toBe(0)
    const hidden = data('f14-verified-result-event')
    Object.defineProperty(hidden.claims, '0', { enumerable: false, value: hidden.claims[0] })
    expect(issueCode('AgentEvent', hidden)).toBe('not_plain_data')
  })

  it('refuses unexpected named properties on an array, even one standing in for a hole', () => {
    const named = data('f16-full-stream-above-range')
    named.extra = 'x'
    expect(issueCode('AgentEventStream', named)).toBe('not_plain_data')
    // Same key COUNT as a dense array, but index 2 is missing and 'x' takes its place.
    const swapped: Loose = [1, 2]
    swapped.length = 3
    swapped.x = 3
    expect(Reflect.ownKeys(swapped)).toHaveLength(4)
    expect(issueCode('Claim', swapped)).toBe('not_plain_data')
  })

  it('accepts dense arrays within bounds, and empty arrays where the schema allows them', () => {
    expect(safeParseContract('AgentEventStream', data('f16-full-stream-above-range')).ok).toBe(true)
    const empty = data('f09b-partial-result-conflict')
    empty.claims = []
    empty.evidence = []
    empty.verification = null
    expect(safeParseContract('AgentEvent', empty).ok).toBe(true)
    expect(issueCode('AgentEventStream', [])).toBe('too_small') // reaches the validator: an empty stream is a schema error
  })

  it('charges declared sizes against the aggregate value budget', () => {
    expect(issueCode('Claim', Array(300_000).fill(0))).toBe('not_plain_data')
    expect(issueCode('Claim', Array(299_999).fill(0))).not.toBe('not_plain_data')
    const wide: Record<string, number> = {}
    for (let i = 0; i < 300_001; i++) wide[`k${i}`] = 0
    expect(issueCode('Claim', wide)).toBe('not_plain_data')
    // Many medium arrays that each fit, but not together.
    expect(issueCode('Claim', Array.from({ length: 4 }, () => Array(80_000).fill(0)))).toBe('not_plain_data')
  })

  it('the raw schemas do not throw on sparse input either', () => {
    for (const name of Object.keys(CONTRACT_SCHEMAS) as ContractName[]) {
      expect(() => CONTRACT_SCHEMAS[name].safeParse(Array(50))).not.toThrow()
    }
  })
})

/* ------------------------------------------------------------------ */

describe('R2-B2: a lookup concludes only what its sources observed', () => {
  const ds = (source: string, fiscalYear = 2026) => ({
    source: 'synthetic-fixture',
    datasetVersion: `${source}.fy${fiscalYear}`,
    fiscalYear,
    valuationDate: `${fiscalYear - 1}-01-01`,
    hasSalePrices: source === 'local-extract',
  })
  const o = (source: 'local-extract' | 'analyze-boston-ckan', status: string, extra: object = {}): SourceOutcome =>
    ({
      source,
      status,
      ...(status === 'found' || status === 'absent'
        ? { dataset: ds(source) }
        : status === 'year-unavailable'
          ? { availableFiscalYears: [2025] }
          : status === 'unavailable'
            ? { reason: 'source-unreachable' }
            : status === 'incomplete'
              ? { reason: 'results-truncated' }
              : status === 'not-searched'
                ? { reason: 'outside-coverage' }
                : {}),
      ...extra,
    }) as SourceOutcome
  /** Outcome evidence for these sources, with exactly the limitations its conclusion requires. */
  const evidence = (sources: SourceOutcome[], conclusion: string) => {
    const e = data('f07a-parcel-not-found-outcome')
    const localAbsent = sources.some((s) => s.source === 'local-extract' && s.status === 'absent')
    e.limitations = [
      'synthetic-data',
      ...(localAbsent && conclusion !== 'found' ? ['local-absence-not-citywide'] : []),
      ...(conclusion === 'absence-not-established' ? ['absence-not-established'] : []),
    ]
    e.data = { sources, conclusion }
    return e
  }

  const matrix: [string, SourceOutcome[], string][] = [
    ['A local not searched, citywide year unavailable', [o('local-extract', 'not-searched'), o('analyze-boston-ckan', 'year-unavailable')], 'absence-not-established'],
    ['B local disabled, citywide year unavailable', [o('local-extract', 'not-searched', { reason: 'disabled' }), o('analyze-boston-ckan', 'year-unavailable')], 'absence-not-established'],
    ['C local unreachable, citywide year unavailable', [o('local-extract', 'unavailable'), o('analyze-boston-ckan', 'year-unavailable')], 'absence-not-established'],
    ['D local year unavailable, citywide unreachable', [o('local-extract', 'year-unavailable'), o('analyze-boston-ckan', 'unavailable')], 'absence-not-established'],
    ['E local year unavailable, citywide incomplete', [o('local-extract', 'year-unavailable'), o('analyze-boston-ckan', 'incomplete')], 'absence-not-established'],
    ['F both lack the year', [o('local-extract', 'year-unavailable'), o('analyze-boston-ckan', 'year-unavailable')], 'requested-year-unavailable'],
    ['G local lacks the year, citywide returns the record', [o('local-extract', 'year-unavailable'), o('analyze-boston-ckan', 'found')], 'found'],
    ['H citywide lacks the year, local returns the record', [o('local-extract', 'found'), o('analyze-boston-ckan', 'year-unavailable')], 'found'],
    ['I local absent, complete citywide search absent', [o('local-extract', 'absent'), o('analyze-boston-ckan', 'absent')], 'absent-from-authoritative-source'],
    ['J local absent, citywide not searched', [o('local-extract', 'absent'), o('analyze-boston-ckan', 'not-searched')], 'absence-not-established'],
    ['K local absent, citywide unreachable', [o('local-extract', 'absent'), o('analyze-boston-ckan', 'unavailable')], 'absence-not-established'],
    ['citywide year unavailable only (local not listed)', [o('analyze-boston-ckan', 'year-unavailable')], 'absence-not-established'],
    ['local year unavailable only (citywide not listed)', [o('local-extract', 'year-unavailable')], 'absence-not-established'],
    ['local absent only', [o('local-extract', 'absent')], 'absence-not-established'],
    ['local year unavailable, citywide absent', [o('local-extract', 'year-unavailable'), o('analyze-boston-ckan', 'absent')], 'absent-from-authoritative-source'],
  ]

  for (const [label, sources, expected] of matrix) {
    it(`${label} → ${expected}, and only that (M: no stronger conclusion)`, () => {
      expect(deriveLookupConclusion(sources)).toBe(expected)
      expect(safeParseContract('Evidence', evidence(sources, expected)).ok).toBe(true)
      for (const other of LookupConclusion.options.filter((c) => c !== expected)) {
        expect(safeParseContract('Evidence', evidence(sources, other)).ok).toBe(false)
      }
    })
  }

  it('L: duplicate or contradictory outcomes for one source are refused', () => {
    const twice = evidence([o('analyze-boston-ckan', 'found'), o('analyze-boston-ckan', 'absent')], 'found')
    expect(safeParseContract('Evidence', twice).ok).toBe(false)
    const same = evidence([o('local-extract', 'year-unavailable'), o('local-extract', 'year-unavailable')], 'absence-not-established')
    expect(safeParseContract('Evidence', same).ok).toBe(false)
  })

  it('end to end: an unresolved year search is published as unresolved', () => {
    const outcome = data('f19b-year-search-unresolved-outcome')
    expect(outcome.data).toMatchObject({
      conclusion: 'absence-not-established',
      sources: [{ source: 'local-extract', status: 'year-unavailable' }, { source: 'analyze-boston-ckan', status: 'unavailable' }],
    })
    expect(safeParseContract('ToolResult', data('f19-year-search-unresolved')).ok).toBe(true)
    const published = data('f19c-year-search-unresolved-verified-result')
    expect(safeParseContract('AgentEvent', published).ok).toBe(true)
    expect(published.claims[0]).toMatchObject({ type: 'parcel-lookup-outcome', conclusion: 'absence-not-established', availableFiscalYears: [] })
    // The outcome cannot be strengthened to "the year is unavailable".
    outcome.data.conclusion = 'requested-year-unavailable'
    outcome.limitations = ['synthetic-data']
    expect(safeParseContract('Evidence', outcome).ok).toBe(false)
  })
})

/* ------------------------------------------------------------------ */

describe('R2-N1: canonical JSON refuses invalid Unicode (RFC 8785 §3.2.2.2)', () => {
  const lone = ['\ud800', '\udc00', 'x\udeady', 'a\ud800', '\ud800\ud800', '\udc00\ud800', '😀\ud83d']

  it('detects unpaired surrogates exactly', () => {
    for (const s of lone) expect(isWellFormedUnicode(s)).toBe(false)
    for (const s of ['', 'abc', '😀', '𐐀', 'é', 'a\u0000b', '\n\r\t"\\', '€']) expect(isWellFormedUnicode(s)).toBe(true)
  })

  it('throws for an unpaired surrogate in a string, a key, or nested anywhere', () => {
    for (const s of lone) {
      expect(() => canonicalJson(s)).toThrow(TypeError)
      expect(() => canonicalJson({ text: s })).toThrow(TypeError)
      expect(() => canonicalJson({ [s]: 1 })).toThrow(TypeError)
      expect(() => canonicalJson([1, { a: [{ b: s }] }])).toThrow(TypeError)
      expect(() => contentDigest({ deep: { list: [s] } })).toThrow(TypeError)
    }
  })

  it('never normalises or replaces: valid text serialises exactly as JSON.stringify', () => {
    for (const s of ['😀', '𐐀', 'é', 'é', 'a\u0000b', '\n\r\t"\\', '  ', '\u007f']) {
      expect(canonicalJson({ [s]: s })).toBe(`{${JSON.stringify(s)}:${JSON.stringify(s)}}`)
    }
    expect(contentDigest({ a: 'é' })).not.toBe(contentDigest({ a: 'é' }))
  })

  it('valid Unicode digests agree with WebCrypto over the canonical UTF-8', async () => {
    for (const value of [{ s: '😀𐐀' }, { 'é': 'a\u0000b' }, { k: '\n"\\' }]) {
      const bytes = new TextEncoder().encode(canonicalJson(value))
      const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
      expect(contentDigest(value)).toBe(expected)
      expect(sha256Hex(bytes)).toBe(expected)
    }
  })

  it('the public parsers refuse invalid Unicode with a safe failure, never by throwing', () => {
    const request = data('f00-client-start-request')
    request.message = 'hi \ud800'
    expect(safeParseContract('ClientRequest', request)).toMatchObject({ ok: false, code: 'invalid-schema', issues: [{ code: 'invalid_unicode' }] })
    const key = data('f00-client-start-request')
    key['\udc00'] = 1
    expect(safeParseContract('ClientRequest', key)).toMatchObject({ ok: false, issues: [{ code: 'invalid_unicode' }] })
    const json = JSON.stringify(data('f00-client-start-request')).replace('"Is my assessment too high?"', '"x\\ud800y"')
    expect(json).toContain('\\ud800')
    expect(parseContractJson('ClientRequest', json)).toMatchObject({ ok: false, code: 'invalid-schema', issues: [{ code: 'invalid_unicode' }] })
    // A valid escape still parses.
    expect(parseContractJson('ClientRequest', json.replace('x\\ud800y', 'x\\ud83d\\ude00y\\u0000')).ok).toBe(true)
  })

  it('an invalid explanation in a publication is refused, through the parser and the raw schema alike', () => {
    const event = data('f14-verified-result-event')
    const claim = event.claims.find((c: Loose) => c.explanation)
    claim.explanation.text = 'Above the range \udc00'
    expect(safeParseContract('AgentEvent', event)).toMatchObject({ ok: false, issues: [{ code: 'invalid_unicode' }] })
    let raw: { success: boolean } | undefined
    expect(() => { raw = CONTRACT_SCHEMAS.AgentEvent.safeParse(event) }).not.toThrow()
    expect(raw?.success).toBe(false)
  })

  it('REPLACES audit "lone surrogate is accepted in contract text": contract text and canonical JSON now share one domain', () => {
    const record = data('f01-lookup-success').result.evidence[0]
    record.data.address = '\ud800'
    expect(safeParseContract('Evidence', record)).toMatchObject({ ok: false, issues: [{ code: 'invalid_unicode' }] })
    expect(() => contentDigest(record)).toThrow(TypeError)
  })
})
