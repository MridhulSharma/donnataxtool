/** A-07: application-owned intake, lifecycle and evidence investigation. */
import { randomBytes } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import * as z from 'zod'
import {
  CONTRACT_VERSION, LIMITS, contentDigest, isAllowedTransition, safeParseContract, utf8ByteLength,
  type AgentEvent, type CaseState, type Claim, type ClientRequest, type ErrorCode,
  type Evidence, type HomeownerStatement, type QuestionKind, type VerificationResult,
} from '../../shared/contracts'
import { nextFilingDeadline, todayInBoston, toISO } from '../../src/lib/deadline'
import { RUNTIME_DEFAULTS, type EventSink, type InvestigationDependencies,
  type InvestigationHandler, type InvestigationProvider, type InvestigationResponse,
  type ModelDecision, type ModelMessage, type SessionProvider, type StreamCompletion,
} from '../agent/interfaces'
import type { RegistryOutcome } from '../registry'
import type { PublicationCoordinator } from '../publication'
import { types } from 'node:util'

// Leave five seconds for final event delivery before the frontend's 30s idle cutoff.
const PROGRESS_IDLE_MS = 25_000

type IdKind = 'ses' | 'inv' | 'evt' | 'qst' | 'call' | 'clm' | 'stm'
export interface InvestigationOptions {
  /** Trusted test/application injection, never client fields. */
  now?: () => Date
  monotonicNow?: () => number
  newId?: (kind: IdKind) => string
  sessionTtlMs?: number
  maxSessions?: number
  maxInvestigationsPerSession?: number
}
type Candidates = Extract<AgentEvent, { type: 'clarification-required' }>['candidates']
type EventPayload<T = AgentEvent> = T extends AgentEvent
  ? Omit<T, 'contractVersion' | 'eventId' | 'sessionId' | 'investigationId' | 'sequence' | 'emittedAt'> : never
interface Session {
  id: CaseState['sessionId']; expires: number; provider: SessionProvider
  investigations: Map<string, Investigation>
}
interface Investigation {
  state: CaseState; session: Session; provider: InvestigationProvider
  query: Extract<ClientRequest, { type: 'start-investigation' }>['parcelQuery']
  feedback?: { correction: number; findings: VerificationResult['findings'] }
  messages: ModelMessage[]; sequence: number; lastEmitted: number
  tools: number; turns: number; corrections: number; activeMs: number
  busy: boolean; terminal: boolean; cancelled: 'homeowner-request' | 'session-expired' | null
  controller?: AbortController; pending?: { kind: QuestionKind; candidates: Candidates }
  publication?: PublicationCoordinator
}
class Stop extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode) { super(code); this.code = code }
}
const Decision = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('tools'), calls: z.array(z.strictObject({
    callRef: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), tool: z.string().max(40), args: z.unknown(),
  })).min(1).max(RUNTIME_DEFAULTS.toolAttempts) }),
  z.strictObject({ kind: z.literal('claims'), claims: z.array(z.unknown()).min(1).max(LIMITS.claimsPerMessage) }),
  z.strictObject({ kind: z.literal('clarification'), question: z.enum([
    'choose-parcel', 'confirm-parcel', 'confirm-fiscal-year', 'provide-filing-date',
    'provide-written-denial-date', 'provide-bill-due-date', 'confirm-owner-occupancy',
  ]) }),
  z.strictObject({ kind: z.literal('stop') }),
])
const clone = <T>(value: T): T => structuredClone(value)
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

function frozenPlain(input: unknown, depth = 0): boolean {
  if (input === null || typeof input !== 'object') return input === null || ['string', 'number', 'boolean'].includes(typeof input)
  if (depth > 32 || types.isProxy(input) || !Object.isFrozen(input)) return false
  const proto = Object.getPrototypeOf(input)
  if (proto !== Object.prototype && proto !== null && proto !== Array.prototype) return false
  return Reflect.ownKeys(input).every(key => {
    if (Array.isArray(input) && key === 'length') return true
    if (typeof key !== 'string') return false
    const d = Object.getOwnPropertyDescriptor(input, key)!
    return 'value' in d && d.enumerable && frozenPlain(d.value, depth + 1)
  })
}

