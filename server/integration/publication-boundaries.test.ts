/** Focused M7/M11/M12 regressions. Real issuance/authorization; transport only offline. */
import { afterEach, expect, it, vi } from 'vitest'
import * as contracts from '../../shared/contracts'
import type { AgentEvent, CaseState, ClientRequest } from '../../shared/contracts'
import { createDemoRegistry, DEMO_PARCELS } from '../demo'
import { createOfflineDemoTransport, offlineDemoConfig } from '../demo/offline-transport'
import { createProviderFactory, budgetFromConfig, type MessagesTransport } from '../provider'
import { createInvestigationHandler, type InvestigationOptions } from '../investigation'
import { createPublicationCoordinator, type PublicationCoordinator } from '../publication'

const NOW = () => new Date('2026-12-02T20:00:00Z')
const signal = () => new AbortController().signal
const start = (sessionId: CaseState['sessionId'] | null = null): ClientRequest => ({
  contractVersion: '0.2', type: 'start-investigation', sessionId, requestedFiscalYear: 2027,
  parcelQuery: { by: 'parcel-id', parcelId: contracts.ParcelId.parse(DEMO_PARCELS.aboveRange) }, message: null,
})
function app(options: InvestigationOptions = {}, transport: MessagesTransport = createOfflineDemoTransport(), observe?: (coordinator: PublicationCoordinator) => PublicationCoordinator) {
  const config = offlineDemoConfig()
  const coordinators = new Map<string, PublicationCoordinator>()
  const handler = createInvestigationHandler({ registry: createDemoRegistry({ mode: 'synthetic-demo' }),
    providers: createProviderFactory({ config, transport }), budget: budgetFromConfig(config), mode: 'synthetic-demo',
    publication: ({ investigationId, store }) => {
      const coordinator = createPublicationCoordinator({ investigationId, store, mode: 'synthetic-test',
        verifier: { newVerificationId: () => `ver_boundary_${++verificationId}`, now: () => NOW().toISOString() },
        critic: { provider: { version: 'unconfigured', review: async () => { throw new Error('Current critic required') } } },
      })
      coordinators.set(investigationId, coordinator)
      return observe ? observe(coordinator) : coordinator
    },
  }, { now: NOW, ...options })
  return { handler, coordinators }
}
let verificationId = 0
function answer(events: AgentEvent[]): ClientRequest {
  const event = [...events].reverse().find(e => e.type === 'clarification-required')!
  if (event.type !== 'clarification-required') throw new Error('No question')
  return { contractVersion: '0.2', type: 'answer-clarification', sessionId: event.sessionId,
    investigationId: event.investigationId, questionId: event.question.questionId, answer: { kind: 'confirmation', confirmed: true } }
}
async function consume(runtime: ReturnType<typeof app>, request: ClientRequest, events: AgentEvent[]) {
  const response = await runtime.handler(request, { signal: signal() })
  if (response.kind !== 'stream') throw new Error('Expected stream')
  return response.run({ async emit(event) { expect(contracts.safeParseContract('AgentEvent', event).ok).toBe(true); events.push(event) } })
}
afterEach(() => vi.restoreAllMocks())

