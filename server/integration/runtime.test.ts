import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createDemoApplication } from '../bootstrap'
import { createOfflineDemoTransport, demoContext, offlineDemoConfig, offlineReply, offlineTool, textBlocks } from '../demo/offline-transport'
import { DEMO_PARCELS, syntheticDemoDataset } from '../demo'
import { createProviderFactory, type MessageParams, type MessagesTransport } from '../provider'
import { config } from '../provider/testkit'
import { createDonnaRegistry } from '../registry'
import { call, caseState } from '../registry/testkit'
import { safeParseContract, type AgentEvent, type ClientRequest } from '../../shared/contracts'

const NOW = () => new Date('2026-12-02T20:00:00Z')
const signal = () => new AbortController().signal
const start = (pid: string = DEMO_PARCELS.aboveRange): ClientRequest => ({ contractVersion: '0.2', type: 'start-investigation', sessionId: null, requestedFiscalYear: 2027, parcelQuery: { by: 'parcel-id', parcelId: pid as never }, message: null })
const servers: Server[] = []
let outbound = 0
const nativeFetch = globalThis.fetch
beforeEach(() => {
  outbound = 0
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname !== '127.0.0.1') { outbound++; throw new Error('External network prohibited') }
    return nativeFetch(input, init)
  })
})
afterEach(async () => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())) }
  expect(outbound).toBe(0); vi.unstubAllGlobals(); vi.unstubAllEnvs()
})
function traced(inner: MessagesTransport = createOfflineDemoTransport()) {
  const calls: { params: MessageParams; signal: AbortSignal; timeoutMs: number }[] = []
  return { calls, async create(params: MessageParams, options: { signal: AbortSignal; timeoutMs: number }) {
    calls.push({ params: structuredClone(params), ...options }); return inner.create(params, options)
  } }
}
async function serve(transport = traced(), options: Partial<Parameters<typeof createDemoApplication>[0]> = {}) {
  const app = createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport, investigation: { now: NOW }, ...options })
  const server = await app.start(0); servers.push(server)
  return { app, transport, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agent` }
}
async function post(url: string, request: unknown, init: RequestInit = {}) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), ...init })
}
async function collect(response: Response, events: AgentEvent[]) {
  expect(response.status).toBe(200); expect(response.headers.get('content-type')).toContain('application/x-ndjson')
  const text = await response.text()
  for (const line of text.trim().split('\n').filter(Boolean)) {
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(512 * 1024)
    const parsed = safeParseContract('AgentEvent', JSON.parse(line)); expect(parsed.ok).toBe(true)
    if (parsed.ok) events.push(parsed.value)
  }
}
function answer(events: AgentEvent[], value: Extract<ClientRequest, { type: 'answer-clarification' }>['answer'] = { kind: 'confirmation', confirmed: true }): ClientRequest {
  const e = [...events].reverse().find(e => e.type === 'clarification-required')!
  if (e.type !== 'clarification-required') throw new Error('No question')
  return { contractVersion: '0.2', type: 'answer-clarification', sessionId: e.sessionId, investigationId: e.investigationId, questionId: e.question.questionId, answer: value }
}
async function intake(url: string, pid: string = DEMO_PARCELS.aboveRange, events: AgentEvent[] = []) {
  await collect(await post(url, start(pid)), events)
  expect(events.at(-1)).toMatchObject({ type: 'clarification-required', question: { kind: 'confirm-parcel' } })
  await collect(await post(url, answer(events)), events)
  expect(events.at(-1)).toMatchObject({ type: 'clarification-required', question: { kind: 'confirm-fiscal-year' } })
  return events
}
async function finish(url: string, events: AgentEvent[]) { const req = answer(events); await collect(await post(url, req), events); return req }
function result(events: AgentEvent[]) {
  const e = events.at(-1)!; expect(e.type, JSON.stringify(e)).toBe('verified-result')
  if (e.type !== 'verified-result') throw new Error('Not verified')
  expect(e.verification.status).toBe('pass'); expect(safeParseContract('AgentEventStream', events).ok).toBe(true)
  return e
}
function modelClaim(params: MessageParams, wrong = false, explained = true) {
  const { caseState: state, evidence } = demoContext(params), e = evidence.find(e => e.type === 'property-record')!
  if (e.type !== 'property-record' || e.scope.kind !== 'parcel') throw new Error('No record')
  return { type: 'assessed-value', evidenceIds: [e.evidenceId], parcelId: e.scope.parcelId, fiscalYear: state.requestedFiscalYear, valuationDate: e.data.valuationDate,
    value: { unit: 'USD', amount: wrong ? 1 : e.data.assessedTotal },
    ...(explained ? { explanation: { untrusted: true, text: `The FY2027 assessed value is $${e.data.assessedTotal.toLocaleString('en-US')}.` } } : {}),
  }
}
const withThinking = (id: string, name: string, input: unknown) => offlineReply([{ type: 'thinking', thinking: `private-${id}`, signature: `signature-${id}` }, offlineTool(id, name, input)])
const criticReply = (params: MessageParams, reject = false) => offlineReply([{ type: 'text', text: JSON.stringify({ verdicts: textBlocks(params).flatMap(text => [...text.matchAll(/^claimId: (clm_[A-Za-z0-9_-]+)$/gm)]).map(m => ({ claimId: m[1], verdict: reject ? 'reject' : 'pass', reasons: reject ? ['unsupported-conclusion'] : [] })) }) }], 'end_turn')

describe('combined real components over HTTP, external transport only mocked', () => {
  for (const [pid, position] of [[DEMO_PARCELS.aboveRange, 'above-range'], [DEMO_PARCELS.withinRange, 'within-range']] as const) it(`publishes authentic ${position} synthetic analysis`, async () => {
    const { url, app, transport } = await serve(), events = await intake(url, pid)
    expect(transport.calls).toHaveLength(0)
    const replay = await finish(url, events), e = result(events)
    expect(e.claims.some(c => c.type === 'assessment-position' && c.position === position)).toBe(true)
    expect(e.evidence.every(x => x.limitations.includes('synthetic-data'))).toBe(true)
    expect(e.verification.semantic.status).toBe('pass')
    expect(app.publicationHistory(e.investigationId)?.verificationIds).toEqual([e.verification.verificationId])
    const after = await post(url, replay); expect(after.status).toBe(400)
    expect(transport.calls).toHaveLength(3)
    expect(JSON.stringify(events)).not.toContain('OFFLINE MOCK')
  })
  it('publishes sales abstention without an invented estimate', async () => {
    const { url } = await serve(), events = await intake(url, DEMO_PARCELS.fewSales)
    await finish(url, events); const e = result(events)
    expect(e.claims).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'insufficient-evidence', subject: 'sales-valuation', found: 1, needed: 3 })]))
    expect(e.claims.some(c => c.type === 'estimated-value-range')).toBe(false)
  })
  it('retains original thinking/signatures through tool, correction and clarification turns', async () => {
    let gen = 0
    const transport = traced({ async create(params) {
      if (params.output_config?.format) return criticReply(params)
      gen++
      if (gen === 1) return withThinking('toolu_original_tools', 'atbEntryFee', { parcelId: DEMO_PARCELS.aboveRange, fiscalYear: 2027 })
      if (gen === 2) return withThinking('toolu_original_bad', 'submit_claims', { claims: [modelClaim(params, true, false)] })
      if (gen === 3) return withThinking('toolu_original_question', 'request_clarification', { question: 'confirm-owner-occupancy' })
      return withThinking('toolu_original_good', 'submit_claims', { claims: [modelClaim(params)] })
    } })
    const { url } = await serve(transport), events = await intake(url)
    await finish(url, events)
    expect(events.at(-1)).toMatchObject({ type: 'clarification-required', question: { kind: 'confirm-owner-occupancy' } })
    await collect(await post(url, answer(events, { kind: 'owner-occupancy', occupies: true })), events)
    result(events)
    const generations = transport.calls.filter(c => !c.params.output_config?.format)
    for (const [index, ids] of [[1, ['toolu_original_tools']], [2, ['toolu_original_tools', 'toolu_original_bad']], [3, ['toolu_original_tools', 'toolu_original_bad', 'toolu_original_question']]] as const) {
      const transcript = JSON.stringify(generations[index].params.messages)
      for (const id of ids) expect(transcript).toContain(`signature-${id}`)
    }
    expect(JSON.stringify(events)).not.toContain('signature-')
  })
  it('refreshes critic controls after a rejected semantic review and clarification resume', async () => {
    let gen = 0, critics = 0
    const transport = traced({ async create(params) {
      if (params.output_config?.format) return criticReply(params, ++critics === 1)
      if (++gen === 2) return withThinking('toolu_resume_question', 'request_clarification', { question: 'confirm-owner-occupancy' })
      return withThinking(`toolu_resume_claim_${gen}`, 'submit_claims', { claims: [modelClaim(params)] })
    } })
    const { url } = await serve(transport), events = await intake(url)
    await finish(url, events)
    await collect(await post(url, answer(events, { kind: 'owner-occupancy', occupies: true })), events)
    result(events)
    const reviews = transport.calls.filter(c => c.params.output_config?.format)
    expect(reviews).toHaveLength(2); expect(reviews[0].signal).not.toBe(reviews[1].signal)
    expect(reviews[1].timeoutMs).toBeLessThanOrEqual(20000)
  })
  it('shares actual generation/critic budget accounting across investigations', async () => {
    const { url, app, transport } = await serve(), events = await intake(url)
    await finish(url, events); result(events)
    const first = events[0], account = app.providers.openSession({ authorization: { sessionId: first.sessionId, maxUsdMicros: 5000000 }, callLimits: { maxInputTokens: 200000, maxOutputTokens: 8000 }, mode: 'synthetic-demo' })
    const spent = account.usage().chargedUsdMicros
    expect(spent).toBeGreaterThan(0); expect(account.usage().reservedUsdMicros).toBe(0)
    const next: AgentEvent[] = []
    await collect(await post(url, { ...start(), sessionId: first.sessionId }), next)
    await collect(await post(url, answer(next)), next); await finish(url, next); result(next)
    expect(account.usage().chargedUsdMicros).toBe(spent * 2)
    expect(transport.calls.filter(c => c.params.output_config?.format)).toHaveLength(2)
  })
  it('refuses an exhausted real provider account without dispatch', async () => {
    const { url, transport } = await serve(traced(), { config: config({ DONNA_AGENT_SESSION_MAX_USD_MICROS: '1' }) }), events = await intake(url)
    await finish(url, events)
    expect(events.at(-1)).toMatchObject({ type: 'investigation-failed', error: { code: 'rate-limited' } }); expect(transport.calls).toHaveLength(0)
  })
  it('cancels pending generation immediately and discards late completion', async () => {
    let entered!: () => void, release!: () => void
    const ready = new Promise<void>(r => { entered = r }), gate = new Promise<void>(r => { release = r })
    const transport = traced({ async create(params) { entered(); await gate; return withThinking('toolu_late', 'submit_claims', { claims: [modelClaim(params)] }) } })
    const { url, app } = await serve(transport), events = await intake(url)
    const response = await post(url, answer(events)); const reading = collect(response, events)
    await ready
    const cancelled = await post(url, { contractVersion: '0.2', type: 'cancel-investigation', sessionId: events[0].sessionId, investigationId: events[0].investigationId })
    expect(cancelled.status).toBe(204); await reading
    release(); await new Promise(r => setTimeout(r, 10))
    expect(events.at(-1)?.type).toBe('investigation-cancelled')
    expect(app.publicationHistory(events[0].investigationId)?.verificationIds).toEqual([])
    expect(transport.calls[0].signal.aborted).toBe(true)
  })
  it('unknown parcel stays unresolved without any provider call', async () => {
    const { url, transport } = await serve(), events: AgentEvent[] = []
    await collect(await post(url, start(DEMO_PARCELS.unknown)), events)
    expect(events.at(-1)).toMatchObject({ type: 'investigation-failed' })
    const lookup = events.flatMap(e => e.type === 'evidence-collected' ? e.evidence : []).find(e => e.type === 'parcel-lookup-outcome')
    expect(lookup).toMatchObject({ data: { conclusion: 'absence-not-established' } }); expect(transport.calls).toHaveLength(0)
  })
  it('synthetic documents remain refused through the actual loop', async () => {
    let gen = 0
    const transport = traced({ async create(params) {
      if (++gen === 1) {
        const e = demoContext(params).evidence.find(e => e.type === 'property-record')!
        return withThinking('toolu_document', 'buildEvidencePacket', { parcelId: DEMO_PARCELS.aboveRange, fiscalYear: 2027, evidenceIds: [e.evidenceId] })
      }
      return withThinking('toolu_stop', 'stop_investigation', {})
    } })
    const { url } = await serve(transport), events = await intake(url)
    await finish(url, events)
    expect(events.find(e => e.type === 'tool-completed' && e.tool === 'buildEvidencePacket')).toMatchObject({ outcome: 'invalid-input' })
    expect(events.some(e => e.type === 'verified-result')).toBe(false)
  })
  it('returns typed pre-stream errors at the 16 KiB request boundary', async () => {
    const { url, transport } = await serve()
    const res = await post(url, { ...start(), message: 'x'.repeat(17000) })
    expect(res.status).toBe(413); expect(safeParseContract('ApiErrorResponse', await res.json()).ok).toBe(true); expect(transport.calls).toHaveLength(0)
  })
  it('raw homeowner text never reaches outbound provider payloads', async () => {
    const { url, transport } = await serve(), events: AgentEvent[] = []
    await collect(await post(url, { ...start(), message: 'PRIVATE OWNER PHONE 555-555-1234' }), events)
    await collect(await post(url, answer(events)), events); await finish(url, events); result(events)
    expect(JSON.stringify(transport.calls)).not.toContain('555-555-1234')
  })
})

describe('commit ordering and application lifetime', () => {
  it('rejects invalid final event envelope before commitment', async () => {
    const counts: Record<string, number> = {}
    const { url, app } = await serve(traced(), { investigation: { now: NOW, newId: kind => {
      const n = counts[kind] = (counts[kind] ?? 0) + 1
      return kind === 'evt' && n === 20 ? 'invalid' : `${kind}_${String(n).padStart(8, '0')}`
    } } }), events = await intake(url)
    await finish(url, events)
    expect(events.at(-1)).toMatchObject({ type: 'investigation-failed', error: { code: 'internal-error' } })
    expect(app.publicationHistory(events[0].investigationId)?.verificationIds).toEqual([])
    expect(safeParseContract('AgentEventStream', events).ok).toBe(true)
  })
  it('keeps committed history after terminal delivery fails and refuses replay', async () => {
    const app = createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport: createOfflineDemoTransport(), investigation: { now: NOW } })
    const events: AgentEvent[] = []
    async function run(req: ClientRequest, fail = false) {
      const r = await app.handler(req, { signal: signal() }); if (r.kind !== 'stream') throw new Error('No stream')
      return r.run({ async emit(event) { if (fail && event.type === 'verified-result') throw new Error('Delivery lost'); events.push(event) } })
    }
    await run(start()); await run(answer(events)); const request = answer(events)
    expect(await run(request, true)).toEqual({ kind: 'disconnected' })
    expect(app.publicationHistory(events[0].investigationId)?.verificationIds).toHaveLength(1)
    expect(await app.handler(request, { signal: signal() })).toMatchObject({ kind: 'error' })
    expect(app.publicationHistory(events[0].investigationId)?.verificationIds).toHaveLength(1)
  })
  it('abandons an unconsumed disconnected stream safely', async () => {
    const app = createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport: createOfflineDemoTransport(), investigation: { now: NOW } })
    const controller = new AbortController(), r = await app.handler(start(), { signal: controller.signal })
    controller.abort()
    if (r.kind !== 'stream') throw new Error('No stream')
    expect(await r.run({ emit: async () => { throw new Error('Must not emit') } })).toEqual({ kind: 'disconnected' })
  })
  it('refuses production startup and mode overrides before any transport call', () => {
    const transport = traced(); vi.stubEnv('NODE_ENV', 'production')
    expect(() => createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport })).toThrow('Local synthetic demo mode required')
    vi.stubEnv('NODE_ENV', 'test')
    expect(() => createDemoApplication({ mode: 'production' as never, config: offlineDemoConfig(), transport })).toThrow()
    expect(transport.calls).toHaveLength(0)
  })
})

it('accepted historical-transcript privacy correction rejects real evidence before dispatch', async () => {
  const transport = traced(), providers = createProviderFactory({ config: offlineDemoConfig(), transport })
  const realRegistry = createDonnaRegistry({ citywide: null }), realState = caseState()
  const real = await realRegistry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: '2201042000' } }), realState)
  expect(real.kind).toBe('result')
  const dataset = syntheticDemoDataset(), syntheticState = caseState({ requestedFiscalYear: 2027, fiscalYearConfirmed: true, analysisMode: 'current-year', dataset: dataset.ref, parcel: { status: 'confirmed', parcelId: DEMO_PARCELS.aboveRange, confirmedOn: '2026-12-02' } })
  const session = providers.openSession({ authorization: { sessionId: syntheticState.sessionId, maxUsdMicros: 5000000 }, callLimits: { maxInputTokens: 200000, maxOutputTokens: 8000 }, mode: 'synthetic-demo' })
  const provider = session.forInvestigation(syntheticState.investigationId), usage = session.usage()
  const out = await provider.generate({ instructions: 'Investigate synthetic context only.', context: { caseState: syntheticState, evidence: [] }, messages: [
    { role: 'assistant', decision: { kind: 'tools', calls: [{ callRef: 'toolu_history', tool: 'lookupParcel', args: { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: DEMO_PARCELS.aboveRange as never } } }] } },
    { role: 'tool', callRef: 'toolu_history', outcome: real },
  ] }, { signal: signal(), timeoutMs: 20000 })
  expect(out).toEqual({ kind: 'failure', code: 'unavailable' }); expect(transport.calls).toHaveLength(0); expect(session.usage()).toEqual(usage)
})
