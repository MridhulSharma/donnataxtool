/**
 * C-05: an AgentUnderTest that runs the ACTUAL merged runtime (A-05s–A-08), offline.
 *
 * Composed here exactly as server/bootstrap.ts composes the synthetic demo: the real demo registry, the real provider
 * factory, the real investigation handler and a real publication coordinator per investigation, served by the real
 * HTTP layer on 127.0.0.1 (an ephemeral port, one server per case). Only the external Messages transport is replaced,
 * by `createOfflineDemoTransport()`. No network, no key, no paid call.
 *
 * What this adapter adds, and nothing more:
 *   - a recording wrapper around the registry: every ToolResult the registry returns is captured as returned; tool
 *     execution and the trusted store are delegated unchanged;
 *   - a capture of the provider sessions, so the session's cumulative usage is read ONCE at the end (generation and
 *     critic share one account; nothing is summed twice). Unknown or incomplete usage is reported as unknown;
 *   - the scenario clock: the investigation's `now` is the case's `asOf` date, so dates come from the runtime itself,
 *     never rewritten afterwards;
 *   - answers to the runtime's own parcel and fiscal-year confirmations, correlated with the question it asked
 *     (session, investigation, question id). Any other question is not answered: the run stops there and is scored
 *     as it stands;
 *   - the harness's cancellation signal: it aborts the open request, and a cancel-investigation is sent.
 *
 * Refusals: a request the runtime refuses comes back as its own ApiErrorResponse, which carries a code and no field
 * path, so `issuePath` is never invented. Anything the adapter itself could not do is an adapter diagnostic
 * (`adapterNotes`), never presented as a runtime refusal.
 */
import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createDemoRegistry } from '../../server/demo'
import { createOfflineDemoTransport, offlineDemoConfig } from '../../server/demo/offline-transport'
import { startAgentServer } from '../../server/http'
import { createInvestigationHandler } from '../../server/investigation'
import { budgetFromConfig, createProviderFactory, type MessagesTransport } from '../../server/provider'
import { createPublicationCoordinator } from '../../server/publication'
import type { ProviderFactory, SessionProvider, UsageSnapshot } from '../../server/agent/interfaces'
import type { ToolRegistry } from '../../server/registry'
import { safeParseContract, type AgentEvent, type ClientRequest } from '../../shared/contracts'
import type { AgentRun, AgentUnderTest, GoldenCase, Usage } from './harness'

export const INTEGRATED_AGENT_VERSION = 'c05-integrated-0.1.0'

/** What the adapter observed outside the stream: diagnostics only, never scored. */
export interface IntegratedObservation {
  transportCalls: number
  usage: UsageSnapshot | null
  answered: string[]
  adapterNotes: string[]
}

export interface IntegratedOptions {
  /** The external Messages transport; default: the offline demo transport. Never a live one here. */
  transport?: () => MessagesTransport
  /** Receives what the adapter observed for each case (tests and reports). */
  observe?: (caseId: string, observation: IntegratedObservation) => void
}

/** The case's date as the runtime's clock: noon in Boston on `asOf`. */
export function scenarioClock(asOf: string): () => Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(`asOf is not a calendar date: ${asOf}`)
  const at = new Date(`${asOf}T17:00:00Z`)
  return () => new Date(at)
}

function compose(transport: MessagesTransport, now: () => Date) {
  const config = offlineDemoConfig()
  const inner = createDemoRegistry({ mode: 'synthetic-demo' })
  const toolResults: unknown[] = []
  const registry: ToolRegistry = {
    tools: inner.tools,
    async execute(request, caseState) {
      const outcome = await inner.execute(request, caseState)
      if (outcome.kind === 'result') toolResults.push(JSON.parse(JSON.stringify(outcome.result)))
      return outcome
    },
    store: (investigationId) => inner.store(investigationId),
  }
  const realProviders = createProviderFactory({ config, transport })
  const sessions = new Map<string, SessionProvider>()
  const providers: ProviderFactory = {
    openSession(input) {
      const session = realProviders.openSession(input)
      sessions.set(input.authorization.sessionId, session)
      return session
    },
  }
  const handler = createInvestigationHandler(
    {
      registry,
      providers,
      budget: budgetFromConfig(config),
      mode: 'synthetic-demo',
      publication: ({ investigationId, store }) =>
        createPublicationCoordinator({
          investigationId,
          store,
          mode: 'synthetic-test',
          verifier: { newVerificationId: () => `ver_${randomBytes(16).toString('hex')}`, now: () => now().toISOString() },
          critic: { provider: { version: 'unconfigured', review: async () => { throw new Error('Current critic controls required') } } },
        }),
    },
    { now },
  )
  return { handler, toolResults, sessions }
}

