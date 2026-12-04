/** Explicit local synthetic live mode. Keys remain in process memory; no public listener. */
import { appendFileSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createDemoApplication } from './bootstrap'
import { anthropicTransport, loadApiKey, loadProviderConfig, openRouterTransport, verifyOpenRouterCatalogue, type ProviderObservation } from './provider'

export function liveConfiguration(env: Readonly<Record<string, string | undefined>>) {
  if (env.NODE_ENV === 'production') throw new Error('Local demo only')
  if (env.DONNA_AGENT_PROVIDER !== 'openrouter' && env.DONNA_AGENT_PROVIDER !== 'anthropic') throw new Error('Explicit provider required')
  const config = loadProviderConfig(env)
  if (config.sessionMaxUsdMicros > 1_000_000) throw new Error('Live demo session cap is one dollar')
  let key: string
  if (config.provider === 'openrouter' && !env.OPENROUTER_API_KEY && env.DONNA_OPENROUTER_ENV_FILE) {
    // Parse data only, never source shell code. Do not copy, print or modify the credential file.
    let recovered: string | undefined
    try { recovered = parseEnv(readFileSync(env.DONNA_OPENROUTER_ENV_FILE, 'utf8')).OPENROUTER_API_KEY } catch { throw new Error('Credential unavailable') }
    key = loadApiKey({ ...env, OPENROUTER_API_KEY: recovered }, 'openrouter')
  } else key = loadApiKey(env, config.provider)
  return { config, key }
}

export async function createLiveDemoApplication(env: Readonly<Record<string, string | undefined>>, observe?: (event: Readonly<ProviderObservation>) => void, maxTotalUsdMicros = 5_000_000) {
  if (!Number.isSafeInteger(maxTotalUsdMicros) || maxTotalUsdMicros <= 0 || maxTotalUsdMicros > 5_000_000) throw new Error('Invalid batch ceiling')
  const { config, key } = liveConfiguration(env)
  if (config.provider === 'openrouter') await verifyOpenRouterCatalogue(config)
  const log = env.DONNA_AGENT_USAGE_LOG ?? '/private/tmp/donna-agent-usage.jsonl'
  const record = (event: Readonly<ProviderObservation>) => {
    appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n', { mode: 0o600 })
    observe?.(event)
  }
  const transport = config.provider === 'openrouter'
    ? openRouterTransport({ apiKey: key, observe: record, maxTotalUsdMicros })
    : anthropicTransport({ apiKey: key })
  return { app: createDemoApplication({ mode: 'synthetic-demo', config, transport,
    generationInstructions: 'Task: evaluate the confirmed synthetic parcel using valueBySales. If valued, submit an assessment-position claim for analysis sales using that evidence; if insufficient, submit a sales-valuation insufficient-evidence claim with its exact counts. Also submit an assessed-value claim citing the property-record evidence (not sales evidence) with a short explanation repeating only its typed fiscal year and assessed amount, so semantic review runs. On corrections, submit fresh claims WITHOUT claimId: feedback IDs identify rejected claims but must never be copied into submit_claims. Attribute figures to the synthetic records. Do not request occupancy or filing dates for this sales-only task, generate documents, or give legal advice.',
  }), config }
}
