/**
 * One session's spending account, shared by generation and semantic review in
 * every investigation and resume of that session.
 *
 * Reservation is synchronous: checking the ceiling and recording the hold
 * happen in one turn of the event loop, so concurrent callers cannot both pass
 * a check that only one of them fits. Outstanding holds count against the
 * ceiling until settled.
 *
 * Settlement replaces a hold with a charge:
 *   - known usage: the computed cost (even if it exceeds the hold);
 *   - unknown usage (aborted, timed out, failed, unreadable): the whole hold,
 *     and the account is marked `usageIncomplete`.
 * Cancellation is not a refund.
 */
import type { UsageSnapshot } from '../agent/interfaces'
import { costOf, type ModelRates, type TokenUsage } from './pricing'

export interface Reservation {
  readonly amount: number
  /** Settle once. Later calls are ignored. */
  settle(usage: TokenUsage | null): void
}

export class SessionAccount {
  readonly #maxUsdMicros: number
  readonly #pricingVersion: string
  #charged = 0
  #reserved = 0
  #inputTokens = 0
  #outputTokens = 0
  #incomplete = false

  constructor(maxUsdMicros: number, pricingVersion: string) {
    this.#maxUsdMicros = maxUsdMicros
    this.#pricingVersion = pricingVersion
    Object.freeze(this)
  }

  get maxUsdMicros(): number {
    return this.#maxUsdMicros
  }

  /** Hold `amount` against the ceiling, or null if it does not fit. */
  reserve(amount: number, rates: ModelRates): Reservation | null {
    if (!Number.isSafeInteger(amount) || amount <= 0) return null
    const committed = this.#charged + this.#reserved
    if (!Number.isSafeInteger(committed + amount) || committed + amount > this.#maxUsdMicros) return null
    this.#reserved += amount
    let open = true
    return Object.freeze({
      amount,
      settle: (usage: TokenUsage | null) => {
        if (!open) return
        open = false
        this.#reserved -= amount
        let charge = amount
        if (usage) {
          try {
            charge = costOf(usage, rates)
            this.#inputTokens = saturating(this.#inputTokens + usage.inputTokens + usage.cacheWriteTokens + usage.cacheReadTokens)
            this.#outputTokens = saturating(this.#outputTokens + usage.outputTokens)
          } catch {
            charge = amount
            this.#incomplete = true
          }
        } else {
          this.#incomplete = true
        }
        this.#charged = saturating(this.#charged + charge)
      },
    })
  }

  snapshot(): Readonly<UsageSnapshot> {
    return Object.freeze({
      inputTokens: this.#inputTokens,
      outputTokens: this.#outputTokens,
      chargedUsdMicros: this.#charged,
      reservedUsdMicros: this.#reserved,
      usageIncomplete: this.#incomplete,
      pricingVersion: this.#pricingVersion,
    })
  }
}
Object.freeze(SessionAccount.prototype)

/** Counters never leave the safe-integer range; a saturated charge still blocks every later call. */
const saturating = (n: number) => (Number.isSafeInteger(n) ? n : Number.MAX_SAFE_INTEGER)
