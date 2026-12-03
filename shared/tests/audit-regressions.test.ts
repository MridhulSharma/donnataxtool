/**
 * Permanent regressions for the independent A-01 contract audit (findings
 * B1–B5, N1–N4). Each test names the attack it closes. The audit's own suite
 * is kept outside the repository, unmodified; where its assertions pinned a
 * behaviour this round deliberately changed, the stronger replacement is
 * here and says so.
 */
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_SCHEMAS,
  LIMITS,
  canonicalJson,
  contentDigest,
  deriveLookupConclusion,
  parseContractJson,
  safeParseContract,
  sha256Hex,
  utf8Bytes,
  utf8ByteLength,
  type ContractName,
  type SourceOutcome,
} from '../contracts'
import { FIXTURES, fixtureById } from '../fixtures'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any
const data = (id: string): Loose => structuredClone(fixtureById(id).data)
const event = () => data('f14-verified-result-event')
const accepts = (name: ContractName, value: unknown) => {
  const parsed = safeParseContract(name, value)
  expect(parsed.ok ? [] : parsed.issues).toEqual([])
}
const rejects = (name: ContractName, value: unknown, path?: RegExp) => {
  const parsed = safeParseContract(name, value)
  expect(parsed.ok).toBe(false)
  if (!parsed.ok && path) expect(parsed.issues.map((i) => i.path).join(' | ')).toMatch(path)
  return parsed
}

/** What a forger with write access could do: recompute every digest over altered content. */
function rebind(e: Loose): Loose {
  const cited = new Set(e.claims.flatMap((c: Loose) => c.evidenceIds))
  e.verification.binding = {
    method: 'rfc8785-sha256',
    claims: e.claims.map((c: Loose) => ({ claimId: c.claimId, digest: contentDigest(c) })),
    evidence: e.evidence.filter((x: Loose) => cited.has(x.evidenceId)).map((x: Loose) => ({ evidenceId: x.evidenceId, digest: contentDigest(x) })),
  }
  return e
}

/* ------------------------------------------------------------------ */

