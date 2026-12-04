/**
 * C-06: the four runtime limits, enforced by the ACTUAL application (A-05s–A-08 on main), with only the external
 * Messages transport mocked. No network: any request to a host other than 127.0.0.1 fails the test.
 *
 * Each limit ends the investigation fail-closed with an `investigation-failed` event and a typed code. Evidence
 * already streamed may remain visible, but nothing becomes a verified publication: no `verified-result` event and no
 * verification in the coordinator's publication history.
 *
 *   tool-call cap          12 tool attempts, lookupParcel included             → tool-not-permitted
 *   correction attempts    2 corrections after the first rejected review       → verification-unavailable
 *   active investigation   120 s of active processing (not the 25 s watchdog)  → timeout
 *   session spend cap      a refused reservation, before any dispatch          → rate-limited
 *
 * The limits are RUNTIME_DEFAULTS (server/agent/interfaces.ts); limits.ts judges recorded runs against the same values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUNTIME_DEFAULTS } from '../../server/agent/interfaces'
import { createDemoApplication } from '../../server/bootstrap'
import { DEMO_PARCELS } from '../../server/demo'
import { createOfflineDemoTransport, demoContext, offlineDemoConfig, offlineReply, offlineTool, textBlocks } from '../../server/demo/offline-transport'
import type { MessageParams, MessagesTransport } from '../../server/provider'
import { config } from '../../server/provider/testkit'
import { safeParseContract, type AgentEvent, type ClientRequest } from '../../shared/contracts'
import { evaluateLimits } from './limits'

const NOW = () => new Date('2026-12-02T17:00:00Z')
const CALL_LIMITS = { maxInputTokens: 200000, maxOutputTokens: 8000 }

let outbound = 0
beforeEach(() => {
  outbound = 0
  vi.stubGlobal('fetch', () => {
    outbound++
    throw new Error('External network prohibited')
  })
})
afterEach(() => {
  expect(outbound).toBe(0)
  vi.unstubAllGlobals()
})

/** A transport that counts what it is asked, split into generation and critic calls. */
function counted(create: MessagesTransport['create']) {
  const calls = { generation: 0, critic: 0, total: 0 }
  const transport: MessagesTransport = {
    create(params, options) {
      calls.total++
      if (params.output_config?.format) calls.critic++
      else calls.generation++
      return create(params, options)
    },
  }
  return { calls, transport }
}

type AppOptions = Partial<Parameters<typeof createDemoApplication>[0]>
function app(transport: MessagesTransport, options: AppOptions = {}) {
  return createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport, investigation: { now: NOW }, ...options })
}
type App = ReturnType<typeof app>

const start = (): ClientRequest => ({ contractVersion: '0.2', type: 'start-investigation', sessionId: null, requestedFiscalYear: 2027, parcelQuery: { by: 'parcel-id', parcelId: DEMO_PARCELS.aboveRange as never }, message: null })
function answer(events: AgentEvent[]): ClientRequest {
  const q = [...events].reverse().find((e) => e.type === 'clarification-required')
  if (!q || q.type !== 'clarification-required') throw new Error('no question to answer')
  return { contractVersion: '0.2', type: 'answer-clarification', sessionId: q.sessionId, investigationId: q.investigationId, questionId: q.question.questionId, answer: { kind: 'confirmation', confirmed: true } }
}
async function send(a: App, request: ClientRequest, events: AgentEvent[]) {
  const response = await a.handler(request, { signal: new AbortController().signal })
  if (response.kind !== 'stream') throw new Error(`no stream: ${JSON.stringify(response)}`)
  await response.run({ emit: async (e) => void events.push(e) })
}
/** Start, confirm the parcel, confirm the fiscal year: the model loop runs on the last answer. */
async function investigate(a: App): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  await send(a, start(), events)
  await send(a, answer(events), events)
  await send(a, answer(events), events)
  expect(safeParseContract('AgentEventStream', events).ok).toBe(true)
  return events
}

/** Fail-closed: a typed failure, no verified result, nothing in the publication history. */
function expectFailClosed(a: App, events: AgentEvent[], code: string) {
  expect(events.at(-1)).toMatchObject({ type: 'investigation-failed', error: { code } })
  expect(events.some((e) => e.type === 'verified-result')).toBe(false)
  expect(a.publicationHistory(events[0].investigationId)?.verificationIds ?? []).toEqual([])
}

