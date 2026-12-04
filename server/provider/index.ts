/**
 * A-06 provider: the Anthropic-backed ProviderFactory for server/agent/interfaces.ts.
 * See docs/AGENT_PROVIDER.md.
 */
export { SessionAccount, type Reservation } from './accounting'
export {
  budgetFromConfig,
  criticVersionTag,
  ENV,
  loadApiKey,
  loadProviderConfig,
  ProviderConfigurationError,
  type BudgetConfig,
  type Effort,
  type ProviderConfig,
  type ProviderName,
} from './config'
export { createProviderFactory, INPUT_FRAMING_TOKENS, ProviderFailure, type FailureCode, type ProviderFactoryOptions } from './factory'
export { normalizeDecision, readCriticAnswer } from './normalize'
export { costOf, maximumCost, PRICING_TABLES, readUsage, type ModelRates, type PricingTable, type TokenUsage } from './pricing'
export { GENERATION_TOOLS, CONTROL, CRITIC_OUTPUT_SCHEMA } from './schemas'
export { anthropicTransport, type AnthropicTransportOptions, type MessageParams, type MessagesTransport } from './transport'

export { openRouterTransport, verifyOpenRouterCatalogue, type ProviderObservation, type OpenRouterTransportOptions } from './openrouter'