type StartRequest = Extract<ClientRequest, { type: 'start-investigation' }>

/** Runs the actual application on each case. Backend: the external model transport is a mock. */
export function createIntegratedAgent(options: IntegratedOptions = {}): AgentUnderTest & { execution: { application: 'composed-runtime'; transport: 'offline-mock' } } {
  return {
    name: 'integrated-offline-runtime',
    version: INTEGRATED_AGENT_VERSION,
    backend: 'mock',
    execution: { application: 'composed-runtime', transport: 'offline-mock' },
    async run(input: GoldenCase['input'], { caseId, signal }): Promise<AgentRun> {
      const notes: string[] = []
      const answered: string[] = []
      let transportCalls = 0
      const base = options.transport?.() ?? createOfflineDemoTransport()
      const transport: MessagesTransport = { create: (params, o) => { transportCalls++; return base.create(params, o) } }
      const app = compose(transport, scenarioClock(input.asOf))
      const server: Server = await startAgentServer({ handler: app.handler, host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agent`
      const events: AgentEvent[] = []
      const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
      let open: { sessionId: string; investigationId: string } | null = null
      const onAbort = () => {
        if (open) void fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contractVersion: '0.2', type: 'cancel-investigation', ...open }) }).catch(() => {})
      }
      signal.addEventListener('abort', onAbort, { once: true })
      const finish = (run: AgentRun): AgentRun => {
        const session = [...app.sessions.values()].at(-1) ?? null
        const usage = session ? session.usage() : null
        options.observe?.(caseId, { transportCalls, usage: usage ? { ...usage } : null, answered, adapterNotes: notes })
        return run
      }
      try {
        let response = await post(input.request)
        for (let turn = 0; turn < 8; turn++) {
          if (response.status !== 200) {
            const body: unknown = await response.json().catch(() => null)
            const envelope = safeParseContract('ApiErrorResponse', body)
            if (!envelope.ok) {
              notes.push(`the runtime answered ${response.status} without a valid ApiErrorResponse`)
              throw new Error(`adapter: unreadable ${response.status} response from the runtime`)
            }
            if (events.length > 0) {
              // A continuation was refused: the stream so far is what the runtime produced.
              notes.push(`a continuation was refused by the runtime with ${envelope.value.error.code}`)
              return finish({ kind: 'stream', events, toolResults: app.toolResults, usage: usageOf(app.sessions) })
            }
            return finish({ kind: 'refused', code: envelope.value.error.code, usage: usageOf(app.sessions) })
          }
          const text = await response.text()
          for (const line of text.split('\n').filter(Boolean)) {
            const parsed = safeParseContract('AgentEvent', JSON.parse(line))
            if (!parsed.ok) {
              notes.push('the runtime streamed a line that is not a contract-valid AgentEvent')
              throw new Error('adapter: invalid event line from the runtime')
            }
            events.push(parsed.value)
          }
          const last = events.at(-1)
          if (!last) throw new Error('adapter: the runtime answered with an empty stream')
          open = { sessionId: last.sessionId, investigationId: last.investigationId }
          if (last.type !== 'clarification-required') break
          const kind = last.question.kind
          if (kind !== 'confirm-parcel' && kind !== 'confirm-fiscal-year') {
            notes.push(`the runtime asked ${kind}; this adapter answers only parcel and fiscal-year confirmations`)
            break
          }
          answered.push(kind)
          response = await post({
            contractVersion: '0.2',
            type: 'answer-clarification',
            sessionId: last.sessionId,
            investigationId: last.investigationId,
            questionId: last.question.questionId,
            answer: { kind: 'confirmation', confirmed: true },
          })
        }
        return finish({ kind: 'stream', events, toolResults: app.toolResults, usage: usageOf(app.sessions) })
      } finally {
        signal.removeEventListener('abort', onAbort)
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    },
  }
}

/**
 * The session's cumulative usage, read once. Incomplete usage (a response without full usage, charged conservatively)
 * is reported as unknown, never as a measurement.
 */
function usageOf(sessions: Map<string, SessionProvider>): Usage | undefined {
  const session = [...sessions.values()].at(-1)
  if (!session) return undefined
  const u = session.usage()
  if (u.usageIncomplete) return undefined
  return { inputTokens: u.inputTokens, outputTokens: u.outputTokens, costUsd: u.chargedUsdMicros / 1_000_000 }
}

export type { StartRequest }
