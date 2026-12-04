/**
 * Trusted deployment configuration for the provider, read from the server's
 * environment. Nothing here comes from a client or a model.
 *
 * Every value is required except the effort level. Anything missing or invalid
 * throws ProviderConfigurationError before a provider exists, so no paid call
 * can run on a guessed model, price or budget.
 */
import { createHash } from 'node:crypto'
import { CRITIC_VERSION } from '../verification/semantic'
import { PRICING_TABLES, maximumCost, validRates, type ModelRates } from './pricing'

/** The critic's version tag for C-03: names this provider and its model. */
export function criticVersionTag(model: string): string {
  return model.includes('/') ? `a06-or-${createHash('sha256').update(model).digest('hex').slice(0, 12)}` : `a06-${model}`
}
/** C-03's rule for the combined `criticVersion`. */
const C03_VERSION_TAG = /^[a-z0-9][a-z0-9.+-]{0,39}$/

export class ProviderConfigurationError extends Error {
  /** The variable or option at fault. Never its value. */
  readonly setting: string
  constructor(setting: string) {
    super(`Provider configuration is missing or invalid: ${setting}`)
    this.name = 'ProviderConfigurationError'
    this.setting = setting
  }
}

export const EFFORTS = ['low', 'medium', 'high'] as const
export type Effort = (typeof EFFORTS)[number]

export type ProviderName = 'anthropic' | 'openrouter'

export interface ProviderConfig {
  readonly provider: ProviderName
  readonly generationModel: string
  readonly criticModel: string
  readonly pricingVersion: string
  readonly generationRates: ModelRates
  readonly criticRates: ModelRates
  readonly effort: Effort
  /** The largest session authorization a caller may open. */
  readonly sessionMaxUsdMicros: number
  /** The largest per-call limits a caller may request. */
  readonly maxInputTokens: number
  readonly maxOutputTokens: number
}

/** What the bootstrap passes as `InvestigationDependencies.budget`. */
export interface BudgetConfig {
  readonly maxUsdMicros: number
  readonly callLimits: { readonly maxInputTokens: number; readonly maxOutputTokens: number }
}

export const ENV = Object.freeze({
  apiKey: 'ANTHROPIC_API_KEY',
  openRouterKey: 'OPENROUTER_API_KEY',
  provider: 'DONNA_AGENT_PROVIDER',
  generationModel: 'DONNA_AGENT_GENERATION_MODEL',
  criticModel: 'DONNA_AGENT_CRITIC_MODEL',
  pricingVersion: 'DONNA_AGENT_PRICING_VERSION',
  effort: 'DONNA_AGENT_EFFORT',
  sessionMaxUsdMicros: 'DONNA_AGENT_SESSION_MAX_USD_MICROS',
  maxInputTokens: 'DONNA_AGENT_MAX_INPUT_TOKENS',
  maxOutputTokens: 'DONNA_AGENT_MAX_OUTPUT_TOKENS',
})

/** Model ids: lowercase letters, digits, '.' and '-', short enough to name the critic version. */
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,29}$/
/** Hard ceilings on per-call token limits (the models' own output cap is 128K). */
const TOKEN_CEILING = 1_000_000
const OUTPUT_CEILING = 128_000

type Env = Readonly<Record<string, string | undefined>>

function required(env: Env, name: string): string {
  const v = env[name]
  if (typeof v !== 'string' || v.trim() === '' || v !== v.trim()) throw new ProviderConfigurationError(name)
  return v
}

function positiveInt(env: Env, name: string, max: number): number {
  const raw = required(env, name)
  if (!/^[1-9][0-9]{0,15}$/.test(raw)) throw new ProviderConfigurationError(name)
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || n > max) throw new ProviderConfigurationError(name)
  return n
}

/** Refuse a browser-exposed secret: Vite bundles every VITE_-prefixed variable it is given. */
function refuseBrowserSecrets(env: Env): void {
  for (const key of Object.keys(env)) {
    if (/^VITE_/i.test(key) && /(ANTHROPIC|API_?KEY|SECRET|TOKEN)/i.test(key)) throw new ProviderConfigurationError(key)
  }
}

export function loadProviderConfig(env: Env): ProviderConfig {
  refuseBrowserSecrets(env)
  const provider = env[ENV.provider] ?? 'anthropic'
  if (provider !== 'anthropic' && provider !== 'openrouter') throw new ProviderConfigurationError(ENV.provider)
  const generationModel = required(env, ENV.generationModel)
  const criticModel = required(env, ENV.criticModel)
  const modelPattern = provider === 'openrouter' ? /^anthropic\/claude-(?:sonnet|opus)-5\.5$/ : MODEL_ID
  if (!modelPattern.test(generationModel)) throw new ProviderConfigurationError(ENV.generationModel)
  if (!modelPattern.test(criticModel) || !C03_VERSION_TAG.test(`${CRITIC_VERSION}+${criticVersionTag(criticModel)}`)) {
    throw new ProviderConfigurationError(ENV.criticModel)
  }

  const pricingVersion = required(env, ENV.pricingVersion)
  const table = Object.hasOwn(PRICING_TABLES, pricingVersion) ? PRICING_TABLES[pricingVersion] : undefined
  if (!table || !table.version.startsWith(provider + '-')) throw new ProviderConfigurationError(ENV.pricingVersion)
  const generationRates = Object.hasOwn(table.models, generationModel) ? table.models[generationModel] : undefined
  const criticRates = Object.hasOwn(table.models, criticModel) ? table.models[criticModel] : undefined
  if (!validRates(generationRates)) throw new ProviderConfigurationError(ENV.generationModel)
  if (!validRates(criticRates)) throw new ProviderConfigurationError(ENV.criticModel)

  const effortRaw = env[ENV.effort]
  const effort = (effortRaw === undefined || effortRaw === '' ? 'low' : effortRaw) as Effort
  if (!EFFORTS.includes(effort)) throw new ProviderConfigurationError(ENV.effort)

  const sessionMaxUsdMicros = positiveInt(env, ENV.sessionMaxUsdMicros, Number.MAX_SAFE_INTEGER)
  const maxInputTokens = positiveInt(env, ENV.maxInputTokens, TOKEN_CEILING)
  const maxOutputTokens = positiveInt(env, ENV.maxOutputTokens, OUTPUT_CEILING)
  // One maximal call of each kind must be priceable within safe integers.
  try {
    maximumCost(maxInputTokens, maxOutputTokens, generationRates)
    maximumCost(maxInputTokens, maxOutputTokens, criticRates)
  } catch {
    throw new ProviderConfigurationError(ENV.maxInputTokens)
  }

  return Object.freeze({
    provider,
    generationModel,
    criticModel,
    pricingVersion: table.version,
    generationRates,
    criticRates,
    effort,
    sessionMaxUsdMicros,
    maxInputTokens,
    maxOutputTokens,
  })
}

/** The budget the bootstrap hands A-07, from the same validated configuration. */
export function budgetFromConfig(config: ProviderConfig): BudgetConfig {
  return Object.freeze({
    maxUsdMicros: config.sessionMaxUsdMicros,
    callLimits: Object.freeze({ maxInputTokens: config.maxInputTokens, maxOutputTokens: config.maxOutputTokens }),
  })
}

/** The API key, read only by the production transport. Never logged, never part of ProviderConfig. */
export function loadApiKey(env: Env, provider: ProviderName = 'anthropic'): string {
  refuseBrowserSecrets(env)
  return required(env, provider === 'openrouter' ? ENV.openRouterKey : ENV.apiKey)
}
