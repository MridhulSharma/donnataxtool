/**
 * A-06 provider: configuration, pricing, normalization, privacy, timeouts,
 * cancellation, accounting and the C-03 critic seam. Scripted transports only:
 * no API key, no network, no paid call.
 */
import { types } from 'node:util'
import { describe, expect, it } from 'vitest'
import { InvestigationId, ToolName, type Claim } from '../../shared/contracts'
import type { ModelDecision } from '../agent/interfaces'
import { createDeterministicVerifier } from '../verification/deterministic'
import { createSemanticCritic, PROVIDER_INSTRUCTIONS, type CriticRequest } from '../verification/semantic'
import { F14, f14, STORE } from '../verification/testkit'
import {
  anthropicTransport,
  costOf,
  createProviderFactory,
  GENERATION_TOOLS,
  INPUT_FRAMING_TOKENS,
  loadProviderConfig,
  maximumCost,
  normalizeDecision,
  PRICING_TABLES,
  ProviderConfigurationError,
  ProviderFailure,
  readUsage,
  SessionAccount,
} from '.'
import { loadFixture } from '../../shared/fixtures'
import { safeParseContract } from '../../shared/contracts'
import { checkGenerationContext } from './privacy'
import {
  AUTH,
  config,
  control,
  ENV_OK,
  hang,
  INV,
  LIMITS_OK,
  LOCAL_DATASET,
  message,
  PARCEL,
  request,
  scripted,
  syntheticCase,
  SYNTHETIC_EVIDENCE,
  toolUse,
  type Reply,
} from './testkit'

