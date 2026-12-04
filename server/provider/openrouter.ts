/** Anthropic Messages compatibility; no alternate inference protocol or model fallback. */
import Anthropic from '@anthropic-ai/sdk'
import { performance } from 'node:perf_hooks'
import { maximumCost, PRICING_TABLES, readUsage, type TokenUsage } from './pricing'
import type { ProviderConfig } from './config'
import { normalizeDecision } from './normalize'
import type { MessageParams, MessagesTransport } from './transport'

export interface ProviderObservation {
  phase: 'started' | 'completed' | 'failed'
  attempt: number
  provider: 'openrouter'
  requestedModel: string
  actualModel: string | null
  kind: 'generation' | 'critic'
  latencyMs: number
  usage: TokenUsage | null
  costUsd: number | null
  reservationUsdMicros: number
  status: number | null
  normalization: string | null
  correctionReasons: readonly string[]
}
export interface OpenRouterTransportOptions {
  apiKey: string
  fetch?: typeof fetch
  /** Trusted application observer. No prompts, responses, headers or credentials. */
  observe?: (event: Readonly<ProviderObservation>) => void
  /** Process-wide spending ceiling shared by every session using this transport. */
  maxTotalUsdMicros?: number
}

export function openRouterTransport(options: OpenRouterTransportOptions): MessagesTransport {
  const client = new Anthropic({ apiKey: null, authToken: options.apiKey, baseURL: 'https://openrouter.ai/api', maxRetries: 0,
    defaultHeaders: { 'X-OpenRouter-Metadata': 'enabled' }, ...(options.fetch ? { fetch: options.fetch } : {}) })
  const cap = options.maxTotalUsdMicros ?? 5_000_000
  if (!Number.isSafeInteger(cap) || cap <= 0) throw new Error('Invalid batch authorization')
  let charged = 0, reserved = 0, attempt = 0, blocked = false
  return Object.freeze({ async create(params: MessageParams, controls: { signal: AbortSignal; timeoutMs: number }) {
    if (blocked || controls.signal.aborted) throw new Error('Transport stopped')
    const rates = PRICING_TABLES['openrouter-2026-12-04'].models[params.model]
    if (!rates) throw new Error('Unpriced OpenRouter model')
    const body = { ...params, provider: { only: ['anthropic'], order: ['anthropic'], allow_fallbacks: false, require_parameters: true, data_collection: 'deny' } }
    const amount = maximumCost(new TextEncoder().encode(JSON.stringify(body)).length + 4096, params.max_tokens, rates)
    if (charged + reserved + amount > cap) throw new Error('Batch budget exhausted')
    const number = ++attempt, started = performance.now()
    let usage: TokenUsage | null = null, cost: number | null = null, actualModel: string | null = null, settled = false
    let normalization: string | null = null
    const correctionReasons: string[] = []
    if (typeof params.system === 'string') {
      const feedback = params.system.split('Application verification feedback: ')[1]?.split('\n')[0]
      if (feedback) try {
        const parsed = JSON.parse(feedback) as { findings?: { reasons?: unknown[] }[] }
        const allowed = new Set(['unknown-evidence', 'fabricated-source', 'mismatched-value', 'wrong-fiscal-year', 'wrong-parcel', 'unsupported-conclusion', 'inappropriate-legal-advice', 'invalid-date', 'insufficient-evidence', 'wrong-evidence-type'])
        for (const f of parsed.findings ?? []) for (const reason of f.reasons ?? []) if (typeof reason === 'string' && allowed.has(reason)) correctionReasons.push(reason)
      } catch { /* Diagnostics never affect verification. */ }
    }
    const event = (phase: ProviderObservation['phase'], status: number | null = null) => {
      options.observe?.(Object.freeze({ phase, attempt: number, provider: 'openrouter', requestedModel: params.model, actualModel,
        kind: params.output_config?.format ? 'critic' : 'generation', latencyMs: performance.now() - started, usage, costUsd: cost,
        reservationUsdMicros: amount, status, normalization, correctionReasons }))
    }
    try { event('started') } catch { blocked = true; throw new Error('Observation unavailable') }
    reserved += amount
    try {
      const response = await client.messages.create(body, { signal: controls.signal, timeout: Math.min(controls.timeoutMs, 20000), maxRetries: 0 })
      const raw = response as unknown as { model?: unknown; usage?: { cost?: unknown } }
      if (typeof raw.model === 'string' && /^[a-zA-Z0-9_./:-]{1,120}$/.test(raw.model)) actualModel = raw.model
      const reported = raw.usage?.cost
      cost = typeof reported === 'number' && Number.isFinite(reported) && reported >= 0 ? reported : null
      usage = readUsage(raw.usage)
      const billed = usage?.reportedCostUsdMicros
      if (cost === null || billed === undefined) throw new Error('Reported cost unavailable')
      // Keep actual cost even if a provider reports more than its reservation. Never continue that batch.
      reserved -= amount; charged += billed; settled = true
      if (billed > amount || charged + reserved > cap) throw new Error('Provider exceeded reservation')
      const native = params.model.slice('anthropic/'.length).replaceAll('.', '-')
      if (actualModel !== params.model && actualModel !== native) throw new Error('Unexpected model identity')
      if (!params.output_config?.format) { const normalized = normalizeDecision(response); normalization = normalized.ok ? 'valid' : normalized.code }
      event('completed', 200)
      return response
    } catch (error) {
      if (!settled) { reserved -= amount; charged += amount }
      // Unknown cost, cancellation or provider errors halt all further paid dispatch on this transport.
      blocked = true
      const status = error instanceof Anthropic.APIError ? error.status ?? null : null
      try { event('failed', status) } catch { /* The caller still fails closed. */ }
      if (error instanceof Anthropic.APIConnectionTimeoutError) throw new Anthropic.APIConnectionTimeoutError()
      throw new Error('OpenRouter call unavailable')
    }
  } })
}

/** Free metadata only. Refuse unsupported models or stale price assumptions before paid dispatch. */
export async function verifyOpenRouterCatalogue(config: ProviderConfig, doFetch: typeof fetch = fetch): Promise<void> {
  const response = await doFetch('https://openrouter.ai/api/v1/models?supported_parameters=tools', { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error('OpenRouter catalogue unavailable')
  const catalogue: unknown = await response.json()
  if (!catalogue || typeof catalogue !== 'object' || !Array.isArray((catalogue as { data?: unknown }).data)) throw new Error('Invalid catalogue')
  const models = (catalogue as { data: { id?: unknown; supported_parameters?: unknown; pricing?: Record<string, unknown> }[] }).data
  for (const id of new Set([config.generationModel, config.criticModel])) {
    const model = models.find(m => m.id === id), expected = PRICING_TABLES[config.pricingVersion].models[id]
    const parameters = model?.supported_parameters
    if (!model || !Array.isArray(parameters) || !['tools', 'tool_choice', 'structured_outputs'].every(p => parameters.includes(p))) throw new Error('Model capabilities unavailable')
    const price = (name: string) => {
      const value = model.pricing?.[name]
      if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) throw new Error('Model pricing unavailable')
      return Math.round(Number(value) * 1_000_000_000_000)
    }
    if (price('prompt') !== expected.inputPerMTok || price('completion') !== expected.outputPerMTok || price('input_cache_read') !== expected.cacheReadPerMTok || price('input_cache_write_1h') !== expected.cacheWritePerMTok) throw new Error('Model pricing changed')
  }
}
