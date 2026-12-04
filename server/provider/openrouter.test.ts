import { describe, expect, it } from 'vitest'
import { createDemoApplication } from '../bootstrap'
import { createOfflineDemoTransport } from '../demo/offline-transport'
import { liveConfiguration, openRouterDemoEnvironment } from '../live'
import { reviewExplanation } from '../verification/prose-rules'
import { Claim } from '../../shared/contracts'
import { criticVersionTag, loadApiKey, loadProviderConfig } from './config'
import { openRouterTransport, verifyOpenRouterCatalogue, type ProviderObservation } from './openrouter'
import { costOf, PRICING_TABLES, readUsage } from './pricing'
import type { MessageParams } from './transport'

const MODEL = 'anthropic/claude-sonnet-5.5'
const ENV = { DONNA_AGENT_PROVIDER: 'openrouter', DONNA_AGENT_GENERATION_MODEL: MODEL, DONNA_AGENT_CRITIC_MODEL: MODEL,
  DONNA_AGENT_PRICING_VERSION: 'openrouter-2026-12-04', DONNA_AGENT_SESSION_MAX_USD_MICROS: '1000000',
  DONNA_AGENT_MAX_INPUT_TOKENS: '60000', DONNA_AGENT_MAX_OUTPUT_TOKENS: '4000' }
const params: MessageParams = { model: MODEL, max_tokens: 100, messages: [{ role: 'user', content: 'synthetic context' }], tools: [{ name: 'stop_investigation', input_schema: { type: 'object' } }], tool_choice: { type: 'auto' } }
const control = () => ({ signal: new AbortController().signal, timeoutMs: 1000 })
const reply = (usage: unknown = { input_tokens: 10, output_tokens: 5, cost: .001 }) => ({ id: 'msg_test', type: 'message', role: 'assistant', model: MODEL,
  content: [{ type: 'tool_use', id: 'toolu_x', name: 'stop_investigation', input: {} }], stop_reason: 'tool_use', usage })
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

describe('explicit provider configuration', () => {
  it('supports distinct generation/critic slugs and a contract-compatible critic identity', () => {
    const c = loadProviderConfig({ ...ENV, DONNA_AGENT_CRITIC_MODEL: 'anthropic/claude-opus-5.5' })
    expect(c.provider).toBe('openrouter'); expect(c.criticRates.outputPerMTok).toBe(20000000)
    expect(`c03-0.2.0+${criticVersionTag(c.criticModel)}`).toMatch(/^[a-z0-9][a-z0-9.+-]{0,39}$/)
  })
  it('never substitutes another provider key', () => {
    expect(() => loadApiKey({ ANTHROPIC_API_KEY: 'dummy-direct' }, 'openrouter')).toThrow()
    expect(loadApiKey({ OPENROUTER_API_KEY: 'dummy-or', ANTHROPIC_API_KEY: 'dummy-direct' }, 'openrouter')).toBe('dummy-or')
  })
  it.each([{ DONNA_AGENT_PROVIDER: 'other' }, { DONNA_AGENT_PRICING_VERSION: 'anthropic-2026-11-03' }, { DONNA_AGENT_GENERATION_MODEL: 'claude-sonnet-5-5' }])('refuses incompatible provider configuration %j', patch => expect(() => loadProviderConfig({ ...ENV, ...patch })).toThrow())
  it('live mode requires explicit provider and refuses production before reading any credential file', () => {
    expect(() => liveConfiguration({ ...ENV, DONNA_AGENT_PROVIDER: undefined })).toThrow()
    expect(() => liveConfiguration({ ...ENV, NODE_ENV: 'production', DONNA_OPENROUTER_ENV_FILE: '/not/read' })).toThrow('Local demo only')
    expect(() => liveConfiguration({ ...ENV, DONNA_AGENT_SESSION_MAX_USD_MICROS: '1000001' })).toThrow('one dollar')
  })
})