describe('B1: the parsers never throw', () => {
  const names = Object.keys(CONTRACT_SCHEMAS) as ContractName[]
  const cyclic: Loose = { a: 1 }
  cyclic.self = cyclic
  const deep: Loose = {}
  let at = deep
  for (let i = 0; i < 100; i++) at = at.next = {}
  const hostile: [string, () => unknown][] = [
    ['empty array', () => []],
    ['empty object', () => ({})],
    ['null', () => null],
    ['undefined', () => undefined],
    ['bigint', () => 10n],
    ['symbol', () => Symbol('x')],
    ['function', () => () => 1],
    ['Date', () => new Date()],
    ['Map', () => new Map()],
    ['cycle', () => cyclic],
    ['deep nesting', () => deep],
    ['symbol key', () => ({ [Symbol('k')]: 1 })],
    ['array of empties', () => [{}, [], null]],
    ['class instance', () => new (class Thing { contractVersion = '0.2' })()],
    ['throwing getter', () => ({ get contractVersion() { throw new Error('getter') } })],
    ['throwing getter in a stream item', () => [{ get type() { throw new Error('getter') } }]],
    ['throwing proxy', () => new Proxy({}, { get() { throw new Error('trap') }, ownKeys() { throw new Error('trap') }, getPrototypeOf() { throw new Error('trap') } })],
    ['proxy array', () => new Proxy([], { get() { throw new Error('trap') } })],
  ]
  for (const name of names) {
    for (const [label, make] of hostile) {
      it(`${name}: ${label} returns a failure`, () => {
        let result: unknown
        expect(() => { result = safeParseContract(name, make()) }).not.toThrow()
        expect(result).toMatchObject({ ok: false })
      })
    }
  }

  it('an empty stream is a schema failure, from an object or from JSON', () => {
    expect(safeParseContract('AgentEventStream', [])).toMatchObject({ ok: false, code: 'invalid-schema' })
    expect(parseContractJson('AgentEventStream', '[]')).toMatchObject({ ok: false, code: 'invalid-schema' })
  })

  it('never runs a getter: an accessor is refused unread', () => {
    let ran = 0
    const request = data('f00-client-start-request')
    Object.defineProperty(request, 'message', { enumerable: true, get: () => { ran++; return 'hi' } })
    expect(safeParseContract('ClientRequest', request)).toMatchObject({ ok: false, code: 'invalid-schema', issues: [{ code: 'not_plain_data' }] })
    const stream = data('f16-full-stream-above-range')
    Object.defineProperty(stream[0], 'contractVersion', { enumerable: true, get: () => { ran++; return '0.2' } })
    expect(safeParseContract('AgentEventStream', stream).ok).toBe(false)
    expect(ran).toBe(0)
  })

  it('a proxy whose traps throw becomes uninspectable_input, and the exception is discarded', () => {
    const parsed = safeParseContract('ClientRequest', new Proxy({}, { ownKeys() { throw new Error('SECRET trap message') } }))
    expect(parsed).toMatchObject({ ok: false, code: 'invalid-schema' })
    expect(JSON.stringify(parsed)).not.toContain('SECRET')
  })

  it('keeps an unsupported version apart from a malformed message', () => {
    const wrongVersion = data('f00-client-start-request')
    wrongVersion.contractVersion = '9.9'
    expect(safeParseContract('ClientRequest', wrongVersion)).toMatchObject({ ok: false, code: 'unsupported-contract-version' })
    const malformed = data('f00-client-start-request')
    malformed.requestedFiscalYear = 'soon'
    expect(safeParseContract('ClientRequest', malformed)).toMatchObject({ ok: false, code: 'invalid-schema' })
    const stream = data('f16-full-stream-above-range')
    stream[4].contractVersion = '0.1'
    expect(safeParseContract('AgentEventStream', stream)).toMatchObject({ ok: false, code: 'unsupported-contract-version', issues: [{ path: '4.contractVersion' }] })
  })

  it('the raw schemas do not throw on an empty stream or empty objects either', () => {
    for (const name of names) {
      for (const value of [[], {}, [{}], null]) expect(() => CONTRACT_SCHEMAS[name].safeParse(value)).not.toThrow()
    }
  })

  it('every refinement survives any field replaced by any wrong shape', () => {
    // Mutation sweep: each fixture, each path (sampled for the largest), each wrong shape.
    const wrong = [null, [], {}, '', 0, -1]
    let checked = 0
    for (const fixture of FIXTURES) {
      const name = fixture.fixture.contract
      const values = fixture.fixture.many ? (fixture.data as unknown[]) : [fixture.data]
      for (const value of values) {
        const paths: (string | number)[][] = []
        const walk = (v: unknown, path: (string | number)[]) => {
          paths.push(path)
          if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]))
          else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, [...path, k]))
        }
        walk(value, [])
        const step = Math.max(1, Math.floor(paths.length / 150))
        for (let p = 0; p < paths.length; p += step) {
          for (const w of wrong) {
            const copy: Loose = structuredClone(value)
            const path = paths[p]
            let mutated: Loose = w
            if (path.length > 0) {
              let parent = copy
              for (const k of path.slice(0, -1)) parent = parent[k]
              parent[path[path.length - 1]] = w
              mutated = copy
            }
            // The raw schema, not the wrapper: a refinement that throws must not hide behind try/catch.
            expect(() => CONTRACT_SCHEMAS[name].safeParse(mutated)).not.toThrow()
            checked++
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5000)
  }, 60_000)
})

/* ------------------------------------------------------------------ */