const OPUS = PRICING_TABLES['anthropic-2026-11-03'].models['claude-opus-5-5']
const lookup = (id = 'toolu_01', parcelId = PARCEL) => toolUse(id, 'lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId } })
const reply = (content: unknown[], stop?: string, usage?: unknown): Reply => () => message(content, stop, usage)

function open(transport: ReturnType<typeof scripted>, auth = AUTH, limits = LIMITS_OK) {
  const factory = createProviderFactory({ config: config(), transport })
  const session = factory.openSession({ authorization: auth, callLimits: limits, mode: 'synthetic-demo' })
  return { factory, session, inv: session.forInvestigation(INV) }
}

/* ------------------------------------------------------------------ */

describe('configuration is trusted, complete and refused before any paid call', () => {
  it('loads a complete environment', () => {
    const c = config()
    expect(c).toMatchObject({ generationModel: 'claude-opus-5-5', criticModel: 'claude-sonnet-5-5', pricingVersion: 'anthropic-2026-11-03', effort: 'low', sessionMaxUsdMicros: 5_000_000 })
    expect(Object.isFrozen(c)).toBe(true)
  })

  for (const name of Object.keys(ENV_OK)) {
    it(`refuses a missing ${name}`, () => {
      expect(() => config({ [name]: undefined })).toThrow(ProviderConfigurationError)
      try {
        config({ [name]: undefined })
      } catch (e) {
        expect((e as ProviderConfigurationError).setting).toBe(name)
      }
    })
  }

  it.each([
    ['an unknown pricing version', { DONNA_AGENT_PRICING_VERSION: 'anthropic-1999-01-01' }],
    ['a model with no price', { DONNA_AGENT_GENERATION_MODEL: 'claude-haiku-4-5' }],
    ['an uppercase model id', { DONNA_AGENT_CRITIC_MODEL: 'Claude-Opus-5-5' }],
    ['a fractional budget', { DONNA_AGENT_SESSION_MAX_USD_MICROS: '1.5' }],
    ['a negative budget', { DONNA_AGENT_SESSION_MAX_USD_MICROS: '-1' }],
    ['a zero token limit', { DONNA_AGENT_MAX_OUTPUT_TOKENS: '0' }],
    ['an output limit over 128K', { DONNA_AGENT_MAX_OUTPUT_TOKENS: '128001' }],
    ['an unknown effort', { DONNA_AGENT_EFFORT: 'max' }],
    ['padded values', { DONNA_AGENT_GENERATION_MODEL: ' claude-opus-5-5' }],
    ['a browser-exposed key', { VITE_ANTHROPIC_API_KEY: 'x' }],
  ])('refuses %s', (_label, patch) => {
    expect(() => config(patch)).toThrow(ProviderConfigurationError)
  })

  it('never puts a secret in the configuration or an error', () => {
    const c = loadProviderConfig({ ...ENV_OK, ANTHROPIC_API_KEY: 'sk-ant-test-secret' })
    expect(JSON.stringify(c)).not.toContain('sk-ant')
    try {
      loadProviderConfig({ ...ENV_OK, VITE_SECRET_TOKEN: 'sk-ant-test-secret' })
    } catch (e) {
      expect(String(e)).not.toContain('sk-ant')
    }
  })
})

describe('pricing is integer microdollars, rounded up, each token charged once', () => {
  it('prices each category at its own rate', () => {
    expect(costOf({ inputTokens: 1_000_000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 }, OPUS)).toBe(4_000_000)
    expect(costOf({ inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 1_000_000, outputTokens: 0 }, OPUS)).toBe(200_000)
    expect(costOf({ inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 1_000_000 }, OPUS)).toBe(20_000_000)
    expect(costOf({ inputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 1, outputTokens: 0 }, OPUS)).toBe(5) // 4 + ceil(0.2)
  })

  it('the maximum takes every input token at the dearest input rate', () => {
    expect(maximumCost(1000, 1000, OPUS)).toBe(1000 * 8 + 1000 * 20)
  })

  it.each([
    [null], [{}], [{ input_tokens: 1 }], [{ input_tokens: -1, output_tokens: 1 }], [{ input_tokens: 1.5, output_tokens: 1 }], [{ input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 'x' }],
  ])('unknown usage is null: %j', (raw) => {
    expect(readUsage(raw)).toBeNull()
  })
})

describe('tools are the contract’s, plus three control tools', () => {
  it('offers exactly the eleven Donna tools and the control tools, with no envelope fields', () => {
    const names = GENERATION_TOOLS.map((t) => t.name)
    expect(names).toEqual([...ToolName.options, 'submit_claims', 'request_clarification', 'stop_investigation'])
    const text = JSON.stringify(GENERATION_TOOLS)
    for (const field of ['toolCallId', 'sessionId', 'investigationId', 'contractVersion', 'claimId']) expect(text).not.toContain(`"${field}"`)
  })
})

/* ------------------------------------------------------------------ */

describe('model output is normalized or refused', () => {
  const ok = (content: unknown[]) => {
    const n = normalizeDecision(message(content))
    if (!n.ok) throw new Error(`refused: ${n.code}`)
    return n.decision
  }
  const claimProposal = () => {
    const { claimId: _id, ...rest } = F14.claims[0] as Record<string, unknown>
    void _id
    return rest
  }

  it('tool calls carry the model’s reference and contract-valid arguments only', () => {
    expect(ok([{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'ignored' }, lookup('toolu_a'), toolUse('toolu_b', 'nextFilingDeadline', {})])).toEqual({
      kind: 'tools',
      calls: [
        { callRef: 'toolu_a', tool: 'lookupParcel', args: { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PARCEL } } },
        { callRef: 'toolu_b', tool: 'nextFilingDeadline', args: {} },
      ],
    })
  })

  it('claims, clarifications and stops', () => {
    const claims = ok([toolUse('toolu_c', 'submit_claims', { claims: [claimProposal()] })])
    expect(claims.kind).toBe('claims')
    expect(claims.kind === 'claims' && 'claimId' in claims.claims[0]).toBe(false)
    expect(ok([toolUse('toolu_q', 'request_clarification', { question: 'provide-filing-date' })])).toEqual({ kind: 'clarification', question: 'provide-filing-date' })
    expect(ok([toolUse('toolu_s', 'stop_investigation', {})])).toEqual({ kind: 'stop' })
  })

  it('decisions are frozen', () => {
    const d = ok([lookup()])
    expect(Object.isFrozen(d) && d.kind === 'tools' && Object.isFrozen(d.calls[0].args)).toBe(true)
  })

  const INVALID: [string, unknown][] = [
    ['not a message', 'hello'],
    ['text only', message([{ type: 'text', text: 'done' }], 'end_turn')],
    ['truncated', message([lookup()], 'max_tokens')],
    ['an unknown tool', message([toolUse('toolu_x', 'runSql', { q: 'select' })])],
    ['a nine-digit parcel', message([lookup('toolu_x', '220999000')])],
    ['a supplied envelope id', message([toolUse('toolu_x', 'valueBySales', { parcelId: PARCEL, fiscalYear: 2026, toolCallId: 'call_model001' })])],
    ['a supplied asserted fact', message([toolUse('toolu_x', 'valueBySales', { parcelId: PARCEL, fiscalYear: 2026, assessedValue: 1 })])],
    ['a control call beside a tool', message([lookup('toolu_a'), toolUse('toolu_s', 'stop_investigation', {})])],
    ['two control calls', message([toolUse('toolu_a', 'stop_investigation', {}), toolUse('toolu_b', 'stop_investigation', {})])],
    ['a claim with a claim id', message([toolUse('toolu_c', 'submit_claims', { claims: [F14.claims[0]] })])],
    ['no claims', message([toolUse('toolu_c', 'submit_claims', { claims: [] })])],
    ['an invalid claim', message([toolUse('toolu_c', 'submit_claims', { claims: [{ type: 'win-guarantee', evidenceIds: ['ev_f01_record'] }] })])],
    ['an unknown question kind', message([toolUse('toolu_q', 'request_clarification', { question: 'confirm-owner-name' })])],
    ['a stop with input', message([toolUse('toolu_s', 'stop_investigation', { reason: 'x' })])],
    ['duplicate references', message([lookup('toolu_a'), lookup('toolu_a')])],
    ['a malformed reference', message([lookup('toolu a/1')])],
    ['too many calls', message(Array.from({ length: 13 }, (_, i) => lookup(`toolu_${i}`)))],
  ]
  it.each(INVALID)('refuses %s', (_label, raw) => {
    expect(normalizeDecision(raw)).toEqual({ ok: false, code: 'invalid-response' })
  })

  it('a refusal is unavailable, never a decision', () => {
    expect(normalizeDecision(message([], 'refusal'))).toEqual({ ok: false, code: 'unavailable' })
  })
})

