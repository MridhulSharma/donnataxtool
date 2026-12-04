/** Test helper only. Not an external provider, pricing policy or production account. */
import type { CriticRequest } from '../verification/semantic'
import type { CallControl, ModelRequest, ModelOutcome, ProviderFactory, UsageSnapshot } from '../agent/interfaces'

export type ScriptStep = (request: ModelRequest, control?: CallControl) => ModelOutcome | Promise<ModelOutcome>
export interface ScriptOptions {
  steps: readonly ScriptStep[]
  /** Fake microdollars per call, for orchestration budget regressions only. */
  charge?: number
  review?: (requests: readonly CriticRequest[], signal: AbortSignal) => Promise<unknown>
}
/** Each session has one fake account shared by generation and semantic review. */
export function scriptedProvider(options: ScriptOptions): ProviderFactory & { calls: ModelRequest[]; reviews: number } {
  if (process.env.NODE_ENV !== 'test') throw new Error('Scripted provider is for unit tests only')
  let index = 0
  const accounts = new Map<string, { limit: number; spent: number }>()
  const factory = {
    calls: [] as ModelRequest[], reviews: 0,
    openSession(input: Parameters<ProviderFactory['openSession']>[0]) {
      const id = input.authorization.sessionId
      let account = accounts.get(id)
      if (!account) {
        account = { limit: input.authorization.maxUsdMicros, spent: 0 }; accounts.set(id, account)
      } else if (account.limit !== input.authorization.maxUsdMicros) throw new Error('Cannot change mock authorization')
      const current = account
      const charge = () => {
        const amount = options.charge ?? 1
        if (current.spent + amount > current.limit) return false
        current.spent += amount; return true
      }
      return {
        usage(): UsageSnapshot { return Object.freeze({ inputTokens: 0, outputTokens: 0, chargedUsdMicros: current.spent, reservedUsdMicros: 0, usageIncomplete: false, pricingVersion: 'mock-1' }) },
        forInvestigation() { return {
          async generate(request: ModelRequest, control: CallControl): Promise<ModelOutcome> {
            if (!charge()) return { kind: 'failure', code: 'budget-exceeded' }
            factory.calls.push(structuredClone(request))
            const step = options.steps[index++]
            return step ? step(request, control) : { kind: 'decision', decision: { kind: 'stop' } }
          },
          critic(control: { signal: AbortSignal }) { return {
            version: 'mock-1',
            async review(requests: readonly CriticRequest[], reviewControl: { signal: AbortSignal }): Promise<unknown> {
              if (!charge()) throw new Error('Mock budget exceeded')
              factory.reviews++
              const signal = AbortSignal.any([control.signal, reviewControl.signal])
              if (signal.aborted) throw new Error('Mock cancelled')
              return options.review ? options.review(requests, signal) : { verdicts: requests.map(r => ({ claimId: r.claimId, verdict: 'pass', reasons: [] })) }
            },
          } },
        } },
      }
    },
  }
  return factory
}