describe('B2: one identity, one object, exactly the verified set', () => {
  it('refuses a duplicate claim id, even an identical copy', () => {
    const replaced = event()
    replaced.claims[0] = structuredClone(replaced.claims[1])
    rejects('AgentEvent', replaced, /claims\.1\.claimId/)
    const doubled = event()
    doubled.claims.push(structuredClone(doubled.claims[0]))
    rejects('AgentEvent', doubled, /claimId/)
  })

  it('refuses a duplicate evidence id, even an identical copy, in publications and in evidence-collected', () => {
    const published = event()
    published.evidence.push(structuredClone(published.evidence[0]))
    rejects('AgentEvent', published, /evidence\.5\.evidenceId/)
    const collected = data('f16-full-stream-above-range')[3]
    collected.evidence.push(structuredClone(collected.evidence[0]))
    rejects('AgentEvent', collected, /evidence\.4\.evidenceId/)
    const partial = data('f09b-partial-result-conflict')
    partial.evidence.push(structuredClone(partial.evidence[1]))
    rejects('AgentEvent', partial, /evidenceId/)
  })

  it('refuses a verification covering more claims than are published', () => {
    const e = event()
    e.claims.pop()
    rejects('AgentEvent', e, /verification\.claimIds/)
  })

  it('refuses a published claim substituted after verification, though every id still matches', () => {
    const e = event()
    e.claims[1].low.amount = 1
    rejects('AgentEvent', e, /claims\.1$/)
  })

  it('refuses cited evidence altered after verification', () => {
    const e = event()
    e.evidence[0].data.assessedTotal = 1
    rejects('AgentEvent', e, /claims\.0\.evidenceIds\.0/)
  })

  it('a duplicate inside the verification binding is refused', () => {
    const v = event().verification
    v.binding.evidence.push(structuredClone(v.binding.evidence[0]))
    rejects('VerificationResult', v, /binding\.evidence/)
    const w = event().verification
    w.binding.claims.push(structuredClone(w.binding.claims[0]))
    rejects('VerificationResult', w, /binding\.claims/)
  })

  it('a consistent binding is NOT authentication: recomputed digests over altered content parse', () => {
    // The schema proves consistency only. A-08 must use the verification it
    // obtained from the verifier and compare it with its own trusted store.
    const forged = rebind(event())
    forged.claims[1].low.amount = 1
    rejects('AgentEvent', forged)
    accepts('AgentEvent', rebind(forged))
  })
})

/* ------------------------------------------------------------------ */

describe('B3: an explanation is published only with its own semantic approval', () => {
  it('the f14 explanation carries a passing semantic finding bound to its exact text', () => {
    const e = event()
    const explained = e.claims.filter((c: Loose) => c.explanation)
    expect(explained).toHaveLength(1)
    const finding = e.verification.findings.find((f: Loose) => f.layer === 'semantic')
    expect(finding).toMatchObject({ claimId: explained[0].claimId, verdict: 'pass', explanationDigest: contentDigest(explained[0].explanation) })
  })

  it('refuses an explanation added to a claim the critic never saw', () => {
    const e = event()
    e.claims[0].explanation = { untrusted: true, text: 'You will win. You should sue.' }
    rejects('AgentEvent', rebind(e), /claims\.0\.explanation/)
  })

  it('refuses an approved explanation moved to another claim', () => {
    const e = event()
    const position = e.claims.findIndex((c: Loose) => c.explanation)
    e.claims[0].explanation = e.claims[position].explanation
    rejects('AgentEvent', rebind(e), /claims\.0\.explanation/)
  })

  it('refuses an approved explanation edited after approval, even with the claim digest recomputed', () => {
    const e = event()
    const position = e.claims.findIndex((c: Loose) => c.explanation)
    e.claims[position].explanation.text += ' You should definitely appeal.'
    rejects('AgentEvent', rebind(e), new RegExp(`claims\\.${position}\\.explanation`))
  })

  it('refuses a semantic finding that rejected, though the layer status says pass', () => {
    const v = event().verification
    const f = v.findings.find((x: Loose) => x.layer === 'semantic')
    f.verdict = 'reject'
    f.reasons = ['inappropriate-legal-advice']
    rejects('VerificationResult', v, /semantic\.status|status/)
  })

  it('a critic that ran names its version and rules on something', () => {
    const noVersion = event().verification
    noVersion.semantic.criticVersion = null
    rejects('VerificationResult', noVersion, /semantic\.criticVersion/)
    const noFindings = event().verification
    noFindings.findings = noFindings.findings.filter((f: Loose) => f.layer === 'deterministic')
    rejects('VerificationResult', noFindings, /findings/)
  })

  it('a semantic finding names a digest, a deterministic one does not', () => {
    const v = event().verification
    v.findings.find((f: Loose) => f.layer === 'semantic').explanationDigest = null
    rejects('VerificationResult', v, /explanationDigest/)
    const w = event().verification
    w.findings[0].explanationDigest = 'a'.repeat(64)
    rejects('VerificationResult', w, /explanationDigest/)
  })

  it('a semantic finding for a claim with no explanation is refused in a publication', () => {
    const e = event()
    e.verification.findings.push({ claimId: e.claims[0].claimId, layer: 'semantic', verdict: 'pass', reasons: [], evidenceIds: [], explanationDigest: 'b'.repeat(64) })
    rejects('AgentEvent', e, /claims\.0/)
  })

  it('REPLACES audit "prose with no semantic run is structurally allowed": that prose is now refused', () => {
    const e = event()
    e.verification.semantic = { status: 'not-run', criticVersion: null }
    e.verification.findings = e.verification.findings.filter((f: Loose) => f.layer === 'deterministic')
    rejects('AgentEvent', e, /explanation/)
  })

  it('the structured-only path: no explanations, critic not run, publishes', () => {
    const e = event()
    e.claims.forEach((c: Loose) => delete c.explanation)
    e.verification.semantic = { status: 'not-run', criticVersion: null }
    e.verification.findings = e.verification.findings.filter((f: Loose) => f.layer === 'deterministic')
    accepts('AgentEvent', rebind(e))
  })
})