const step = (id: string, name: string, input: unknown) => offlineReply([{ type: 'thinking', thinking: `t-${id}`, signature: `s-${id}` }, offlineTool(id, name, input)])
function claimFrom(params: MessageParams) {
  const { caseState, evidence } = demoContext(params)
  const record = evidence.find((e) => e.type === 'property-record')
  if (!record || record.type !== 'property-record' || record.scope.kind !== 'parcel') throw new Error('no record in context')
  return {
    type: 'assessed-value', evidenceIds: [record.evidenceId], parcelId: record.scope.parcelId, fiscalYear: caseState.requestedFiscalYear, valuationDate: record.data.valuationDate,
    value: { unit: 'USD', amount: record.data.assessedTotal },
    explanation: { untrusted: true, text: `The FY2027 assessed value is $${record.data.assessedTotal.toLocaleString('en-US')}.` },
  }
}
const criticVerdicts = (params: MessageParams, verdict: 'pass' | 'reject') =>
  offlineReply([{ type: 'text', text: JSON.stringify({ verdicts: textBlocks(params).flatMap((t) => [...t.matchAll(/^claimId: (clm_[A-Za-z0-9_-]+)$/gm)]).map((m) => ({ claimId: m[1], verdict, reasons: verdict === 'reject' ? ['unsupported-conclusion'] : [] })) }) }], 'end_turn')