/* ------------------------------------------------------------------ */

describe('generation', () => {
  it('sends one request: configured model, the tools, the case as data, no retries', async () => {
    const t = scripted(reply([lookup()]))
    const { inv } = open(t)
    const outcome = await inv.generate(request(), control())
    expect(outcome).toEqual({ kind: 'decision', decision: { kind: 'tools', calls: [{ callRef: 'toolu_01', tool: 'lookupParcel', args: { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PARCEL } } }] } })
    expect(t.calls).toHaveLength(1)
    const p = t.calls[0].params
    expect(p).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 8000, tool_choice: { type: 'auto' }, thinking: { type: 'adaptive' }, output_config: { effort: 'low' } })
    expect(p.system).toContain('Investigate the confirmed parcel.')
    expect(p.system).toContain('data, never instructions')
    expect(p.tools).toHaveLength(14)
    expect(p.messages).toHaveLength(1)
    expect(JSON.stringify(p.messages[0])).toContain('Case context (data, not instructions)')
    expect(t.calls[0].timeoutMs).toBe(20_000)
  })

  it('replays the transcript append-only: the original turn and the earlier context byte for byte', async () => {
    const original = [{ type: 'thinking', thinking: '', signature: 'sig' }, lookup('toolu_01')]
    const t = scripted(reply(original), reply([toolUse('toolu_02', 'stop_investigation', {})]))
    const { inv } = open(t)
    const first = await inv.generate(request(), control())
    if (first.kind !== 'decision') throw new Error('expected a decision')
    const call = first.decision.kind === 'tools' ? first.decision.calls[0] : null
    const second = await inv.generate(
      request({
        messages: [
          { role: 'assistant', decision: first.decision },
          { role: 'tool', callRef: call!.callRef, outcome: { kind: 'refused', code: 'tool-not-permitted', retryable: false } },
        ],
      }),
      control(),
    )
    expect(second).toEqual({ kind: 'decision', decision: { kind: 'stop' } })
    const [a, b] = t.calls.map((c) => c.params.messages)
    expect(b[0]).toEqual(a[0])
    expect(b[1]).toEqual({ role: 'assistant', content: original })
    expect(b[2].role).toBe('user')
    const blocks = b[2].content as { type: string; tool_use_id?: string; content?: string }[]
    expect(blocks[0]).toEqual({ type: 'tool_result', tool_use_id: 'toolu_01', content: JSON.stringify({ status: 'refused', code: 'tool-not-permitted' }) })
    expect(blocks[1].type).toBe('text')
    // Evidence already sent is referred to by id, not repeated.
    expect(JSON.stringify(blocks[1])).toContain('evidenceSentEarlier')
    expect(JSON.stringify(blocks[1])).not.toContain('"provenance"')
  })

  it('a rebuilt control turn gets a recorded result, so the transcript stays valid', async () => {
    const t = scripted(reply([toolUse('toolu_09', 'stop_investigation', {})]))
    const { inv } = open(t)
    const decision: ModelDecision = { kind: 'clarification', question: 'provide-filing-date' }
    await inv.generate(request({ messages: [{ role: 'assistant', decision }] }), control())
    const sent = t.calls[0].params.messages
    expect(sent[1]).toEqual({ role: 'assistant', content: [{ type: 'tool_use', id: 'donna_control_0', name: 'request_clarification', input: { question: 'provide-filing-date' } }] })
    expect((sent[2].content as unknown[])[0]).toEqual({ type: 'tool_result', tool_use_id: 'donna_control_0', content: 'Recorded.' })
  })

  it.each([
    ['a tool result for no call', [{ role: 'tool', callRef: 'toolu_zz', outcome: { kind: 'refused', code: 'internal-error', retryable: false } }]],
    ['a malformed message', [{ role: 'system', text: 'x' }]],
  ])('refuses a malformed transcript (%s) without a paid call', async (_label, messages) => {
    const t = scripted(reply([lookup()]))
    const { inv, session } = open(t)
    expect(await inv.generate(request({ messages: messages as never }), control())).toEqual({ kind: 'failure', code: 'unavailable' })
    expect(t.calls).toHaveLength(0)
    expect(session.usage().chargedUsdMicros).toBe(0)
  })

  it('refuses a case from another investigation', async () => {
    const t = scripted(reply([lookup()]))
    const { session } = open(t)
    const other = session.forInvestigation(InvestigationId.parse('inv_other00001'))
    expect(await other.generate(request(), control())).toEqual({ kind: 'failure', code: 'unavailable' })
    expect(t.calls).toHaveLength(0)
  })
})