/* ------------------------------------------------------------------ */

describe('B4: negative outcomes are trusted evidence', () => {
  const local = (status: string, extra: object = {}): SourceOutcome =>
    ({ source: 'local-extract', status, ...extra }) as SourceOutcome
  const city = (status: string, extra: object = {}): SourceOutcome =>
    ({ source: 'analyze-boston-ckan', status, ...extra }) as SourceOutcome
  const ds = { source: 'synthetic-fixture', datasetVersion: 'x.fy2026', fiscalYear: 2026, valuationDate: '2025-01-01', hasSalePrices: true }

  it('derives the conclusion by the published rule', () => {
    expect(deriveLookupConclusion([local('found', { dataset: ds })])).toBe('found')
    expect(deriveLookupConclusion([local('absent', { dataset: ds }), city('found', { dataset: ds })])).toBe('found')
    expect(deriveLookupConclusion([local('absent', { dataset: ds }), city('absent', { dataset: ds })])).toBe('absent-from-authoritative-source')
    expect(deriveLookupConclusion([local('absent', { dataset: ds })])).toBe('absence-not-established')
    expect(deriveLookupConclusion([local('absent', { dataset: ds }), city('unavailable', { reason: 'timeout' })])).toBe('absence-not-established')
    expect(deriveLookupConclusion([local('absent', { dataset: ds }), city('incomplete', { reason: 'results-truncated' })])).toBe('absence-not-established')
    expect(deriveLookupConclusion([local('year-unavailable', { availableFiscalYears: [2026] }), city('year-unavailable', { availableFiscalYears: [2026] })])).toBe('requested-year-unavailable')
    expect(deriveLookupConclusion([local('absent', { dataset: ds }), city('year-unavailable', { availableFiscalYears: [2026] })])).toBe('absence-not-established')
    expect(deriveLookupConclusion([local('not-searched', { reason: 'outside-coverage' }), city('absent', { dataset: ds })])).toBe('absent-from-authoritative-source')
  })

  it('a local miss alone can never be published as absent', () => {
    const outcome = data('f07e-citywide-unreachable-outcome')
    outcome.data.conclusion = 'absent-from-authoritative-source'
    rejects('Evidence', outcome, /data\.conclusion/)
    const localOnly = data('f07a-parcel-not-found-outcome')
    localOnly.data.sources = localOnly.data.sources.slice(0, 1)
    rejects('Evidence', localOnly, /data\.conclusion/)
  })

  it('a local miss says it is not a citywide miss; an unestablished absence says so', () => {
    const a = data('f07a-parcel-not-found-outcome')
    a.limitations = a.limitations.filter((l: string) => l !== 'local-absence-not-citywide')
    rejects('Evidence', a, /limitations/)
    const b = data('f07e-citywide-unreachable-outcome')
    b.limitations = b.limitations.filter((l: string) => l !== 'absence-not-established')
    rejects('Evidence', b, /limitations/)
  })

  it('a source outcome is about the requested year and names each source once', () => {
    const year = data('f07a-parcel-not-found-outcome')
    year.data.sources[1].dataset = { ...year.data.sources[1].dataset, fiscalYear: 2025, valuationDate: '2024-01-01' }
    rejects('Evidence', year, /sources\.1\.dataset\.fiscalYear/)
    const twice = data('f07a-parcel-not-found-outcome')
    twice.data.sources[1].source = 'local-extract'
    rejects('Evidence', twice, /sources\.1/)
    const listed = data('f06b-year-mismatch-outcome')
    listed.data.sources[0].availableFiscalYears.push(2027)
    rejects('Evidence', listed, /availableFiscalYears/)
  })

  it('a failed lookup cites its one outcome; no other failure cites one', () => {
    for (const id of ['f06-year-mismatch', 'f07a-parcel-not-found', 'f07e-citywide-unreachable']) {
      const r = data(id)
      r.result.evidenceIds = []
      rejects('ToolResult', r, /result\.evidenceIds/)
    }
    const sales = data('f07c-sales-unavailable')
    sales.result.evidenceIds = ['ev_f07a_outcome']
    rejects('ToolResult', sales, /result\.evidenceIds/)
  })

  it('a successful lookup carries exactly one outcome, concluding found, from the same call', () => {
    const none = data('f01-lookup-success')
    none.result.evidence = none.result.evidence.filter((e: Loose) => e.type !== 'parcel-lookup-outcome')
    rejects('ToolResult', none)
    const other = data('f01-lookup-success')
    other.result.evidence[1].provenance.toolCallId = 'call_fixture9999'
    rejects('ToolResult', other, /provenance\.toolCallId/)
  })

  it('end to end: a supported not-found publishes, an unsupported one is refused', () => {
    accepts('AgentEvent', data('f17a-not-found-verified-result'))
    const rejection = data('f17c-not-found-rejection')
    accepts('VerificationResult', rejection)
    expect(rejection).toMatchObject({ status: 'reject', findings: [{ reasons: ['unsupported-conclusion'] }] })
    // the rejection is bound to the claim and evidence it ruled on
    expect(rejection.binding.claims[0].digest).toBe(contentDigest(data('f17b-unsupported-not-found-claim')))
    expect(rejection.binding.evidence[0].digest).toBe(contentDigest(data('f07e-citywide-unreachable-outcome')))
  })

  it('a not-found claim cannot conclude found, and states years only for a year gap', () => {
    const c = data('f17b-unsupported-not-found-claim')
    accepts('Claim', c)
    rejects('Claim', { ...c, conclusion: 'found' })
    rejects('Claim', { ...c, availableFiscalYears: [2025] }, /availableFiscalYears/)
    rejects('Claim', { ...c, conclusion: 'requested-year-unavailable' }, /availableFiscalYears/)
  })

  it('abstention subjects have trusted evidence: no free-floating lookup subjects', () => {
    const c = data('f18-insufficient-sales-verified-result').claims[0]
    rejects('Claim', { ...c, subject: 'parcel-lookup' })
    rejects('Claim', { ...c, subject: 'requested-fiscal-year' })
    accepts('AgentEvent', data('f18-insufficient-sales-verified-result'))
  })

  it('the timeline abstention is evidence, with no dates and no inputs', () => {
    const awaiting = data('f11d-timeline-awaiting-filing-date')
    accepts('Evidence', awaiting)
    rejects('Evidence', { ...awaiting, data: { ...awaiting.data, filedOn: '2027-01-20' } })
    awaiting.provenance.inputs = ['ev_f11_filed']
    rejects('Evidence', awaiting, /provenance\.inputs/)
    const success = data('f11c-timeline-from-filing-date')
    success.result.evidence[0].data = { status: 'awaiting-filing-date' }
    success.result.evidence[0].provenance.inputs = []
    rejects('ToolResult', success)
  })
})