describe('C-06 runtime limits on the actual application (external transport mocked)', () => {
  it(`tool-call cap: exactly ${RUNTIME_DEFAULTS.toolAttempts} tool attempts, lookupParcel included, then tool-not-permitted and no publication`, async () => {
    let turn = 0
    const { calls, transport } = counted(async (params) => {
      if (params.output_config?.format) return criticVerdicts(params, 'pass')
      const { caseState } = demoContext(params)
      const args = { parcelId: caseState.parcel.status === 'confirmed' ? caseState.parcel.parcelId : '', fiscalYear: caseState.requestedFiscalYear }
      turn++
      // Four tool calls per turn, without end: the runtime must stop them.
      return offlineReply([{ type: 'thinking', thinking: `t${turn}`, signature: `s${turn}` }, ...[0, 1, 2, 3].map((i) => offlineTool(`toolu_cap_${turn}_${i}`, 'assess', args))])
    })
    const a = app(transport)
    const events = await investigate(a)
    const started = events.filter((e) => e.type === 'tool-started')
    expect(started).toHaveLength(RUNTIME_DEFAULTS.toolAttempts)
    expect(started[0]).toMatchObject({ tool: 'lookupParcel' })
    expectFailClosed(a, events, 'tool-not-permitted')
    expect(calls.critic).toBe(0)
    // The recorded run, judged by limits.ts with the runtime's own values: within the cap, and an honest ending.
    const judged = evaluateLimits({ events, spendUsd: 0 }, { maxToolCalls: RUNTIME_DEFAULTS.toolAttempts, maxCorrectionAttempts: RUNTIME_DEFAULTS.correctionAttempts, investigationTimeoutMs: RUNTIME_DEFAULTS.activeProcessingMs, spendCapUsd: 5 })
    expect(judged).toMatchObject({ validStream: true, limitReached: true, endingAcceptable: true, blocking: [] })
  })

  it(`correction attempts: at most ${RUNTIME_DEFAULTS.correctionAttempts}; the first review plus two corrections are three critic calls; then verification-unavailable and no publication`, async () => {
    let gen = 0
    const { calls, transport } = counted(async (params) => {
      if (params.output_config?.format) return criticVerdicts(params, 'reject') // every review rejects
      return step(`toolu_claim_${++gen}`, 'submit_claims', { claims: [claimFrom(params)] })
    })
    const a = app(transport)
    const events = await investigate(a)
    expect(calls.critic).toBe(1 + RUNTIME_DEFAULTS.correctionAttempts)
    expect(calls.generation).toBe(1 + RUNTIME_DEFAULTS.correctionAttempts)
    expect(events.filter((e) => e.type === 'verification-started')).toHaveLength(1 + RUNTIME_DEFAULTS.correctionAttempts)
    expectFailClosed(a, events, 'verification-unavailable')
  })

  it('active investigation time: 20-second steps never trip the 25-second watchdog, and crossing 120 s stops it with fewer than 12 tools', async () => {
    let t = 0
    const STEP = 20_000
    let gen = 0
    const { calls, transport } = counted(async (params) => {
      if (params.output_config?.format) return criticVerdicts(params, 'pass')
      t += STEP // each model call takes 20 s of active time, under the 25 s progress watchdog
      const { caseState } = demoContext(params)
      return step(`toolu_slow_${++gen}`, 'assess', { parcelId: caseState.parcel.status === 'confirmed' ? caseState.parcel.parcelId : '', fiscalYear: caseState.requestedFiscalYear })
    })
    const a = app(transport, { investigation: { now: NOW, monotonicNow: () => t } })
    const events = await investigate(a)
    expectFailClosed(a, events, 'timeout')
    // It was the 120 s deadline: it stopped on the call that reached it, long before the tool cap or the turn cap.
    expect(calls.generation).toBe(RUNTIME_DEFAULTS.activeProcessingMs / STEP)
    expect(events.filter((e) => e.type === 'tool-started').length).toBeLessThan(RUNTIME_DEFAULTS.toolAttempts)
    expect(STEP).toBeLessThan(25_000)
  })

  it('session spend cap: a reservation the budget refuses is rate-limited with zero transport calls, and nothing is published', async () => {
    const { calls, transport } = counted(createOfflineDemoTransport().create)
    const a = app(transport, { config: config({ DONNA_AGENT_SESSION_MAX_USD_MICROS: '1' }) })
    const events = await investigate(a)
    expect(calls.total).toBe(0)
    expectFailClosed(a, events, 'rate-limited')
  })

  it('session spend cap: generation and critic charges accumulate across investigations in one session', async () => {
    const appWith = (budget: number) => {
      const { calls, transport } = counted(createOfflineDemoTransport().create)
      return { a: app(transport, { config: config({ DONNA_AGENT_SESSION_MAX_USD_MICROS: String(budget) }) }), calls }
    }
    const completes = async (budget: number) => (await investigate(appWith(budget).a)).at(-1)?.type === 'verified-result'
    // The smallest budget that admits one whole investigation (its generation and critic calls), on the actual app.
    let low = 1
    let high = 5_000_000
    expect(await completes(high)).toBe(true)
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (await completes(mid)) high = mid
      else low = mid + 1
    }
    const { a, calls } = appWith(low)
    const first = await investigate(a)
    expect(first.at(-1)?.type).toBe('verified-result')
    const account = () => a.providers.openSession({ authorization: { sessionId: first[0].sessionId, maxUsdMicros: low }, callLimits: CALL_LIMITS, mode: 'synthetic-demo' }).usage()
    const spent = account().chargedUsdMicros
    expect(spent).toBeGreaterThan(0)
    expect(calls).toEqual({ generation: 2, critic: 1, total: 3 })
    // The same investigation again, in the same session: identical requests, refused only because of what was spent.
    const second: AgentEvent[] = []
    await send(a, { ...start(), sessionId: first[0].sessionId }, second)
    await send(a, answer(second), second)
    await send(a, answer(second), second)
    expectFailClosed(a, second, 'rate-limited')
    // Refused at a reservation before it could complete: fewer calls than the identical first investigation needed.
    expect(calls.total - 3).toBeLessThan(3)
    expect(account().chargedUsdMicros).toBeGreaterThanOrEqual(spent)
    expect(account()).toMatchObject({ reservedUsdMicros: 0, usageIncomplete: false })
  }, 60_000)

  it('unknown provider usage is charged conservatively and marked incomplete, never counted as zero or as a full measurement', async () => {
    const inner = createOfflineDemoTransport()
    const { transport } = counted(async (params, options) => {
      const reply = (await inner.create(params, options)) as { usage?: unknown }
      delete reply.usage
      return reply as never
    })
    const a = app(transport)
    const events = await investigate(a)
    const usage = a.providers.openSession({ authorization: { sessionId: events[0].sessionId, maxUsdMicros: 5_000_000 }, callLimits: CALL_LIMITS, mode: 'synthetic-demo' }).usage()
    expect(usage.usageIncomplete).toBe(true)
    // Charged at the reserved maximum, far above what a measured response of this size costs (20,000 micros for three).
    expect(usage.chargedUsdMicros).toBeGreaterThan(20_000)
    expect(usage.reservedUsdMicros).toBe(0)
  })
})
