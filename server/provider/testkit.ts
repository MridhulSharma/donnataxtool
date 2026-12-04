/**
 * Test helpers for the A-06 provider (not a test file, not used in production).
 * A scripted transport stands in for the Messages API: no key, no network, no paid call.
 */
import { InvestigationId, safeParseContract, SessionId, type CaseState, type Evidence } from '../../shared/contracts'
import type { CallControl, ModelRequest } from '../agent/interfaces'
import { caseFor, evidence } from '../verification/testkit'
import { loadProviderConfig, type ProviderConfig } from './config'
import type { MessageParams, MessagesTransport } from './transport'

export type Reply = (params: MessageParams, options: { signal: AbortSignal; timeoutMs: number }) => unknown

/** A transport that answers each call with the next scripted reply, recording what it was sent. */
export function scripted(...replies: Reply[]): MessagesTransport & { calls: { params: MessageParams; signal: AbortSignal; timeoutMs: number }[] } {
  const calls: { params: MessageParams; signal: AbortSignal; timeoutMs: number }[] = []
  return {
    calls,
    create: async (params, options) => {
      calls.push({ params: structuredClone(params), signal: options.signal, timeoutMs: options.timeoutMs })
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
      if (!reply) throw new Error('no scripted reply')
      return reply(params, options)
    },
  }
}

/** A Messages API response. */
export const message = (content: unknown[], stop_reason = 'tool_use', usage: unknown = { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }) =>
  ({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason, usage })

export const toolUse = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input })

/** A reply that never settles until its signal aborts, and then rejects as the SDK does. */
export const hang: Reply = (_params, { signal }) =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Request was aborted.')), { once: true }))

export const ENV_OK = Object.freeze({
  DONNA_AGENT_GENERATION_MODEL: 'claude-opus-5-5',
  DONNA_AGENT_CRITIC_MODEL: 'claude-sonnet-5-5',
  DONNA_AGENT_PRICING_VERSION: 'anthropic-2026-11-03',
  DONNA_AGENT_SESSION_MAX_USD_MICROS: '5000000',
  DONNA_AGENT_MAX_INPUT_TOKENS: '200000',
  DONNA_AGENT_MAX_OUTPUT_TOKENS: '8000',
})

export const config = (patch: Record<string, string | undefined> = {}): ProviderConfig => loadProviderConfig({ ...ENV_OK, ...patch })

export const PARCEL = '2209990000'
export const SESSION = 'ses_fixture0001'
export const INVESTIGATION = 'inv_fixture0001'

const SYNTHETIC_DATASET = {
  source: 'synthetic-fixture',
  datasetVersion: 'synthetic.local-02134.fy2026',
  fiscalYear: 2026,
  valuationDate: '2025-01-01',
  hasSalePrices: true,
}
export const LOCAL_DATASET = {
  source: 'local-extract',
  datasetVersion: 'local-02134.fy2026.2026-11-15',
  fiscalYear: 2026,
  valuationDate: '2025-01-01',
  generatedOn: '2026-11-15',
  zips: ['02134'],
  hasSalePrices: true,
}

/** The f14 case (synthetic parcel 2209990000, FY2026), with its synthetic dataset. */
export function syntheticCase(patch: Record<string, unknown> = {}): CaseState {
  const parsed = safeParseContract('CaseState', { ...caseFor(PARCEL, 2026), status: 'investigating', dataset: SYNTHETIC_DATASET, ...patch })
  if (!parsed.ok) throw new Error(`test case invalid: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

export const SYNTHETIC_EVIDENCE: Evidence[] = ['ev_f01_record', 'ev_f02_valuation', 'ev_f14_deadline'].map(evidence)

export function request(patch: Partial<ModelRequest> = {}): ModelRequest {
  return { instructions: 'Investigate the confirmed parcel.', context: { caseState: syntheticCase(), evidence: SYNTHETIC_EVIDENCE }, messages: [], ...patch }
}

export const control = (patch: Partial<CallControl> = {}): CallControl => ({ signal: new AbortController().signal, timeoutMs: 20_000, ...patch })

export const AUTH = { sessionId: SessionId.parse(SESSION), maxUsdMicros: 5_000_000 }
export const INV = InvestigationId.parse(INVESTIGATION)
export const LIMITS_OK = { maxInputTokens: 200_000, maxOutputTokens: 8000 }
