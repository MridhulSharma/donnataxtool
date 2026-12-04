/**
 * Versioned, server-side model pricing, in integer USD microdollars.
 *
 * Rates are microdollars per million tokens, so every rate is an integer
 * (Claude Opus 5.5 cache reads are $0.20 per million: 200_000). A request's
 * cost is rounded UP to the next microdollar, never down.
 *
 * A table is never edited in place: a price change is a new version, so a
 * usage snapshot's `pricingVersion` always names the rates it was charged at.
 * A model that is not in the selected table cannot be used.
 */

export interface ModelRates {
  /** Uncached input tokens. */
  readonly inputPerMTok: number
  /** Tokens written to the prompt cache. Priced at the 1-hour write rate (2x input), the higher of the two. */
  readonly cacheWritePerMTok: number
  /** Tokens read from the prompt cache. */
  readonly cacheReadPerMTok: number
  /** Output tokens, thinking included. */
  readonly outputPerMTok: number
}

export interface PricingTable {
  readonly version: string
  readonly models: Readonly<Record<string, ModelRates>>
}

const rates = (inputUsd: number, outputUsd: number, cacheReadUsd: number): ModelRates =>
  Object.freeze({
    inputPerMTok: inputUsd * 1_000_000,
    cacheWritePerMTok: inputUsd * 2 * 1_000_000,
    cacheReadPerMTok: Math.round(cacheReadUsd * 1_000_000),
    outputPerMTok: outputUsd * 1_000_000,
  })

/** Anthropic first-party API list prices as published on 2026-11-03. */
const ANTHROPIC_2026_11_03: PricingTable = Object.freeze({
  version: 'anthropic-2026-11-03',
  models: Object.freeze({
    'claude-opus-5-5': rates(4, 20, 0.2),
    'claude-sonnet-5-5': rates(2, 10, 0.1),
  }),
})

export const PRICING_TABLES: Readonly<Record<string, PricingTable>> = Object.freeze({
  [ANTHROPIC_2026_11_03.version]: ANTHROPIC_2026_11_03,
  'openrouter-2026-12-04': Object.freeze({ version: 'openrouter-2026-12-04', models: Object.freeze({
    'anthropic/claude-sonnet-5.5': rates(2, 10, 0.1),
    'anthropic/claude-opus-5.5': rates(4, 20, 0.2),
  }) }),
})

/** Token usage as reported for one request. All counts are nonnegative safe integers. */
export interface TokenUsage {
  readonly inputTokens: number
  readonly cacheWriteTokens: number
  readonly cacheReadTokens: number
  readonly outputTokens: number
  /** OpenRouter's billed amount, rounded up to integer microdollars. */
  readonly reportedCostUsdMicros?: number
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

/** Rounded-up microdollars for `tokens` at `perMTok`. Exact: integer arithmetic in BigInt. */
function micros(tokens: number, perMTok: number): number {
  const product = BigInt(tokens) * BigInt(perMTok)
  const whole = (product + 999_999n) / 1_000_000n
  if (whole > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('cost exceeds safe integer range')
  return Number(whole)
}

function sum(parts: readonly number[]): number {
  const total = parts.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(total)) throw new RangeError('cost exceeds safe integer range')
  return total
}

/** The charge for reported usage. Each token is charged once, in its own category. */
export function costOf(usage: TokenUsage, r: ModelRates): number {
  if (usage.reportedCostUsdMicros !== undefined) {
    if (!isCount(usage.reportedCostUsdMicros)) throw new RangeError('invalid reported cost')
    return usage.reportedCostUsdMicros
  }
  return sum([
    micros(usage.inputTokens, r.inputPerMTok),
    micros(usage.cacheWriteTokens, r.cacheWritePerMTok),
    micros(usage.cacheReadTokens, r.cacheReadPerMTok),
    micros(usage.outputTokens, r.outputPerMTok),
  ])
}

/**
 * The most a request can cost: every input token at the dearest input rate, and
 * every permitted output token.
 */
export function maximumCost(maxInputTokens: number, maxOutputTokens: number, r: ModelRates): number {
  const dearestInput = Math.max(r.inputPerMTok, r.cacheWritePerMTok, r.cacheReadPerMTok)
  return sum([micros(maxInputTokens, dearestInput), micros(maxOutputTokens, r.outputPerMTok)])
}

/** Is this a usable rates record? */
export function validRates(r: unknown): r is ModelRates {
  if (!r || typeof r !== 'object') return false
  const x = r as Record<string, unknown>
  return isCount(x.inputPerMTok) && isCount(x.cacheWritePerMTok) && isCount(x.cacheReadPerMTok) && isCount(x.outputPerMTok) && (x.inputPerMTok as number) > 0 && (x.outputPerMTok as number) > 0
}

/** Read a provider's raw usage object. Null when any count is missing or not a nonnegative safe integer. */
export function readUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== 'object') return null
  const u = raw as Record<string, unknown>
  const optional = (v: unknown): number | null => (v === null || v === undefined ? 0 : isCount(v) ? v : null)
  const cacheWriteTokens = optional(u.cache_creation_input_tokens)
  const cacheReadTokens = optional(u.cache_read_input_tokens)
  if (!isCount(u.input_tokens) || !isCount(u.output_tokens) || cacheWriteTokens === null || cacheReadTokens === null) return null
  if (Object.hasOwn(u, 'cost')) {
    if (typeof u.cost !== 'number' || !Number.isFinite(u.cost) || u.cost < 0 || !Number.isSafeInteger(Math.ceil(u.cost * 1_000_000))) return null
    return Object.freeze({ inputTokens: u.input_tokens, cacheWriteTokens, cacheReadTokens, outputTokens: u.output_tokens, reportedCostUsdMicros: Math.ceil(u.cost * 1_000_000) })
  }
  return Object.freeze({ inputTokens: u.input_tokens, cacheWriteTokens, cacheReadTokens, outputTokens: u.output_tokens })
}
