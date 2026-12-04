/**
 * A-06's ProviderFactory: sessions, budgets, generation and the C-03 critic.
 *
 * Every paid call goes through `paidCall`, which:
 *   1. bounds the request's input tokens from its serialized size (a token is
 *      at least one UTF-8 byte; a fixed allowance covers the API's own
 *      framing) and refuses one over the session's per-call input limit;
 *   2. reserves the most the call can cost, atomically, or refuses;
 *   3. sends exactly one request, aborted by the caller's signal or by the
 *      shorter of the caller's allowance and 20 seconds;
 *   4. settles: actual usage when the API reported it, otherwise the whole
 *      reservation, marked incomplete.
 * Nothing is retried, and no other model is tried.
 *
 * The factory keeps one account per session id for the life of the process.
 * Reopening a session returns the same account: spend is never reset and the
 * authorization never grows. Accounts are accounting only: A-07 owns sessions.
 */
import { CONTRACT_VERSION, InvestigationId, SessionId, utf8ByteLength } from '../../shared/contracts'
import {
  RUNTIME_DEFAULTS,
  type CallControl,
  type InvestigationProvider,
  type ModelOutcome,
  type ModelRequest,
  type ProviderCallLimits,
  type ProviderFactory,
  type SessionBudgetAuthorization,
  type SessionProvider,
} from '../agent/interfaces'
import { PROVIDER_INSTRUCTIONS, renderRequest, type CriticProvider, type CriticRequest } from '../verification/semantic'
import { SessionAccount } from './accounting'
import { criticVersionTag, ProviderConfigurationError, type ProviderConfig } from './config'
import { normalizeDecision, readCriticAnswer } from './normalize'
import { maximumCost, readUsage, type ModelRates } from './pricing'
import { checkCriticRequests } from './privacy'
import { buildGeneration, Transcript } from './prompt'
import { CRITIC_OUTPUT_SCHEMA, GENERATION_TOOLS } from './schemas'
import { isTransportTimeout, type MessageParams, type MessagesTransport } from './transport'

/** Tokens allowed for what the API adds around a request (tool-use and thinking framing). */
export const INPUT_FRAMING_TOKENS = 4096

export type FailureCode = Extract<ModelOutcome, { kind: 'failure' }>['code']

/** A sanitized provider failure. Carries a code only: no provider text, prompt or cause. */
export class ProviderFailure extends Error {
  readonly code: FailureCode
  constructor(code: FailureCode) {
    super(`provider call failed: ${code}`)
    this.name = 'ProviderFailure'
    this.code = code
  }
}

const failure = (code: FailureCode): ModelOutcome => Object.freeze({ kind: 'failure', code })

export interface ProviderFactoryOptions {
  /** Trusted application task, never homeowner text. Included before input reservation. */
  generationInstructions?: string
  config: ProviderConfig
  transport: MessagesTransport
}

interface InvestigationMemory {
  readonly transcript: Transcript
  /** Parcels a generation call proved synthetic; the critic may review only these. */
  readonly syntheticParcels: Set<string>
}

interface SessionState {
  readonly account: SessionAccount
  limits: ProviderCallLimits
  readonly investigations: Map<string, InvestigationMemory>
}

const isLimit = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= max

/** The call's own deadline: the caller's allowance, never more than 20 seconds. */
function deadline(control: CallControl): number | null {
  const t = control?.timeoutMs
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0) return null
  return Math.min(t, RUNTIME_DEFAULTS.providerTimeoutMs)
}