/* ------------------------------------------------------------------ */

describe('B5: comparable sufficiency', () => {
  const tooFew = () => data('f05a-valuation-insufficient-sales')

  it('too few means found < needed', () => {
    for (const found of [3, 4, 8]) rejects('ToolResult', { ...tooFew(), result: { ...tooFew().result, found } }, /result\.found/)
    for (const found of [0, 1, 2]) accepts('ToolResult', { ...tooFew(), result: { ...tooFew().result, found } })
    rejects('ToolResult', { ...tooFew(), result: { ...tooFew().result, found: null } }, /result\.found/)
  })

  it('each tool states its own minimum: sales 3, equity 5', () => {
    rejects('ToolResult', { ...tooFew(), result: { ...tooFew().result, needed: 5, found: 4 } }, /result\.needed/)
    const equity = { ...tooFew(), tool: 'assess', result: { ...tooFew().result, needed: 5, found: 4 } }
    accepts('ToolResult', equity)
    rejects('ToolResult', { ...equity, result: { ...equity.result, needed: 3, found: 2 } }, /result\.needed/)
    const claim = data('f18-insufficient-sales-verified-result').claims[0]
    rejects('Claim', { ...claim, needed: 5 }, /needed/)
    accepts('Claim', { ...claim, subject: 'equity-comparison', found: 4, needed: 5 })
    rejects('Claim', { ...claim, found: 3 }, /found/)
  })

  it('the abstention record is pinned to the sales minimum', () => {
    const record = data('f05b-valuation-abstention-evidence')
    record.data.minimumRequired = 5
    rejects('Evidence', record, /minimumRequired/)
  })

  it('reasons that count nothing carry no counts; every abstention cites its one record', () => {
    const timeline = data('f11a-timeline-needs-filing-date')
    rejects('ToolResult', { ...timeline, result: { ...timeline.result, found: 0, needed: 1 } }, /result\.found/)
    rejects('ToolResult', { ...timeline, result: { ...timeline.result, evidenceIds: [] } }, /result\.evidenceIds/)
    rejects('ToolResult', { ...tooFew(), result: { ...tooFew().result, evidenceIds: [] } }, /result\.evidenceIds/)
  })

  it('one comparable parcel counts once', () => {
    const r = data('f02-valuation-above-range')
    const d = r.result.evidence[0].data
    d.comparables[1] = { ...d.comparables[1], parcelId: d.comparables[0].parcelId }
    rejects('ToolResult', r, /comparables\.1\.parcelId/)
  })

  it('the count is the length of the list', () => {
    const r = data('f02-valuation-above-range')
    r.result.evidence[0].data.comparables.pop()
    rejects('ToolResult', r, /comparable/)
  })
})