describe('Anthropic-compatible Messages boundary', () => {
  it('preserves tools, tool results, thinking and structured format; pins routing and bearer authentication', async () => {
    let wire: Record<string, unknown> = {}, headers = new Headers(), calls = 0
    const transport = openRouterTransport({ apiKey: 'dummy-or', fetch: (async (url, init) => {
      calls++; expect(String(url)).toBe('https://openrouter.ai/api/v1/messages'); wire = JSON.parse(String(init?.body)); headers = new Headers(init?.headers); return json(reply())
    }) as typeof fetch })
    const request: MessageParams = { ...params, thinking: { type: 'adaptive' }, output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', properties: {} } } },
      messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'mock', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'lookupParcel', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'synthetic result' }] }] }
    await transport.create(request, control())
    expect(calls).toBe(1); expect(headers.get('authorization')).toBe('Bearer dummy-or'); expect(headers.get('x-api-key')).toBeNull()
    expect(headers.get('x-stainless-retry-count')).toBe('0'); expect(wire.messages).toEqual(request.messages); expect(wire.tools).toEqual(request.tools); expect(wire.output_config).toEqual(request.output_config)
    expect(wire.provider).toMatchObject({ only: ['anthropic'], allow_fallbacks: false, require_parameters: true }); expect(wire).not.toHaveProperty('fallbacks'); expect(wire).not.toHaveProperty('models')
  })
  it('records only model/usage/cost/latency metadata and settles actual billed cost', async () => {
    const events: ProviderObservation[] = []
    const transport = openRouterTransport({ apiKey: 'dummy-or', observe: e => events.push(e), fetch: (async () => json(reply())) as typeof fetch })
    const raw = await transport.create(params, control()) as { usage: unknown }
    expect(events.map(e => e.phase)).toEqual(['started', 'completed']); expect(events[1]).toMatchObject({ actualModel: MODEL, costUsd: .001, status: 200 })
    expect(events[1].latencyMs).toBeGreaterThanOrEqual(0); expect(JSON.stringify(events)).not.toContain('dummy-or'); expect(JSON.stringify(events)).not.toContain('synthetic context')
    expect(costOf(readUsage(raw.usage)!, PRICING_TABLES['openrouter-2026-12-04'].models[MODEL])).toBe(1000)
  })
  it.each([undefined, null, -1, '0.01'])('halts dispatch when reported cost is invalid: %s', async cost => {
    let calls = 0
    const transport = openRouterTransport({ apiKey: 'dummy-or', fetch: (async () => { calls++; return json(reply({ input_tokens: 1, output_tokens: 1, cost })) }) as typeof fetch })
    await expect(transport.create(params, control())).rejects.toThrow(); await expect(transport.create(params, control())).rejects.toThrow(); expect(calls).toBe(1)
  })
  it('refuses malformed usage and unexpected actual models', async () => {
    for (const raw of [reply({ input_tokens: '1', output_tokens: 1, cost: .01 }), { ...reply(), model: 'another/model' }]) {
      const transport = openRouterTransport({ apiKey: 'dummy-or', fetch: (async () => json(raw)) as typeof fetch })
      await expect(transport.create(params, control())).rejects.toThrow()
    }
  })
  it('provider failures are one attempt and stop the batch without leaking the upstream error', async () => {
    let calls = 0
    const transport = openRouterTransport({ apiKey: 'dummy-or', fetch: (async () => { calls++; return json({ error: { message: 'private-upstream-body' } }, 503) }) as typeof fetch })
    await expect(transport.create(params, control())).rejects.toThrow('OpenRouter call unavailable'); await expect(transport.create(params, control())).rejects.toThrow(); expect(calls).toBe(1)
  })
  it('propagates cancellation and prevents later calls', async () => {
    const stop = new AbortController(); let entered!: () => void; const ready = new Promise<void>(r => { entered = r })
    const transport = openRouterTransport({ apiKey: 'dummy-or', fetch: ((_url, init) => new Promise((_resolve, reject) => { entered(); init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }) })) as typeof fetch })
    const pending = transport.create(params, { signal: stop.signal, timeoutMs: 1000 }); await ready; stop.abort()
    await expect(pending).rejects.toThrow(); await expect(transport.create(params, control())).rejects.toThrow('Transport stopped')
  })
  it('refuses a batch reservation before network dispatch', async () => {
    let calls = 0; const transport = openRouterTransport({ apiKey: 'dummy-or', maxTotalUsdMicros: 1, fetch: (async () => { calls++; return json(reply()) }) as typeof fetch })
    await expect(transport.create(params, control())).rejects.toThrow('Batch budget'); expect(calls).toBe(0)
  })
})