export function createProviderFactory(options: ProviderFactoryOptions): ProviderFactory {
  const { config, transport } = options
  const sessions = new Map<string, SessionState>()

  async function paidCall(
    state: SessionState,
    params: MessageParams,
    rates: ModelRates,
    signals: readonly AbortSignal[],
    timeoutMs: number,
  ): Promise<{ ok: true; message: unknown } | { ok: false; code: FailureCode }> {
    if (signals.some((s) => s.aborted)) return { ok: false, code: 'aborted' }
    const inputBound = utf8ByteLength(JSON.stringify(params)) + INPUT_FRAMING_TOKENS
    if (inputBound > state.limits.maxInputTokens) return { ok: false, code: 'budget-exceeded' }
    let amount: number
    try {
      amount = maximumCost(inputBound, params.max_tokens, rates)
    } catch {
      return { ok: false, code: 'budget-exceeded' }
    }
    // Synchronous with the check above: no other call can reserve in between.
    const reservation = state.account.reserve(amount, rates)
    if (!reservation) return { ok: false, code: 'budget-exceeded' }

    const controller = new AbortController()
    let reason: 'aborted' | 'timeout' | null = null
    let wake: () => void = () => {}
    const stopped = new Promise<void>((resolve) => (wake = resolve))
    const stop = (why: 'aborted' | 'timeout') => {
      if (reason) return
      reason = why
      controller.abort()
      wake()
    }
    const onAbort = () => stop('aborted')
    for (const s of signals) s.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => stop('timeout'), timeoutMs)
    const started = performance.now()

    try {
      let pending: Promise<unknown>
      try {
        pending = transport.create(params, { signal: controller.signal, timeoutMs })
      } catch (error) {
        pending = Promise.reject(error)
      }
      // A late answer or error after a stop is ignored, never unhandled.
      pending.catch(() => {})
      const settled = await Promise.race([
        pending.then((message) => ({ ok: true as const, message }), (error: unknown) => ({ ok: false as const, error })),
        stopped.then(() => null),
      ])
      if (settled === null || reason !== null) {
        reservation.settle(null)
        return { ok: false, code: reason ?? 'aborted' }
      }
      if (!settled.ok) {
        reservation.settle(null)
        return { ok: false, code: isTransportTimeout(settled.error) ? 'timeout' : 'unavailable' }
      }
      const message = settled.message
      reservation.settle(message && typeof message === 'object' ? readUsage((message as { usage?: unknown }).usage) : null)
      // The timer cannot fire while the thread is blocked; measure too. A late answer is no answer.
      if (performance.now() - started > timeoutMs) return { ok: false, code: 'timeout' }
      return { ok: true, message }
    } finally {
      clearTimeout(timer)
      for (const s of signals) s.removeEventListener('abort', onAbort)
    }
  }

  function investigationProvider(state: SessionState, sessionId: string, investigationId: string): InvestigationProvider {
    let memory = state.investigations.get(investigationId)
    if (!memory) {
      memory = { transcript: new Transcript(), syntheticParcels: new Set() }
      state.investigations.set(investigationId, memory)
    }
    const mem = memory

    async function generate(request: ModelRequest, control: CallControl): Promise<ModelOutcome> {
      const signal = control?.signal
      if (!(signal instanceof AbortSignal)) return failure('unavailable')
      if (signal.aborted) return failure('aborted')
      const timeoutMs = deadline(control)
      if (timeoutMs === null) return failure('timeout')

      let built: ReturnType<typeof buildGeneration>
      try {
        built = buildGeneration(options.generationInstructions ? { ...request, instructions: `${request.instructions}\n${options.generationInstructions}` } : request, mem.transcript)
      } catch {
        return failure('unavailable')
      }
      if (!built.ok) return failure('unavailable')
      const { caseState } = built
      if (caseState.sessionId !== sessionId || caseState.investigationId !== investigationId || caseState.contractVersion !== CONTRACT_VERSION) {
        return failure('unavailable')
      }
      if (caseState.parcel.status !== 'none') mem.syntheticParcels.add(caseState.parcel.parcelId)

      const params: MessageParams = {
        model: config.generationModel,
        max_tokens: state.limits.maxOutputTokens,
        system: built.built.system,
        messages: built.built.messages,
        tools: [...GENERATION_TOOLS],
        tool_choice: { type: 'auto' },
        thinking: { type: 'adaptive' },
        output_config: { effort: config.effort },
      }
      const sent = await paidCall(state, params, config.generationRates, [signal], timeoutMs)
      if (!sent.ok) return failure(sent.code)
      const normalized = normalizeDecision(sent.message)
      if (!normalized.ok) return failure(normalized.code)
      mem.transcript.remember(normalized.decision, normalized.content)
      return Object.freeze({ kind: 'decision', decision: normalized.decision })
    }

    function critic(control: CallControl): CriticProvider {
      const runSignal = control?.signal
      const timeoutMs = deadline(control)
      const provider: CriticProvider = {
        version: criticVersionTag(config.criticModel),
        // An async function: always a same-realm native Promise, as C-03 requires.
        review: async (requests: readonly CriticRequest[], options: { signal: AbortSignal }): Promise<unknown> => {
          if (!(runSignal instanceof AbortSignal) || !(options?.signal instanceof AbortSignal)) throw new ProviderFailure('unavailable')
          if (timeoutMs === null) throw new ProviderFailure('timeout')
          if (!Array.isArray(requests) || requests.length === 0) throw new ProviderFailure('unavailable')
          if (checkCriticRequests(requests, mem.syntheticParcels)) throw new ProviderFailure('unavailable')
          const params: MessageParams = {
            model: config.criticModel,
            max_tokens: state.limits.maxOutputTokens,
            system: PROVIDER_INSTRUCTIONS,
            messages: [{ role: 'user', content: requests.map(renderRequest).join('\n\n') }],
            thinking: { type: 'adaptive' },
            output_config: { effort: config.effort, format: { type: 'json_schema', schema: { ...CRITIC_OUTPUT_SCHEMA } } },
          }
          const sent = await paidCall(state, params, config.criticRates, [runSignal, options.signal], timeoutMs)
          if (!sent.ok) throw new ProviderFailure(sent.code)
          const answer = readCriticAnswer(sent.message)
          if (!answer.ok) throw new ProviderFailure(answer.code)
          return answer.value
        },
      }
      return Object.freeze(provider)
    }

    return Object.freeze({ generate, critic })
  }

  function openSession(input: {
    authorization: SessionBudgetAuthorization
    callLimits: ProviderCallLimits
    mode: 'synthetic-demo'
  }): SessionProvider {
    if (input?.mode !== 'synthetic-demo') throw new ProviderConfigurationError('mode')
    const auth = input.authorization
    const sessionId = SessionId.safeParse(auth?.sessionId)
    if (!sessionId.success) throw new ProviderConfigurationError('authorization.sessionId')
    if (typeof auth.maxUsdMicros !== 'number' || !Number.isSafeInteger(auth.maxUsdMicros) || auth.maxUsdMicros < 0 || auth.maxUsdMicros > config.sessionMaxUsdMicros) {
      throw new ProviderConfigurationError('authorization.maxUsdMicros')
    }
    const limits = input.callLimits
    if (!isLimit(limits?.maxInputTokens, config.maxInputTokens)) throw new ProviderConfigurationError('callLimits.maxInputTokens')
    if (!isLimit(limits?.maxOutputTokens, config.maxOutputTokens)) throw new ProviderConfigurationError('callLimits.maxOutputTokens')

    const id = sessionId.data as string
    let state = sessions.get(id)
    if (!state) {
      state = {
        account: new SessionAccount(auth.maxUsdMicros, config.pricingVersion),
        limits: Object.freeze({ maxInputTokens: limits.maxInputTokens, maxOutputTokens: limits.maxOutputTokens }),
        investigations: new Map(),
      }
      sessions.set(id, state)
    } else {
      // Reopening keeps the account and its authorization; limits may only tighten.
      state.limits = Object.freeze({
        maxInputTokens: Math.min(state.limits.maxInputTokens, limits.maxInputTokens),
        maxOutputTokens: Math.min(state.limits.maxOutputTokens, limits.maxOutputTokens),
      })
    }
    const s = state
    return Object.freeze({
      forInvestigation(investigationId: InvestigationId): InvestigationProvider {
        const parsed = InvestigationId.safeParse(investigationId)
        if (!parsed.success) throw new ProviderConfigurationError('investigationId')
        return investigationProvider(s, id, parsed.data)
      },
      usage: () => s.account.snapshot(),
    })
  }

  return Object.freeze({ openSession })
}