/* ------------------------------------------------------------------ */

describe('N1: diagnostics never reflect input', () => {
  const secret = 'SECRET_ACCOUNT_123'
  const dump = (r: unknown) => JSON.stringify(r)

  it('does not echo an unexpected key, at the root or nested', () => {
    const root = data('f00-client-start-request')
    root[secret] = 'x'
    const parsed = rejects('ClientRequest', root)
    expect(dump(parsed)).not.toContain(secret)
    expect(parsed.ok || parsed.issues[0]).toMatchObject({ code: 'unrecognized_keys', message: 'Unexpected field(s) present. (1)' })
    const nested = data('f00-client-start-request')
    nested.parcelQuery[secret] = 'x'
    nested.parcelQuery['also-' + secret] = 'y'
    const twice = rejects('ClientRequest', nested)
    expect(dump(twice)).not.toContain(secret)
    expect(dump(twice)).toContain('(2)')
  })

  it('does not echo an input value', () => {
    for (const [field, value] of [['message', 7], ['requestedFiscalYear', secret], ['type', secret]] as const) {
      const request = data('f00-client-start-request')
      request[field] = value
      expect(dump(rejects('ClientRequest', request))).not.toContain(secret)
    }
    const tool = data('f07a-parcel-not-found-request')
    tool.tool = secret
    expect(dump(rejects('ToolCallRequest', tool))).not.toContain(secret)
    const parcel = data('f00-client-start-request')
    parcel.parcelQuery.parcelId = '12345SECRET'
    expect(dump(rejects('ClientRequest', parcel))).not.toContain('SECRET')
  })

  it('does not echo through JSON parsing either', () => {
    const body = JSON.stringify({ ...data('f00-client-start-request'), [secret]: secret })
    expect(dump(parseContractJson('ClientRequest', body))).not.toContain(secret)
    expect(dump(parseContractJson('ClientRequest', `{"${secret}":`))).not.toContain(secret)
  })

  it('reports at most the configured number of issues', () => {
    const parsed = safeParseContract('AgentEvent', { ...event(), claims: Array.from({ length: 40 }, () => ({})) })
    expect(!parsed.ok && parsed.issues.length).toBeLessThanOrEqual(LIMITS.validationIssuesReported)
  })
})

/* ------------------------------------------------------------------ */

describe('N2: size limits belong to the transport', () => {
  it('REPLACES audit "direct object API does not enforce message byte cap": same claim, with unique evidence ids', () => {
    // The audit built its oversized event from one permit object 50 times,
    // which B2 now refuses for duplicate ids. With unique ids the documented
    // limit is unchanged: per-field bounds only on objects, the byte cap on JSON.
    const e = event()
    Object.assign(e, { type: 'partial-result', claims: [], verification: null, incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 1 } })
    const permit = data('f01-lookup-success').result.evidence.find((x: Loose) => x.type === 'permits')
    permit.data.permits = Array.from({ length: 50 }, () => ({ ...permit.data.permits[0], description: { untrusted: true, text: '😀'.repeat(250) }, workType: { untrusted: true, text: '😀'.repeat(250) } }))
    e.evidence = Array.from({ length: 50 }, (_, i) => ({ ...permit, evidenceId: `ev_permits_${String(i).padStart(3, '0')}` }))
    expect(utf8ByteLength(JSON.stringify(e))).toBeGreaterThan(LIMITS.messageBytes)
    accepts('AgentEvent', e)
    expect(parseContractJson('AgentEvent', JSON.stringify(e))).toMatchObject({ ok: false, code: 'payload-too-large' })
  })
})