/** No provider/network implementation; all external behavior is injected. */
export function createInvestigationHandler(
  dependencies: InvestigationDependencies, options: InvestigationOptions = {},
): InvestigationHandler {
  const deps = { ...dependencies, budget: clone(dependencies.budget) }
  if (deps.mode !== 'synthetic-demo') throw new Error('Only synthetic-demo mode is supported')
  if (deps.publication !== undefined && typeof deps.publication !== 'function') throw new Error('Invalid publication factory')
  const now = options.now ?? (() => new Date())
  const mono = options.monotonicNow ?? (() => performance.now())
  const ttl = options.sessionTtlMs ?? 30 * 60_000
  const maxSessions = options.maxSessions ?? 1000
  const maxInvestigations = options.maxInvestigationsPerSession ?? 20
  for (const limit of [ttl, maxSessions, maxInvestigations, deps.budget.maxUsdMicros, deps.budget.callLimits.maxInputTokens, deps.budget.callLimits.maxOutputTokens]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid runtime configuration')
  }
  const sessions = new Map<string, Session>()
  const identities = new Set<string>()
  const mint = (kind: IdKind): string => {
    const id = (options.newId ?? ((prefix) => `${prefix}_${randomBytes(16).toString('hex')}`))(kind)
    if (identities.has(id)) throw new Stop('internal-error')
    identities.add(id)
    return id
  }
  const stamp = () => now().getTime()
  const error = (code: ErrorCode, investigationId: CaseState['investigationId'] | null = null): InvestigationResponse => ({
    kind: 'error', error: { contractVersion: CONTRACT_VERSION, type: 'error', investigationId, error: { code, retryable: false } },
  })
  function update(inv: Investigation, patch: Partial<CaseState>) {
    if (patch.status && patch.status !== inv.state.status && !isAllowedTransition(inv.state.status, patch.status)) throw new Stop('internal-error')
    const result = safeParseContract('CaseState', { ...inv.state, ...patch })
    if (!result.ok) throw new Stop('invalid-schema')
    inv.state = freeze(result.value)
  }
  function expire() {
    for (const session of sessions.values()) if (stamp() >= session.expires) {
      for (const inv of session.investigations.values()) if (!inv.terminal) {
        inv.cancelled = 'session-expired'
        inv.controller?.abort()
        if (!inv.busy) { update(inv, { status: 'cancelled' }); inv.terminal = true }
      }
      sessions.delete(session.id)
    }
  }
  function validAnswer(inv: Investigation, request: Extract<ClientRequest, { type: 'answer-clarification' }>): boolean {
    const question = inv.state.unresolvedQuestions[0], answer = request.answer
    if (!question || request.questionId !== question.questionId || !inv.pending) return false
    if (answer.kind === 'decline') return true
    switch (question.kind) {
      case 'choose-parcel': return answer.kind === 'parcel-choice' && inv.pending.candidates.some(c => c.parcelId === answer.parcelId)
      case 'confirm-parcel': return answer.kind === 'confirmation'
      case 'confirm-fiscal-year': return answer.kind === 'confirmation' || (answer.kind === 'fiscal-year' && answer.fiscalYear === inv.state.requestedFiscalYear)
      case 'confirm-owner-occupancy': return answer.kind === 'owner-occupancy'
      default: return answer.kind === 'date' && answer.date <= inv.state.asOf &&
        (question.kind !== 'provide-written-denial-date' || inv.state.homeownerStatements.some(s => s.topic === 'filed-on' && s.value.date <= answer.date))
    }
  }

  return async (input, context) => {
    let inv: Investigation | undefined
    try {
      const incoming = safeParseContract('ClientRequest', input)
      if (!incoming.ok) return error(incoming.code)
      const request = incoming.value
      expire()
      if (context.signal.aborted) return error('timeout')
      if (request.type === 'start-investigation') {
        const day = todayInBoston(now()), next = nextFilingDeadline(day)
        if (request.requestedFiscalYear > next.fiscalYear) return error('invalid-fiscal-year')
        let session = request.sessionId === null ? undefined : sessions.get(request.sessionId)
        if (request.sessionId !== null && !session) return error('invalid-schema')
        if (!session) {
          if (sessions.size >= maxSessions) return error('rate-limited')
          const id = mint('ses') as CaseState['sessionId']
          // Validate minted identifiers before making any provider account.
          const state = safeParseContract('CaseState', {
            contractVersion: CONTRACT_VERSION, sessionId: id, investigationId: mint('inv'),
            requestedFiscalYear: request.requestedFiscalYear, fiscalYearConfirmed: false,
            parcel: { status: 'none' }, analysisMode: request.requestedFiscalYear < next.fiscalYear ? 'historical' : 'current-year',
            asOf: toISO(day), dataset: null, homeownerStatements: [], unresolvedQuestions: [], status: 'collecting',
          })
          if (!state.ok) return error('internal-error')
          const provider = deps.providers.openSession({ authorization: { sessionId: id, maxUsdMicros: deps.budget.maxUsdMicros }, callLimits: clone(deps.budget.callLimits), mode: deps.mode })
          session = { id, provider, expires: stamp() + ttl, investigations: new Map() }
          sessions.set(id, session)
          inv = makeInvestigation(state.value, session, request)
        } else {
          if (session.investigations.size >= maxInvestigations) return error('rate-limited')
          const state = safeParseContract('CaseState', {
            contractVersion: CONTRACT_VERSION, sessionId: session.id, investigationId: mint('inv'),
            requestedFiscalYear: request.requestedFiscalYear, fiscalYearConfirmed: false,
            parcel: { status: 'none' }, analysisMode: request.requestedFiscalYear < next.fiscalYear ? 'historical' : 'current-year',
            asOf: toISO(day), dataset: null, homeownerStatements: [], unresolvedQuestions: [], status: 'collecting',
          })
          if (!state.ok) return error('internal-error')
          inv = makeInvestigation(state.value, session, request)
        }
      } else {
        const session = sessions.get(request.sessionId)
        inv = session?.investigations.get(request.investigationId)
        if (!inv || inv.session !== session) return error('invalid-schema')
        if (request.type === 'cancel-investigation') {
          // Deliberately outside busy serialization, including an unstarted stream.
          if (!inv.terminal) {
            inv.cancelled = 'homeowner-request'; inv.controller?.abort()
            if (!inv.busy) { update(inv, { status: 'cancelled' }); inv.terminal = true }
          }
          return { kind: 'cancel-ack' }
        }
        if (inv.terminal || inv.busy || !validAnswer(inv, request)) return error('invalid-schema', inv.state.investigationId)
        // Preserve the original dated evidence context; start again after a Boston day change.
        if (toISO(todayInBoston(now())) !== inv.state.asOf) return error('invalid-date', inv.state.investigationId)
      }
      if (!inv || inv.busy) return error('internal-error')
      inv.busy = true
      const current = inv
      let used = false, abandoned = false
      const abandon = () => {
        if (used) return
        abandoned = true; current.busy = false; current.terminal = true
        update(current, { status: 'cancelled' })
      }
      context.signal.addEventListener('abort', abandon, { once: true })
      if (context.signal.aborted) abandon()
      return { kind: 'stream', run: async sink => {
        if (used) throw new Error('Investigation streams are single-use')
        used = true
        context.signal.removeEventListener('abort', abandon)
        if (abandoned) return { kind: 'disconnected' }
        return run(current, request, context.signal, sink)
      } }
    } catch { return error('internal-error', inv?.state.investigationId ?? null) }
  }

  function makeInvestigation(state: CaseState, session: Session, request: Extract<ClientRequest, { type: 'start-investigation' }>): Investigation {
    const inv: Investigation = {
      state: freeze(state), session, provider: session.provider.forInvestigation(state.investigationId),
      query: request.parcelQuery, messages: [],
      sequence: 0, lastEmitted: 0, tools: 0, turns: 0, corrections: 0, activeMs: 0,
      busy: false, terminal: false, cancelled: null,
      publication: deps.publication?.({ investigationId: state.investigationId, store: deps.registry.store(state.investigationId) }),
    }
    session.investigations.set(state.investigationId, inv)
    return inv
  }

  async function run(inv: Investigation, request: ClientRequest, disconnected: AbortSignal, sink: EventSink): Promise<StreamCompletion> {
    const start = mono(), controller = new AbortController()
    inv.controller = controller
    const signal = AbortSignal.any([controller.signal, disconnected])
    let timedOut = false, sinkFailed = false
    let progressAt = mono()
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    const idleRemaining = () => PROGRESS_IDLE_MS - (mono() - progressAt)
    const resetProgressTimer = () => {
      progressAt = mono(); clearTimeout(idleTimer)
      idleTimer = setTimeout(() => { timedOut = true; controller.abort() }, PROGRESS_IDLE_MS)
    }
    resetProgressTimer()
    const remaining = () => RUNTIME_DEFAULTS.activeProcessingMs - inv.activeMs - (mono() - start)
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, Math.max(1, Math.min(remaining(), inv.session.expires - stamp())))
    function guard() {
      if (stamp() >= inv.session.expires) inv.cancelled = 'session-expired'
      if (inv.cancelled || signal.aborted || remaining() <= 0 || idleRemaining() <= 0) throw new Stop('timeout')
    }
    async function wait<T>(operation: () => Promise<T>): Promise<T> {
      guard()
      let rejectAbort!: () => void
      const abort = new Promise<never>((_, reject) => { rejectAbort = () => reject(new Stop('timeout')); signal.addEventListener('abort', rejectAbort, { once: true }) })
      try { const result = await Promise.race([Promise.resolve().then(() => { guard(); return operation() }), abort]); guard(); return result }
      finally { signal.removeEventListener('abort', rejectAbort) }
    }
    function prepare(payload: EventPayload, notBefore = 0): AgentEvent {
      if (inv.terminal) throw new Stop('internal-error')
      const time = Math.max(stamp(), inv.lastEmitted, notBefore)
      const event = safeParseContract('AgentEvent', { ...payload, contractVersion: CONTRACT_VERSION,
        sessionId: inv.state.sessionId, investigationId: inv.state.investigationId,
        eventId: mint('evt'), sequence: inv.sequence, emittedAt: new Date(time).toISOString(),
      })
      if (!event.ok || utf8ByteLength(JSON.stringify(event.value)) > LIMITS.messageBytes) throw new Stop('internal-error')
      return freeze(event.value)
    }
    async function deliver(event: AgentEvent, final = false) {
      inv.sequence++; inv.lastEmitted = Date.parse(event.emittedAt)
      if (final) inv.terminal = true
      // A backpressured transport must not hold the lifecycle lock indefinitely.
      // Cancellation/failure may still be delivered after the WORK signal aborts.
      const deliverySignal = final ? disconnected : signal
      let onAbort!: () => void
      let deliveryTimer: ReturnType<typeof setTimeout> | undefined
      const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => reject(new Stop('timeout'))
        deliverySignal.addEventListener('abort', onAbort, { once: true })
        if (deliverySignal.aborted) onAbort()
        if (final) deliveryTimer = setTimeout(onAbort, Math.max(1, remaining()))
      })
      try {
        await Promise.race([Promise.resolve().then(() => {
          if (deliverySignal.aborted) throw new Stop('timeout')
          return sink.emit(event)
        }), interrupted])
      } catch { sinkFailed = true; controller.abort(); throw new Stop('internal-error') }
      finally { deliverySignal.removeEventListener('abort', onAbort); clearTimeout(deliveryTimer) }
      if (!final) { resetProgressTimer(); guard() }
    }
    async function emit(payload: EventPayload, final = false, allowStopped = false) {
      if (!final && !allowStopped) guard()
      await deliver(prepare(payload), final)
    }
    async function ask(kind: QuestionKind, candidates: Candidates = []) {
      const question = { questionId: mint('qst'), kind, blocking: true }
      update(inv, { status: 'awaiting-clarification', unresolvedQuestions: [question as CaseState['unresolvedQuestions'][number]] })
      inv.pending = { kind, candidates: clone(candidates) }
      await emit({ type: 'clarification-required', question: inv.state.unresolvedQuestions[0], candidates })
    }
    async function tool(tool: string, args: unknown): Promise<RegistryOutcome> {
      guard()
      if (inv.tools >= RUNTIME_DEFAULTS.toolAttempts) throw new Stop('tool-not-permitted')
      inv.tools++
      const call = safeParseContract('ToolCallRequest', { contractVersion: CONTRACT_VERSION, sessionId: inv.state.sessionId,
        investigationId: inv.state.investigationId, toolCallId: mint('call'), tool, args })
      if (!call.ok) throw new Stop('invalid-schema')
      await emit({ type: 'tool-started', toolCallId: call.value.toolCallId, tool: call.value.tool })
      const outcome = await wait(() => deps.registry.execute(call.value, inv.state))
      if (outcome.kind === 'refused') {
        await emit({ type: 'tool-completed', toolCallId: call.value.toolCallId, tool: call.value.tool, outcome: 'invalid-input', evidenceIds: [] })
        return outcome
      }
      const checked = safeParseContract('ToolResult', outcome.result)
      if (!checked.ok || checked.value.toolCallId !== call.value.toolCallId || checked.value.investigationId !== inv.state.investigationId || checked.value.sessionId !== inv.state.sessionId || checked.value.tool !== call.value.tool) throw new Stop('internal-error')
      const store = deps.registry.store(inv.state.investigationId)
      if (outcome.issued.some(e => e.investigationId !== inv.state.investigationId || contentDigest(store.get(e.evidenceId)) !== contentDigest(e))) throw new Stop('internal-error')
      await emit({ type: 'tool-completed', toolCallId: call.value.toolCallId, tool: call.value.tool, outcome: checked.value.result.status, evidenceIds: outcome.issued.map(e => e.evidenceId) })
      if (outcome.issued.length) await emit({ type: 'evidence-collected', evidence: [...outcome.issued] })
      return outcome
    }
    async function lookup(query: Investigation['query']) {
      const out = await tool('lookupParcel', { fiscalYear: inv.state.requestedFiscalYear, query })
      if (out.kind !== 'result' || out.result.tool !== 'lookupParcel') throw new Stop('source-unavailable')
      const result = out.result.result
      if (result.status !== 'success') throw new Stop(result.status === 'unavailable' ? 'source-unavailable' : result.status === 'year-mismatch' ? 'fiscal-year-mismatch' : 'invalid-parcel-id')
      if (result.match === 'candidates') { await ask('choose-parcel', result.candidates); return }
      const record = out.issued.find(e => e.type === 'property-record')
      if (!record || record.type !== 'property-record' || record.scope.kind !== 'parcel' || record.provenance.kind !== 'public-record') throw new Stop('internal-error')
      update(inv, { parcel: { status: 'proposed', parcelId: record.scope.parcelId }, dataset: record.provenance.dataset })
      await ask('confirm-parcel', [{ parcelId: record.scope.parcelId, address: record.data.address, zip: record.data.zip }])
    }
    try {
      if (disconnected.aborted) throw new Stop('timeout')
      if (inv.sequence === 0) await emit({ type: 'investigation-started', requestedFiscalYear: inv.state.requestedFiscalYear, analysisMode: inv.state.analysisMode, asOf: inv.state.asOf }, false, true)
      guard()
      if (request.type === 'start-investigation') {
        await lookup(inv.query)
        return { kind: 'clarification' }
      }
      if (request.type !== 'answer-clarification' || !inv.pending) throw new Stop('invalid-schema')
      const kind = inv.pending.kind, answer = request.answer
      inv.pending = undefined
      update(inv, { status: inv.state.parcel.status === 'confirmed' ? 'investigating' : 'collecting', unresolvedQuestions: [] })
      if (answer.kind === 'decline' || (answer.kind === 'confirmation' && !answer.confirmed)) {
        inv.cancelled = 'homeowner-request'; throw new Stop('timeout')
      }
      if (kind === 'choose-parcel' && answer.kind === 'parcel-choice') {
        await lookup({ by: 'parcel-id', parcelId: answer.parcelId }); return { kind: 'clarification' }
      }
      if (kind === 'confirm-parcel' && inv.state.parcel.status === 'proposed') {
        update(inv, { parcel: { status: 'confirmed', parcelId: inv.state.parcel.parcelId, confirmedOn: inv.state.asOf } })
        await ask('confirm-fiscal-year'); return { kind: 'clarification' }
      }
      if (kind === 'confirm-fiscal-year') update(inv, { fiscalYearConfirmed: true, status: 'investigating' })
      else if (answer.kind === 'date' || answer.kind === 'owner-occupancy') {
        const topic = kind === 'confirm-owner-occupancy' ? 'owner-occupied' : kind === 'provide-filing-date' ? 'filed-on' : kind === 'provide-written-denial-date' ? 'written-denial-on' : 'bill-due-date'
        const statement = { statementId: mint('stm'), recordedOn: inv.state.asOf,
          parcelId: inv.state.parcel.status === 'confirmed' ? inv.state.parcel.parcelId : null,
          verification: 'unverified', topic, value: answer.kind === 'date' ? { date: answer.date } : { occupies: answer.occupies },
        } as HomeownerStatement
        update(inv, { homeownerStatements: [...inv.state.homeownerStatements, statement] })
      }
      if (!inv.state.fiscalYearConfirmed || inv.state.parcel.status !== 'confirmed') throw new Stop('parcel-not-confirmed')
      while (true) {
        guard()
        if (inv.turns >= RUNTIME_DEFAULTS.modelTurns) throw new Stop('tool-not-permitted')
        inv.turns++
        const control = { signal, timeoutMs: Math.max(1, Math.min(RUNTIME_DEFAULTS.providerTimeoutMs, remaining(), idleRemaining())) }
        const response = await wait(() => inv.provider.generate(Object.freeze({ instructions: 'Gather evidence using allowed tools. Propose only evidence-backed claims. Never confirm a parcel or year, provide legal advice, or publish a result. Historical analysis cannot authorize historical filing.' + (inv.feedback ? `\nApplication verification feedback: ${JSON.stringify(inv.feedback)}` : ''),
          context: freeze(clone({ caseState: inv.state, evidence: deps.registry.store(inv.state.investigationId).list() })), messages: Object.freeze(inv.messages.map(m => m.role === 'assistant' ? Object.freeze({ ...m }) : freeze(clone(m)))),
        }), control))
        if (response.kind !== 'decision') throw new Stop(response.code === 'timeout' || response.code === 'aborted' ? 'timeout' : response.code === 'budget-exceeded' ? 'rate-limited' : response.code === 'invalid-response' ? 'invalid-schema' : 'source-unavailable')
        const decision = Decision.safeParse(clone(response.decision))
        if (!decision.success || utf8ByteLength(JSON.stringify(decision.data)) > LIMITS.messageBytes) throw new Stop('invalid-schema')
        // Validate independently for authority; retain identity ONLY for immutable plain
        // normalized transcript data, so A-06 can replay its private original blocks.
        if (decision.data.kind === 'tools') for (const call of decision.data.calls) {
          if (!safeParseContract('ToolCallRequest', { contractVersion: CONTRACT_VERSION, sessionId: inv.state.sessionId, investigationId: inv.state.investigationId, toolCallId: 'call_validate0001', tool: call.tool, args: call.args }).ok) throw new Stop('invalid-schema')
        }
        if (decision.data.kind === 'claims') for (const claim of decision.data.claims) {
          if (!claim || typeof claim !== 'object' || Object.hasOwn(claim, 'claimId') || !safeParseContract('Claim', { ...claim, claimId: 'clm_validate0001' }).ok) throw new Stop('invalid-schema')
        }
        const original = response.decision
        const retained = frozenPlain(original) && contentDigest(original) === contentDigest(decision.data)
          ? original : freeze(decision.data as ModelDecision)
        inv.messages.push(Object.freeze({ role: 'assistant', decision: retained }))
        if (decision.data.kind === 'stop') throw new Stop('verification-unavailable')
        if (decision.data.kind === 'clarification') {
          const question = decision.data.question
          if (['choose-parcel', 'confirm-parcel', 'confirm-fiscal-year'].includes(question)) throw new Stop('invalid-schema')
          if (question === 'provide-written-denial-date' && !inv.state.homeownerStatements.some(s => s.topic === 'filed-on')) {
            await ask('provide-filing-date')
          } else await ask(question)
          return { kind: 'clarification' }
        }
        if (decision.data.kind === 'tools') {
          const refs = new Set<string>()
          for (const call of decision.data.calls) {
            if (refs.has(call.callRef)) throw new Stop('invalid-schema')
            refs.add(call.callRef)
          }
          for (const call of decision.data.calls) {
            const outcome = await tool(call.tool, call.args)
            inv.messages.push({ role: 'tool', callRef: call.callRef, outcome: clone(outcome) })
          }
          continue
        }
        const claims: Claim[] = decision.data.claims.map(proposal => {
          if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal) || Object.hasOwn(proposal, 'claimId')) throw new Stop('invalid-schema')
          const claim = safeParseContract('Claim', { ...proposal, claimId: mint('clm') })
          if (!claim.ok) throw new Stop('invalid-schema')
          return claim.value
        })
        freeze(claims)
        update(inv, { status: 'verifying' })
        await emit({ type: 'verification-started', claimCount: claims.length })
        const store = deps.registry.store(inv.state.investigationId)
        if (!inv.publication) throw new Stop('internal-error')
        const semanticControl = { signal, timeoutMs: Math.max(1, Math.min(remaining(), idleRemaining(), RUNTIME_DEFAULTS.providerTimeoutMs)) }
        const checked = safeParseContract('VerificationResult', await wait(() => inv.publication!.verify(
          { claims, caseState: inv.state },
          { provider: inv.provider.critic(semanticControl), timeoutMs: semanticControl.timeoutMs },
        )))
        guard()
        if (!checked.ok || checked.value.investigationId !== inv.state.investigationId) throw new Stop('verification-unavailable')
        const verification = checked.value
        if (verification.status === 'unavailable') throw new Stop('verification-unavailable')
        if (verification.status === 'reject') {
          if (inv.corrections >= RUNTIME_DEFAULTS.correctionAttempts) throw new Stop('verification-unavailable')
          inv.corrections++
          // Only application-issued finding codes/IDs, never homeowner/model prose.
          // A-06 forbids ALL role:user transcript messages, even JSON feedback.
          inv.feedback = { correction: inv.corrections, findings: clone(verification.findings) }
          update(inv, { status: 'investigating' }); continue
        }
        const evidence = [...new Set(claims.flatMap(c => c.evidenceIds))].map(id => store.get(id))
        if (evidence.some(e => !e)) throw new Stop('verification-unavailable')
        const selected = evidence as Evidence[]
        guard()
        // Validate the FULL event and byte cap before consuming authorization.
        const prepared = prepare({ type: 'verified-result', claims, evidence: selected, verification }, Date.parse(verification.checkedAt))
        guard()
        // Synchronous commit follows the final lifecycle check with no await.
        const committed = inv.publication.commit({ verificationId: verification.verificationId, claims, evidence: selected })
        if (!committed.ok) throw new Stop('verification-unavailable')
        // Only coordinator-owned immutable content may become outgoing claims.
        const outgoing = { ...prepared, ...committed.publication }
        const event = safeParseContract('AgentEvent', outgoing)
        if (!event.ok || utf8ByteLength(JSON.stringify(event.value)) > LIMITS.messageBytes) throw new Stop('internal-error')
        await deliver(freeze(event.value), true)
        update(inv, { status: 'complete' })
        return { kind: 'terminal' }
      }
    } catch (cause) {
      if (disconnected.aborted || sinkFailed) {
        inv.terminal = true; update(inv, { status: 'cancelled' }); return { kind: 'disconnected' }
      }
      if (!inv.terminal) {
        if (stamp() >= inv.session.expires) inv.cancelled = 'session-expired'
        try {
          if (inv.cancelled) {
            update(inv, { status: 'cancelled' })
            await emit({ type: 'investigation-cancelled', by: inv.cancelled === 'homeowner-request' ? 'homeowner' : 'system', reason: inv.cancelled }, true)
          } else {
            update(inv, { status: 'failed' })
            await emit({ type: 'investigation-failed', error: { code: timedOut || remaining() <= 0 || idleRemaining() <= 0 ? 'timeout' : cause instanceof Stop ? cause.code : 'verification-unavailable', retryable: false } }, true)
          }
        } catch { inv.terminal = true; return { kind: 'disconnected' } }
      }
      return { kind: 'terminal' }
    } finally {
      clearTimeout(timer); clearTimeout(idleTimer)
      inv.activeMs += Math.max(0, mono() - start)
      inv.busy = false; inv.controller = undefined
    }
  }
}
