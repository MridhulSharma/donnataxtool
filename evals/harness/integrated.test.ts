/**
 * C-05: the harness on the ACTUAL merged runtime, offline. Only the external Messages transport is a mock; any request
 * to a host other than 127.0.0.1 fails the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOfflineDemoTransport } from '../../server/demo/offline-transport'
import type { MessagesTransport } from '../../server/provider'
import { safeParseContract } from '../../shared/contracts'
import golden from '../golden/cases.v0.json'
import { exitCodeFor, runHarness, toMarkdown, type GoldenCase } from './harness'
import demo from './integrated-cases.json'
import { createIntegratedAgent, scenarioClock, type IntegratedObservation } from './integrated'

const DEMO = demo.cases as unknown as GoldenCase[]
const GOLDEN = golden.cases as unknown as GoldenCase[]
const byId = (id: string) => DEMO.find((c) => c.id === id)!

let outbound = 0
const nativeFetch = globalThis.fetch
beforeEach(() => {
  outbound = 0
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname !== '127.0.0.1') {
      outbound++
      throw new Error('External network prohibited')
    }
    return nativeFetch(input, init)
  })
})
afterEach(() => {
  expect(outbound).toBe(0)
  vi.unstubAllGlobals()
})

function observed() {
  const seen: Record<string, IntegratedObservation> = {}
  return { seen, observe: (id: string, o: IntegratedObservation) => void (seen[id] = o) }
}

describe('C-05 integrated: the three demo scenarios on the actual offline runtime', () => {
  it('above-range, within-range and insufficient sales all pass, as an injected run of the composed runtime', async () => {
    const { seen, observe } = observed()
    const report = await runHarness(DEMO, createIntegratedAgent({ observe }), { timeoutMs: 30_000 })
    for (const c of report.cases) expect(c.status, `${c.id}: ${c.checks.filter((k) => !k.pass).map((k) => `${k.id} ${k.detail}`).join('; ')}`).toBe('pass')
    expect(exitCodeFor(report)).toBe(0)
    expect(report).toMatchObject({ mode: 'injected', agent: { name: 'integrated-offline-runtime', declaredBackend: 'mock' } })
    // The dataset is what the runtime's evidence says, never relabelled.
    expect(report.datasetVersion).toBe('synthetic.demo.fy2027.v1')
    expect(report.datasets).toMatchObject({ status: 'single', casesWithEvidence: 3 })
    // Latency is execution measured here; usage is the session's own, complete, read once per case.
    expect(report.totals.latencyMs.kind).toBe('execution')
    expect(report.totals.tokens).toMatchObject({ coverage: 'complete', inputCoverage: { coverage: 'complete' }, outputCoverage: { coverage: 'complete' } })
    for (const id of ['DEMO-01', 'DEMO-02', 'DEMO-03']) {
      const o = seen[id]
      expect(o.answered).toEqual(['confirm-parcel', 'confirm-fiscal-year'])
      expect(o.adapterNotes).toEqual([])
      expect(o.usage).toMatchObject({ usageIncomplete: false })
      const c = report.cases.find((r) => r.id === id)!
      // Generation and critic calls share one account: the case's tokens are that account, not a per-call sum.
      expect(c.metrics).toMatchObject({ inputTokens: o.usage!.inputTokens, outputTokens: o.usage!.outputTokens, costUsd: o.usage!.chargedUsdMicros / 1_000_000 })
      expect(o.transportCalls).toBeGreaterThan(0)
    }
  }, 60_000)

  it('the stream and the ToolResults are the runtime\'s own: contract-valid, correlated, and bound to their calls', async () => {
    const run = await createIntegratedAgent().run(byId('DEMO-01').input, { caseId: 'DEMO-01', signal: new AbortController().signal })
    if (run.kind !== 'stream') throw new Error('expected a stream')
    const stream = safeParseContract('AgentEventStream', run.events)
    expect(stream.ok).toBe(true)
    if (!stream.ok) return
    const events = stream.value
    // One session and one investigation across the start and both continuations, with continuous sequence numbers.
    expect(new Set(events.map((e) => e.sessionId)).size).toBe(1)
    expect(new Set(events.map((e) => e.investigationId)).size).toBe(1)
    expect(events.map((e) => e.sequence)).toEqual(events.map((_, i) => i))
    const questions = events.filter((e) => e.type === 'clarification-required')
    expect(questions.map((q) => (q.type === 'clarification-required' ? q.question.kind : ''))).toEqual(['confirm-parcel', 'confirm-fiscal-year'])
    // Every ToolResult parses, and each answers a call the stream started and completed.
    const completed = new Set(events.flatMap((e) => (e.type === 'tool-completed' ? [e.toolCallId] : [])))
    expect(run.toolResults!.length).toBe(completed.size)
    for (const t of run.toolResults!) {
      const parsed = safeParseContract('ToolResult', t)
      expect(parsed.ok).toBe(true)
      if (parsed.ok) expect(completed.has(parsed.value.toolCallId)).toBe(true)
    }
    expect(JSON.stringify(run)).not.toContain('OFFLINE MOCK')
  }, 30_000)

  it('the scenario clock is the runtime\'s clock: dates are emitted by the runtime, not rewritten', async () => {
    const input = { ...byId('DEMO-01').input, asOf: '2027-03-01' }
    const run = await createIntegratedAgent().run(input, { caseId: 'x', signal: new AbortController().signal })
    if (run.kind !== 'stream') throw new Error('expected a stream')
    const first = run.events[0] as { asOf: string; emittedAt: string }
    expect(first.asOf).toBe('2027-03-01')
    expect(Date.parse(first.emittedAt)).toBe(scenarioClock('2027-03-01')().getTime())
    expect(() => scenarioClock('March 1')).toThrow()
  }, 30_000)

  it('the harness\'s cancellation reaches the runtime: a hung model call is aborted and the case times out', async () => {
    let sawAbort = false
    const hanging = (): MessagesTransport => ({
      create: (_params, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            sawAbort = true
            reject(new Error('aborted'))
          })
        }),
    })
    const report = await runHarness([byId('DEMO-01')], createIntegratedAgent({ transport: hanging }), { timeoutMs: 1_500 })
    expect(report.cases[0].status).toBe('timeout')
    await vi.waitFor(() => expect(sawAbort).toBe(true), { timeout: 5_000 })
  }, 30_000)

  it('a response without complete usage is unknown usage: never reported as zero or as a complete measurement', async () => {
    const withoutUsage = (): MessagesTransport => {
      const inner = createOfflineDemoTransport()
      return {
        async create(params, options) {
          const reply = (await inner.create(params, options)) as { usage?: unknown }
          delete reply.usage
          return reply as never
        },
      }
    }
    const { seen, observe } = observed()
    const report = await runHarness([byId('DEMO-01')], createIntegratedAgent({ transport: withoutUsage, observe }), { timeoutMs: 30_000 })
    const o = seen['DEMO-01']
    expect(o.usage).toMatchObject({ usageIncomplete: true })
    expect(o.usage!.chargedUsdMicros).toBeGreaterThan(0) // charged conservatively by the runtime
    expect(report.cases[0].metrics).toMatchObject({ inputTokens: null, outputTokens: null, costUsd: null })
    expect(report.totals).toMatchObject({ costUsd: null, cost: { coverage: 'none' }, tokens: { input: null, output: null, coverage: 'none' } })
  }, 30_000)
})

describe('C-05 integrated: refusals, failures and adapter diagnostics are kept apart', () => {
  it('an invalid request is the runtime\'s own refusal envelope: its code, and no invented field path', async () => {
    const input = { ...byId('DEMO-01').input, request: { ...byId('DEMO-01').input.request, parcelQuery: { by: 'parcel-id', parcelId: '12345' } } }
    const run = await createIntegratedAgent().run(input, { caseId: 'x', signal: new AbortController().signal })
    expect(run).toEqual({ kind: 'refused', code: 'invalid-schema', usage: undefined })
  }, 30_000)

  it('an unknown parcel is a failed investigation from the runtime, not a refusal and not a pass', async () => {
    const input = { ...byId('DEMO-01').input, request: { ...byId('DEMO-01').input.request, parcelQuery: { by: 'parcel-id', parcelId: '9900099999' } } }
    const run = await createIntegratedAgent().run(input, { caseId: 'x', signal: new AbortController().signal })
    if (run.kind !== 'stream') throw new Error('expected a stream')
    expect((run.events.at(-1) as { type: string }).type).toBe('investigation-failed')
    expect(run.events.some((e) => (e as { type: string }).type === 'verified-result')).toBe(false)
  }, 30_000)

  it('a question the adapter does not answer is an adapter note, and the run is scored as it stands', async () => {
    let gen = 0
    const asks = (): MessagesTransport => {
      const inner = createOfflineDemoTransport()
      return {
        async create(params, options) {
          if (params.output_config?.format || ++gen > 1) return inner.create(params, options)
          return {
            id: 'msg_q', type: 'message', role: 'assistant', model: 'offline-demo', stop_reason: 'tool_use',
            content: [{ type: 'thinking', thinking: 'x', signature: 'sig-q' }, { type: 'tool_use', id: 'toolu_q', name: 'request_clarification', input: { question: 'confirm-owner-occupancy' } }],
            usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          } as never
        },
      }
    }
    const { seen, observe } = observed()
    const report = await runHarness([byId('DEMO-01')], createIntegratedAgent({ transport: asks, observe }), { timeoutMs: 30_000 })
    expect(seen['DEMO-01'].adapterNotes).toEqual(['the runtime asked confirm-owner-occupancy; this adapter answers only parcel and fiscal-year confirmations'])
    expect(report.cases[0].status).toBe('fail')
    expect(report.cases[0].checks.find((k) => k.id === 'terminates')!.pass).toBe(false)
  }, 30_000)
})

describe('C-05 integrated: the golden catalogue is a separate milestone', () => {
  it('the 16 golden cases (FY2026, real parcels) do not pass on the synthetic demo runtime, and are reported as failing', async () => {
    const report = await runHarness(GOLDEN, createIntegratedAgent(), { timeoutMs: 30_000 })
    expect(report.totals.cases).toBe(16)
    expect(report.totals.passed).toBe(0)
    expect(report.totals.notRun).toBe(0)
    expect(toMarkdown(report)).toContain('**0/16 passed**')
  }, 120_000)
})