it('free catalogue verification checks capabilities and current prices', async () => {
  const cfg = loadProviderConfig(ENV), model = { id: MODEL, supported_parameters: ['tools', 'tool_choice', 'structured_outputs'], pricing: { prompt: '.000002', completion: '.00001', input_cache_read: '.0000001', input_cache_write_1h: '.000004' } }
  model.pricing = { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000001', input_cache_write_1h: '0.000004' }
  await expect(verifyOpenRouterCatalogue(cfg, (async () => json({ data: [model] })) as typeof fetch)).resolves.toBeUndefined()
  await expect(verifyOpenRouterCatalogue(cfg, (async () => json({ data: [{ ...model, supported_parameters: ['tools'] }] })) as typeof fetch)).rejects.toThrow()
  await expect(verifyOpenRouterCatalogue(cfg, (async () => json({ data: [{ ...model, pricing: { ...model.pricing, prompt: '0.000009' } }] })) as typeof fetch)).rejects.toThrow()
})

it('actual registry, verifiers, coordinator and HTTP complete all demo cases over the compatible SDK boundary', async () => {
  const offline = createOfflineDemoTransport(), observations: ProviderObservation[] = []
  const transport = openRouterTransport({ apiKey: 'dummy-or', observe: e => observations.push(e), fetch: (async (_url, init) => {
    const request = JSON.parse(String(init?.body)); const result = await offline.create(request, control()) as Record<string, unknown>
    return json({ ...result, model: request.model, usage: { input_tokens: 1000, output_tokens: 200, cost: .004 } })
  }) as typeof fetch })
  const config = loadProviderConfig(ENV), app = createDemoApplication({ mode: 'synthetic-demo', config, transport }), server = await app.start(0)
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No loopback address')
  const url = `http://127.0.0.1:${address.port}/api/agent`
  try {
    for (const pid of ['9900010101', '9900010102', '9900020101']) {
      const events: { type: string; question: { kind: string; questionId: string }; sessionId: never; investigationId: never; verification?: { status: string }; claims?: { type: string; position?: string }[] }[] = []
      const post = async (body: unknown) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); expect(r.status).toBe(200); events.push(...(await r.text()).trim().split('\n').map(line => JSON.parse(line))); return events.at(-1)! }
      let e = await post({ contractVersion: '0.2', type: 'start-investigation', sessionId: null, requestedFiscalYear: 2027, parcelQuery: { by: 'parcel-id', parcelId: pid }, message: null })
      for (const kind of ['confirm-parcel', 'confirm-fiscal-year']) { expect(e.question.kind).toBe(kind); e = await post({ contractVersion: '0.2', type: 'answer-clarification', sessionId: e.sessionId, investigationId: e.investigationId, questionId: e.question.questionId, answer: { kind: 'confirmation', confirmed: true } }) }
      expect(e.type).toBe('verified-result'); expect(e.verification?.status).toBe('pass')
      if (pid === '9900020101') expect(e.claims?.some(c => c.type === 'insufficient-evidence')).toBe(true)
      else expect(e.claims?.some(c => c.type === 'assessment-position' && c.position === (pid === '9900010101' ? 'above-range' : 'within-range'))).toBe(true)
      const usage = app.providers.openSession({ authorization: { sessionId: e.sessionId, maxUsdMicros: 1000000 }, callLimits: { maxInputTokens: 60000, maxOutputTokens: 4000 }, mode: 'synthetic-demo' }).usage()
      expect(usage.chargedUsdMicros).toBe(12000); expect(usage.usageIncomplete).toBe(false)
    }
    expect(observations.filter(e => e.phase === 'completed')).toHaveLength(9)
  } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())) }
})

// Reproduces the live prompt/guard incompatibility without changing the accepted critic.
it('narrow typed-value prose passes the unchanged guard; extra synthetic attribution does not', () => {
  const claim = Claim.parse({ claimId: 'clm_demo_live', type: 'assessed-value', parcelId: '9900010101', fiscalYear: 2027, valuationDate: '2026-01-01', value: { unit: 'USD', amount: 850000 }, evidenceIds: ['ev_demo_live'], explanation: { untrusted: true, text: 'The FY2027 assessed value is $850,000.' } })
  expect(reviewExplanation(claim)).toEqual([])
  expect(reviewExplanation({ ...claim, explanation: { untrusted: true, text: 'The synthetic FY2027 assessed value is $850,000.' } })).toContain('unsupported-conclusion')
})

it('the explicit OpenRouter launcher has safe defaults and preserves independent model overrides', () => {
  expect(loadProviderConfig(openRouterDemoEnvironment({}))).toMatchObject({ provider: 'openrouter', sessionMaxUsdMicros: 1000000, generationModel: MODEL, criticModel: MODEL })
  expect(openRouterDemoEnvironment({ DONNA_AGENT_CRITIC_MODEL: 'anthropic/claude-opus-5.5' }).DONNA_AGENT_CRITIC_MODEL).toBe('anthropic/claude-opus-5.5')
  expect(() => openRouterDemoEnvironment({ DONNA_AGENT_PROVIDER: 'anthropic' })).toThrow('Conflicting')
})