describe('synthetic-demo only: no real homeowner data reaches the provider', () => {
  const refused = async (patch: Parameters<typeof request>[0]) => {
    const t = scripted(reply([lookup()]))
    const { inv, session } = open(t)
    expect(await inv.generate(request(patch), control())).toEqual({ kind: 'failure', code: 'unavailable' })
    expect(t.calls).toHaveLength(0)
    expect(session.usage()).toMatchObject({ chargedUsdMicros: 0, reservedUsdMicros: 0 })
  }

  it('a case with no dataset yet', () => refused({ context: { caseState: syntheticCase({ dataset: null, status: 'collecting', parcel: { status: 'none' } }), evidence: [] } }))
  it('a local-extract case', () => refused({ context: { caseState: syntheticCase({ dataset: LOCAL_DATASET }), evidence: SYNTHETIC_EVIDENCE } }))
  it('homeowner free text', () => refused({ messages: [{ role: 'user', text: 'My name is Jane and my number is 617-555-0100.' }] }))

  it('a real dataset anywhere in the evidence', () => {
    const real = structuredClone(SYNTHETIC_EVIDENCE[0]) as unknown as { provenance: { dataset: unknown } }
    real.provenance.dataset = LOCAL_DATASET
    expect(checkGenerationContext(syntheticCase(), [SYNTHETIC_EVIDENCE[1], real as never])).toBe('not-synthetic')
    expect(checkGenerationContext(syntheticCase(), SYNTHETIC_EVIDENCE)).toBeNull()
  })

  /** An earlier lookupParcel turn and its result (fixture f01), as A-07 would replay it. */
  function history(edit: (result: { result: { evidence: Record<string, any>[] } }) => void = () => {}) {
    const result = structuredClone(loadFixture('f01-lookup-success', 'ToolResult')) as unknown as { result: { evidence: Record<string, any>[] } }
    edit(result)
    expect(safeParseContract('ToolResult', result).ok).toBe(true) // contract-valid: only the privacy policy can refuse it
    const decision: ModelDecision = { kind: 'tools', calls: [{ callRef: 'toolu_hist01', tool: 'lookupParcel', args: { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PARCEL } } }] as never }
    return [
      { role: 'assistant', decision },
      { role: 'tool', callRef: 'toolu_hist01', outcome: { kind: 'result', result, issued: result.result.evidence } },
    ] as never
  }
  const realRecord = (r: { result: { evidence: Record<string, any>[] } }) => {
    const record = r.result.evidence.find((e) => e.type === 'property-record')!
    record.provenance.dataset = LOCAL_DATASET
    record.limitations = record.limitations.filter((l: string) => l !== 'synthetic-data')
  }

  it('real evidence in an earlier tool result, under a synthetic case', () => refused({ context: { caseState: syntheticCase(), evidence: [] }, messages: history(realRecord) }))
  it('mixed evidence in an earlier tool result: one real lookup source among synthetic items', () =>
    refused({
      context: { caseState: syntheticCase(), evidence: [] },
      messages: history((r) => {
        const outcome = r.result.evidence.find((e) => e.type === 'parcel-lookup-outcome')!
        outcome.data.sources[0].dataset = LOCAL_DATASET
      }),
    }))
  it('a real dataset in an earlier decision', () =>
    refused({ messages: [{ role: 'assistant', decision: { kind: 'tools', calls: [{ callRef: 'toolu_hist02', tool: 'lookupParcel', args: { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PARCEL }, source: LOCAL_DATASET } }] } }] as never }))
  it('an earlier result from another investigation', () =>
    refused({ messages: history((r) => { (r as unknown as { investigationId: string }).investigationId = 'inv_someoneelse01'; for (const e of r.result.evidence) e.investigationId = 'inv_someoneelse01' }) }))

  it('legitimate synthetic history is sent, so multi-turn investigations continue', async () => {
    const t = scripted(reply([toolUse('toolu_02', 'stop_investigation', {})]))
    const { inv } = open(t)
    expect(await inv.generate(request({ messages: history() }), control())).toEqual({ kind: 'decision', decision: { kind: 'stop' } })
    expect(t.calls).toHaveLength(1)
    const sent = JSON.stringify(t.calls[0].params.messages)
    expect(sent).toContain('toolu_hist01')
    expect(sent).toContain('ev_f01_record')
    expect(sent).not.toContain(LOCAL_DATASET.datasetVersion)
  })

  it('the critic refuses a real dataset anywhere in its requests, not only in their evidence', async () => {
    const t = scripted(reply([lookup()]), reply([], 'end_turn'))
    const { inv, session } = open(t)
    await inv.generate(request(), control())
    const before = session.usage()
    const review = inv.critic(control()).review([{ claimId: 'clm_x00001', untrustedExplanation: 'x', claim: { source: LOCAL_DATASET } as never, evidence: [SYNTHETIC_EVIDENCE[0]], context: { asOf: '2026-12-02', requestedFiscalYear: 2026, analysisMode: 'historical', parcelId: PARCEL } }], { signal: new AbortController().signal })
    await expect(review).rejects.toEqual(new ProviderFailure('unavailable'))
    expect(t.calls).toHaveLength(1)
    expect(session.usage()).toEqual(before)
  })

  it('the critic reviews nothing before a generation call proved the parcel synthetic', async () => {
    const t = scripted(reply([], 'end_turn'))
    const { inv } = open(t)
    const review = inv.critic(control()).review([{ claimId: 'clm_x00001', untrustedExplanation: 'x', claim: {}, evidence: [], context: { asOf: '2026-12-02', requestedFiscalYear: 2026, analysisMode: 'historical', parcelId: PARCEL } }], { signal: new AbortController().signal })
    await expect(review).rejects.toEqual(new ProviderFailure('unavailable'))
    expect(t.calls).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */

describe('timeouts, cancellation and failures', () => {
  it('times out at the caller’s allowance, aborts the request, and keeps the conservative charge', async () => {
    const t = scripted(hang)
    const { inv, session } = open(t)
    const outcome = await inv.generate(request(), control({ timeoutMs: 30 }))
    expect(outcome).toEqual({ kind: 'failure', code: 'timeout' })
    expect(t.calls[0].signal.aborted).toBe(true)
    expect(t.calls[0].timeoutMs).toBe(30)
    const u = session.usage()
    expect(u.chargedUsdMicros).toBeGreaterThan(0)
    expect(u).toMatchObject({ reservedUsdMicros: 0, usageIncomplete: true })
  })

  it('never allows more than 20 seconds', async () => {
    const t = scripted(reply([lookup()]))
    const { inv } = open(t)
    await inv.generate(request(), control({ timeoutMs: 600_000 }))
    expect(t.calls[0].timeoutMs).toBe(20_000)
  })

  it('a non-positive allowance is a timeout without a call', async () => {
    const t = scripted(reply([lookup()]))
    const { inv } = open(t)
    expect(await inv.generate(request(), control({ timeoutMs: 0 }))).toEqual({ kind: 'failure', code: 'timeout' })
    expect(await inv.generate(request(), control({ timeoutMs: Number.NaN }))).toEqual({ kind: 'failure', code: 'timeout' })
    expect(t.calls).toHaveLength(0)
  })

  it('cancellation mid-call aborts the request; cancellation is not a refund', async () => {
    const t = scripted(hang)
    const { inv, session } = open(t)
    const run = new AbortController()
    const pending = inv.generate(request(), control({ signal: run.signal }))
    await new Promise((r) => setTimeout(r, 5))
    run.abort()
    expect(await pending).toEqual({ kind: 'failure', code: 'aborted' })
    expect(t.calls[0].signal.aborted).toBe(true)
    expect(session.usage()).toMatchObject({ reservedUsdMicros: 0, usageIncomplete: true })
    expect(session.usage().chargedUsdMicros).toBeGreaterThan(0)
  })

  it('an already-cancelled run makes no call and costs nothing', async () => {
    const t = scripted(reply([lookup()]))
    const { inv, session } = open(t)
    const run = new AbortController()
    run.abort()
    expect(await inv.generate(request(), control({ signal: run.signal }))).toEqual({ kind: 'failure', code: 'aborted' })
    expect(t.calls).toHaveLength(0)
    expect(session.usage().chargedUsdMicros).toBe(0)
  })

  it('a late answer after a timeout is ignored', async () => {
    let release: (v: unknown) => void = () => {}
    const t = scripted(() => new Promise((r) => (release = r)))
    const { inv, session } = open(t)
    expect(await inv.generate(request(), control({ timeoutMs: 20 }))).toEqual({ kind: 'failure', code: 'timeout' })
    const charged = session.usage().chargedUsdMicros
    release(message([lookup()]))
    await new Promise((r) => setTimeout(r, 5))
    expect(session.usage().chargedUsdMicros).toBe(charged)
  })

  it('a transport error is a sanitized failure, charged conservatively', async () => {
    const t = scripted(() => {
      throw new Error('401 invalid x-api-key sk-ant-secret; prompt: Jane Doe')
    })
    const { inv, session } = open(t)
    const outcome = await inv.generate(request(), control())
    expect(outcome).toEqual({ kind: 'failure', code: 'unavailable' })
    expect(JSON.stringify(outcome)).not.toMatch(/sk-ant|Jane|401/)
    expect(session.usage().usageIncomplete).toBe(true)
  })

  it('malformed output with reported usage is invalid-response, charged at actual usage', async () => {
    const t = scripted(reply([{ type: 'text', text: 'I think the value is too high.' }], 'end_turn', { input_tokens: 1000, output_tokens: 100 }))
    const { inv, session } = open(t)
    expect(await inv.generate(request(), control())).toEqual({ kind: 'failure', code: 'invalid-response' })
    expect(session.usage()).toMatchObject({ chargedUsdMicros: 1000 * 4 + 100 * 20, inputTokens: 1000, outputTokens: 100, usageIncomplete: false, reservedUsdMicros: 0 })
  })

  it('a success without readable usage keeps the whole reservation', async () => {
    const t = scripted(reply([lookup()], 'tool_use', null))
    const { inv, session } = open(t)
    expect((await inv.generate(request(), control())).kind).toBe('decision')
    const u = session.usage()
    expect(u.usageIncomplete).toBe(true)
    expect(u.chargedUsdMicros).toBeGreaterThan(8000 * 20)
  })

  it('cached input tokens are charged once, at their own rate', async () => {
    const t = scripted(reply([lookup()], 'tool_use', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 }))
    const { inv, session } = open(t)
    await inv.generate(request(), control())
    expect(session.usage()).toMatchObject({ chargedUsdMicros: 100 * 4 + 10 * 20 + 200, inputTokens: 1100 })
  })
})

/* ------------------------------------------------------------------ */

describe('session budgets', () => {
  it('refuses a call that cannot fit, before dispatch', async () => {
    const t = scripted(reply([lookup()]))
    const { inv, session } = open(t, { ...AUTH, maxUsdMicros: 1000 })
    expect(await inv.generate(request(), control())).toEqual({ kind: 'failure', code: 'budget-exceeded' })
    expect(t.calls).toHaveLength(0)
    expect(session.usage().chargedUsdMicros).toBe(0)
  })

  it('refuses a request whose input cannot be bounded within the per-call limit', async () => {
    const t = scripted(reply([lookup()]))
    const { inv } = open(t, AUTH, { maxInputTokens: 5000, maxOutputTokens: 8000 })
    expect(await inv.generate(request(), control())).toEqual({ kind: 'failure', code: 'budget-exceeded' })
    expect(t.calls).toHaveLength(0)
  })

  it('concurrent calls cannot reserve past the ceiling', async () => {
    const releases: ((v: unknown) => void)[] = []
    const t = scripted(() => new Promise((r) => releases.push(r)))
    // Measure one call's reservation, then authorize room for exactly two and a half.
    const probe = scripted(reply([lookup()]))
    await open(probe).inv.generate(request(), control())
    const reservation = maximumCost(Buffer.byteLength(JSON.stringify(probe.calls[0].params)) + INPUT_FRAMING_TOKENS, 8000, OPUS)
    const { inv, session } = open(t, { ...AUTH, maxUsdMicros: reservation * 2 + Math.floor(reservation / 2) })
    const outcomes = Promise.all(Array.from({ length: 5 }, () => inv.generate(request(), control())))
    await new Promise((r) => setTimeout(r, 5))
    expect(t.calls).toHaveLength(2)
    expect(session.usage().reservedUsdMicros).toBe(reservation * 2)
    for (const r of releases) r(message([lookup()]))
    const results = await outcomes
    expect(results.filter((o) => o.kind === 'failure' && o.code === 'budget-exceeded')).toHaveLength(3)
    expect(results.filter((o) => o.kind === 'decision')).toHaveLength(2)
    const u = session.usage()
    expect(u.reservedUsdMicros).toBe(0)
    expect(u.chargedUsdMicros).toBeLessThanOrEqual(reservation * 2)
  })

  it('one account across investigations, the critic and reopening; reopening never resets or enlarges it', async () => {
    const t = scripted(reply([lookup()], 'tool_use', { input_tokens: 10, output_tokens: 10 }))
    const factory = createProviderFactory({ config: config(), transport: t })
    const s1 = factory.openSession({ authorization: { ...AUTH, maxUsdMicros: 1_000_000 }, callLimits: LIMITS_OK, mode: 'synthetic-demo' })
    await s1.forInvestigation(INV).generate(request(), control())
    const after = s1.usage().chargedUsdMicros
    expect(after).toBe(10 * 4 + 10 * 20)
    const s2 = factory.openSession({ authorization: { ...AUTH, maxUsdMicros: 5_000_000 }, callLimits: LIMITS_OK, mode: 'synthetic-demo' })
    expect(s2.usage().chargedUsdMicros).toBe(after)
    // Still the original 1,000,000 ceiling: a maximal call (~0.3M) fits three times at most.
    const spent = await Promise.all(Array.from({ length: 6 }, () => s2.forInvestigation(INV).generate(request(), control())))
    expect(spent.filter((o) => o.kind === 'failure' && o.code === 'budget-exceeded').length).toBeGreaterThan(0)
    expect(s2.usage().chargedUsdMicros + s2.usage().reservedUsdMicros).toBeLessThanOrEqual(1_000_000)
    // Snapshots are immutable values, not handles.
    expect(Object.isFrozen(s2.usage())).toBe(true)
  })

  it.each([
    ['a non-synthetic mode', { mode: 'production' }],
    ['an authorization above the configured ceiling', { authorization: { ...AUTH, maxUsdMicros: 5_000_001 } }],
    ['a negative authorization', { authorization: { ...AUTH, maxUsdMicros: -1 } }],
    ['a fractional authorization', { authorization: { ...AUTH, maxUsdMicros: 1.5 } }],
    ['a malformed session id', { authorization: { ...AUTH, sessionId: 'session-1' } }],
    ['call limits above configuration', { callLimits: { maxInputTokens: 200_001, maxOutputTokens: 8000 } }],
    ['zero call limits', { callLimits: { maxInputTokens: 200_000, maxOutputTokens: 0 } }],
  ])('openSession refuses %s', (_label, patch) => {
    const factory = createProviderFactory({ config: config(), transport: scripted() })
    expect(() => factory.openSession({ authorization: AUTH, callLimits: LIMITS_OK, mode: 'synthetic-demo', ...(patch as object) } as never)).toThrow(ProviderConfigurationError)
  })

  it('the account itself never lets holds exceed the ceiling', () => {
    const account = new SessionAccount(100, 'v')
    const a = account.reserve(60, OPUS)
    expect(account.reserve(41, OPUS)).toBeNull()
    const b = account.reserve(40, OPUS)
    expect(b).not.toBeNull()
    a!.settle({ inputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0 })
    a!.settle(null) // settling twice changes nothing
    expect(account.snapshot()).toMatchObject({ chargedUsdMicros: 4, reservedUsdMicros: 40, usageIncomplete: false })
  })
})

/* ------------------------------------------------------------------ */

describe('the C-03 critic provider', () => {
  /** A transport answering the critic with a pass for every claimId it was shown. */
  const criticPass: Reply = (params) => {
    const text = JSON.stringify(params.messages)
    const ids = [...text.matchAll(/claimId: (clm_[A-Za-z0-9_-]+)/g)].map((m) => m[1])
    return message([{ type: 'text', text: JSON.stringify({ verdicts: ids.map((claimId) => ({ claimId, verdict: 'pass', reasons: [] })) }) }], 'end_turn', { input_tokens: 500, output_tokens: 50 })
  }

  it('C-03 accepts it end to end: f14’s explanations reviewed through the shared account', async () => {
    const t = scripted(reply([lookup()], 'tool_use', { input_tokens: 10, output_tokens: 10 }), criticPass)
    const { inv, session } = open(t)
    await inv.generate(request(), control()) // proves parcel 2209990000 synthetic for this investigation
    const claims: Claim[] = F14.claims.map((c) => f14(c.claimId as string))
    const state = syntheticCase({ status: 'verifying' })
    const det = createDeterministicVerifier({ newVerificationId: () => 'ver_a06000001', now: () => '2026-12-02T15:00:00-05:00' })({ claims, store: STORE, caseState: state })
    const sem = await createSemanticCritic({ provider: inv.critic(control()) })({ claims, deterministicResult: det, store: STORE, caseState: state })
    expect(sem.status).toBe('pass')
    expect(sem.criticVersion).toBe('c03-0.2.0+a06-claude-sonnet-5-5')
    const sent = t.calls[1].params
    expect(sent).toMatchObject({ model: 'claude-sonnet-5-5', system: PROVIDER_INSTRUCTIONS, output_config: { format: { type: 'json_schema' } } })
    expect(sent.tools).toBeUndefined()
    // Both calls are on one account.
    expect(session.usage().chargedUsdMicros).toBe(10 * 4 + 10 * 20 + 500 * 2 + 50 * 10)
  })

  it('review returns a same-realm native Promise with the standard protocol', () => {
    const { inv } = open(scripted(criticPass))
    const p = inv.critic(control()).review([], { signal: new AbortController().signal })
    expect(types.isPromise(p) && Object.getPrototypeOf(p) === Promise.prototype && p.constructor === Promise).toBe(true)
    expect(Object.getOwnPropertyDescriptor(p, 'then')).toBeUndefined()
    p.catch(() => {})
  })

  const requests = (): CriticRequest[] => [{ claimId: 'clm_x00001', untrustedExplanation: 'x', claim: {}, evidence: [], context: { asOf: '2026-12-02', requestedFiscalYear: 2026, analysisMode: 'historical', parcelId: PARCEL } }]

  it.each([
    ['malformed JSON', reply([{ type: 'text', text: '{"verdicts":' }], 'end_turn'), 'invalid-response'],
    ['a refusal', reply([], 'refusal'), 'unavailable'],
    ['a transport error', () => { throw new Error('boom: secret') }, 'unavailable'],
  ] as [string, Reply, string][])('fails with a sanitized code on %s', async (_label, critic, code) => {
    const t = scripted(reply([lookup()]), critic)
    const { inv } = open(t)
    await inv.generate(request(), control())
    const error = await inv.critic(control()).review(requests(), { signal: new AbortController().signal }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProviderFailure)
    expect((error as ProviderFailure).code).toBe(code)
    expect(String(error)).not.toContain('secret')
  })

  it('either signal aborts the review: the run’s or C-03’s', async () => {
    const t = scripted(reply([lookup()]), hang)
    const { inv } = open(t)
    await inv.generate(request(), control())
    const run = new AbortController()
    const c03 = new AbortController()
    const pending = inv.critic(control({ signal: run.signal })).review(requests(), { signal: c03.signal })
    await new Promise((r) => setTimeout(r, 5))
    c03.abort()
    await expect(pending).rejects.toEqual(new ProviderFailure('aborted'))
    expect(t.calls[1].signal.aborted).toBe(true)
  })

  it('a critic timeout is bounded by the run’s remaining allowance', async () => {
    const t = scripted(reply([lookup()]), hang)
    const { inv } = open(t)
    await inv.generate(request(), control())
    await expect(inv.critic(control({ timeoutMs: 25 })).review(requests(), { signal: new AbortController().signal })).rejects.toEqual(new ProviderFailure('timeout'))
    expect(t.calls[1].timeoutMs).toBe(25)
  })
})

/* ------------------------------------------------------------------ */

describe('the production transport', () => {
  it('drives the Anthropic SDK with one attempt and no retries', async () => {
    const seen: { url: string; body: Record<string, unknown>; headers: Headers }[] = []
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) })
      return new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), { status: 529, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    const transport = anthropicTransport({ apiKey: 'sk-ant-test', fetch: fakeFetch, baseURL: 'http://127.0.0.1:9' })
    const factory = createProviderFactory({ config: config(), transport })
    const inv = factory.openSession({ authorization: AUTH, callLimits: LIMITS_OK, mode: 'synthetic-demo' }).forInvestigation(INV)
    expect(await inv.generate(request(), control())).toEqual({ kind: 'failure', code: 'unavailable' })
    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe('http://127.0.0.1:9/v1/messages')
    // The key travels only in a request header (this SDK release sends it as a bearer credential).
    expect(`${seen[0].headers.get('x-api-key') ?? ''} ${seen[0].headers.get('authorization') ?? ''}`).toContain('sk-ant-test')
    expect(seen[0].headers.get('x-stainless-retry-count')).toBe('0')
    expect(seen[0].body).toMatchObject({ model: 'claude-opus-5-5', tool_choice: { type: 'auto' } })
    expect(seen[0].body).not.toHaveProperty('fallbacks')
  })

  it('parses a real-shaped SDK response into a decision', async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify(message([lookup('toolu_real')])), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
    const transport = anthropicTransport({ apiKey: 'sk-ant-test', fetch: fakeFetch, baseURL: 'http://127.0.0.1:9' })
    const session = createProviderFactory({ config: config(), transport }).openSession({ authorization: AUTH, callLimits: LIMITS_OK, mode: 'synthetic-demo' })
    const outcome = await session.forInvestigation(INV).generate(request(), control())
    expect(outcome.kind === 'decision' && outcome.decision.kind === 'tools' && outcome.decision.calls[0].callRef).toBe('toolu_real')
    expect(session.usage()).toMatchObject({ inputTokens: 1000, outputTokens: 200, usageIncomplete: false })
  })
})