it('M7: an aborted continuation never consumed becomes terminal, and its session remains usable', async () => {
  // Observe real CaseState validation rather than adding a lifecycle diagnostic API.
  const parsing = vi.spyOn(contracts, 'safeParseContract')
  const runtime = app(), events: AgentEvent[] = []
  await consume(runtime, start(), events)
  const request = answer(events), controller = new AbortController()
  const abandoned = await runtime.handler(request, { signal: controller.signal })
  expect(abandoned.kind).toBe('stream')
  controller.abort()
  // Deliberately NEVER invoke abandoned.run(): doing so would mask the removed listener.
  const cancelled = parsing.mock.calls.flatMap(([name], index) => {
    const result = parsing.mock.results[index]
    if (name !== 'CaseState' || result?.type !== 'return') return []
    const parsed = result.value as contracts.ParseResult<CaseState>
    return parsed.ok && parsed.value.status === 'cancelled' ? [parsed.value] : []
  })
  expect(cancelled).toHaveLength(1)
  expect(cancelled[0].investigationId).toBe(request.type === 'answer-clarification' ? request.investigationId : '')
  expect(cancelled[0].sessionId).toBe(events[0].sessionId)
  expect(await runtime.handler(request, { signal: signal() })).toMatchObject({ kind: 'error' })
  const next: AgentEvent[] = []
  await consume(runtime, start(events[0].sessionId), next)
  expect(next[0].sessionId).toBe(events[0].sessionId)
  expect(next[0].investigationId).not.toBe(events[0].investigationId)
  expect(next.at(-1)?.type).toBe('clarification-required')
  expect(runtime.coordinators.get(events[0].investigationId)!.history().verificationIds).toEqual([])
})

it('M11: deadline invalidation during final preparation prevents synchronous commitment', async () => {
  let tick = 0, verified = false
  const offline = createOfflineDemoTransport()
  const transport: MessagesTransport = { async create(params, control) {
    const response = await offline.create(params, control)
    if (params.output_config?.format) verified = true
    return response
  } }
  let id = 0
  const commits: ReturnType<typeof vi.fn<PublicationCoordinator['commit']>>[] = []
  const runtime = app({ monotonicNow: () => tick, newId: kind => {
    // Existing synchronous application ID seam: model elapsed serialization/validation
    // at precisely the boundary between the two real lifecycle guards.
    if (kind === 'evt' && verified) { verified = false; tick = 120001 }
    return `${kind}_boundary_${++id}`
  } }, transport, coordinator => { const commit = vi.fn(coordinator.commit); commits.push(commit); return { ...coordinator, commit } })
  const events: AgentEvent[] = []
  await consume(runtime, start(), events); await consume(runtime, answer(events), events)
  await consume(runtime, answer(events), events)
  expect(events.at(-1)).toMatchObject({ type: 'investigation-failed', error: { code: 'timeout' } })
  expect(events.some(e => e.type === 'verified-result')).toBe(false)
  expect(commits[0]).not.toHaveBeenCalled()
  expect(runtime.coordinators.get(events[0].investigationId)!.history().verificationIds).toEqual([])
})

it('M12: outgoing publication consumes all three actual committed immutable snapshot fields', async () => {
  const reads: string[] = []
  let committed: Extract<ReturnType<PublicationCoordinator['commit']>, { ok: true }>['publication'] | undefined
  const runtime = app({}, createOfflineDemoTransport(), coordinator => ({ ...coordinator,
    commit(candidate) {
      const result = coordinator.commit(candidate) // Actual authorization and private history commitment.
      if (!result.ok) return result
      committed = result.publication
      // Read instrumentation only: every property returns its exact real frozen value.
      // No replacement claims, manufactured approval, registration API or production hook.
      return { ok: true, publication: new Proxy(result.publication, { get(target, key, receiver) {
        if (typeof key === 'string') reads.push(key)
        return Reflect.get(target, key, receiver)
      } }) }
    },
  }))
  const events: AgentEvent[] = []
  await consume(runtime, start(), events); await consume(runtime, answer(events), events)
  await consume(runtime, answer(events), events)
  const last = events.at(-1)!
  expect(last.type).toBe('verified-result')
  expect(committed).toBeDefined()
  expect(reads).toEqual(expect.arrayContaining(['claims', 'evidence', 'verification']))
  expect(Object.isFrozen(committed)).toBe(true)
  expect(Object.isFrozen(committed!.claims[0])).toBe(true)
  if (last.type !== 'verified-result') throw new Error('Not published')
  expect(last.claims).toEqual(committed!.claims)
  expect(last.evidence).toEqual(committed!.evidence)
  expect(last.verification).toEqual(committed!.verification)
  expect(runtime.coordinators.get(last.investigationId)!.history().verificationIds).toEqual([last.verification.verificationId])
})