/* ------------------------------------------------------------------ */

describe('N3: fixtures are a closed, consistent world', () => {
  const evidenceById = new Map<string, Loose>()
  const references: [string, string][] = []
  const walk = (v: Loose, where: string, key?: string): void => {
    if (Array.isArray(v)) {
      if (key === 'evidenceIds' || key === 'inputs') v.forEach((id: string) => references.push([where, id]))
      v.forEach((x) => walk(x, where))
    } else if (v && typeof v === 'object') {
      if (typeof v.evidenceId === 'string' && typeof v.type === 'string' && v.provenance) {
        const prior = evidenceById.get(v.evidenceId)
        if (prior) expect([where, contentDigest(v)]).toEqual([where, contentDigest(prior)])
        evidenceById.set(v.evidenceId, v)
      }
      for (const [k, x] of Object.entries(v)) walk(x, where, k)
    }
  }
  FIXTURES.forEach((f) => walk(f.data, f.fixture.id))

  it('an evidence id means the same content in every fixture (identities are immutable)', () => {
    expect(evidenceById.size).toBeGreaterThan(20)
  })

  it('every evidence reference resolves, except the deliberately fabricated one in f12a', () => {
    const dangling = references.filter(([, id]) => !evidenceById.has(id))
    expect(dangling).toEqual([['f12a-rejected-claims', 'ev_does_not_exist']])
  })

  it('f10 reads an owner-occupied statement, not the floor-area one', () => {
    const leads = data('f10-exemption-lead').result.evidence[0]
    expect(leads.provenance.inputs).toEqual(['ev_f10_occupied'])
    expect(evidenceById.get('ev_f10_occupied')).toMatchObject({ type: 'homeowner-statement', data: { topic: 'owner-occupied' } })
  })

  it('nothing is issued before the facts it rests on were known', () => {
    for (const e of evidenceById.values()) {
      if (e.type === 'homeowner-statement') expect(e.issuedOn >= e.data.recordedOn).toBe(true)
      if (e.type === 'appeal-timeline' && e.data.status === 'computed') expect(e.issuedOn >= e.data.filedOn).toBe(true)
      for (const id of e.provenance.inputs ?? []) expect(evidenceById.get(id).issuedOn <= e.issuedOn).toBe(true)
    }
  })

  it('every published verification is bound to the content it publishes', () => {
    for (const id of ['f09b-partial-result-conflict', 'f14-verified-result-event', 'f17a-not-found-verified-result', 'f18-insufficient-sales-verified-result']) {
      const e = data(id)
      for (const c of e.claims) {
        expect(e.verification.binding.claims.find((b: Loose) => b.claimId === c.claimId).digest).toBe(contentDigest(c))
      }
    }
  })
})

/* ------------------------------------------------------------------ */

describe('content digest', () => {
  const hex = (text: string) => sha256Hex(utf8Bytes(text))

  it('is SHA-256 (FIPS 180-4 test vectors)', () => {
    expect(hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })

  it('agrees with WebCrypto across block boundaries and non-ASCII text', async () => {
    const samples = ['a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'é€😀\ud800x', JSON.stringify(event())]
    for (const s of samples) {
      const bytes = new TextEncoder().encode(s)
      expect(utf8Bytes(s)).toEqual(bytes)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      expect(sha256Hex(bytes)).toBe(Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''))
    }
  })

  it('is canonical: key order and absent optionals do not matter, values do', () => {
    expect(canonicalJson({ b: 1, a: [1, { d: 'x', c: null }] })).toBe('{"a":[1,{"c":null,"d":"x"}],"b":1}')
    expect(contentDigest({ a: 1, b: 2 })).toBe(contentDigest({ b: 2, a: 1 }))
    expect(contentDigest({ a: 1, b: undefined })).toBe(contentDigest({ a: 1 }))
    expect(contentDigest({ a: 1 })).not.toBe(contentDigest({ a: 2 }))
    expect(() => canonicalJson({ a: NaN })).toThrow()
  })
})
