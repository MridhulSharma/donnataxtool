/**
 * Turn a raw Messages API response into a ModelDecision, or refuse it.
 *
 * The response is untrusted. Only its tool_use blocks are read; text and
 * thinking are never surfaced. A decision is either:
 *   - one to RUNTIME_DEFAULTS.toolAttempts Donna tool calls, each with
 *     arguments valid under contract 0.2; or
 *   - exactly one control call (claims, clarification or stop) and nothing else.
 * Anything else (no call, a truncated or refused answer, an unknown tool,
 * invalid arguments, a duplicate or malformed reference, a claim carrying a
 * claim id) is `invalid-response`, with no detail.
 *
 * Valid shape is not authority: A-07 still validates every proposal against
 * the case and issues every identifier.
 */
import {
  CONTRACT_VERSION,
  LIMITS,
  QuestionKind,
  safeParseContract,
  type ToolName,
} from '../../shared/contracts'
import { RUNTIME_DEFAULTS, type ModelDecision, type ProposedClaim, type ProposedToolCall } from '../agent/interfaces'
import { CONTROL, CONTROL_TOOLS, TOOL_ARGS } from './schemas'

export const CALL_REF = /^[A-Za-z0-9_-]{1,64}$/

/** Placeholders used only to run the contract's own parsers; never returned. */
const PLACEHOLDER = Object.freeze({
  toolCallId: 'call_proposal',
  sessionId: 'ses_proposal',
  investigationId: 'inv_proposal',
  claimId: 'clm_proposal',
})

export type Normalized =
  | { ok: true; decision: ModelDecision; content: readonly unknown[] }
  | { ok: false; code: 'invalid-response' | 'unavailable' }

const INVALID = Object.freeze({ ok: false, code: 'invalid-response' } as const)

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

interface ToolUse {
  id: string
  name: string
  input: unknown
}

function toolUses(content: readonly unknown[]): ToolUse[] | null {
  const uses: ToolUse[] = []
  for (const block of content) {
    if (!isPlainObject(block) || typeof block.type !== 'string') return null
    if (block.type !== 'tool_use') continue
    if (typeof block.id !== 'string' || typeof block.name !== 'string') return null
    uses.push({ id: block.id, name: block.name, input: block.input })
  }
  return uses
}

function proposeToolCall(use: ToolUse): ProposedToolCall | null {
  if (!TOOL_ARGS.has(use.name as ToolName) || !isPlainObject(use.input)) return null
  const parsed = safeParseContract('ToolCallRequest', {
    contractVersion: CONTRACT_VERSION,
    toolCallId: PLACEHOLDER.toolCallId,
    sessionId: PLACEHOLDER.sessionId,
    investigationId: PLACEHOLDER.investigationId,
    tool: use.name,
    args: use.input,
  })
  if (!parsed.ok) return null
  const { tool, args } = structuredClone(parsed.value)
  return { callRef: use.id, tool, args } as ProposedToolCall
}

function proposeClaims(input: unknown): ProposedClaim[] | null {
  if (!isPlainObject(input) || Object.keys(input).length !== 1 || !Array.isArray(input.claims)) return null
  const raw = input.claims
  if (raw.length < 1 || raw.length > LIMITS.claimsPerMessage) return null
  const claims: ProposedClaim[] = []
  for (const c of raw) {
    // The application issues claim ids. A model that supplies one is refused, not corrected.
    if (!isPlainObject(c) || Object.hasOwn(c, 'claimId')) return null
    const parsed = safeParseContract('Claim', { ...c, claimId: PLACEHOLDER.claimId })
    if (!parsed.ok) return null
    const { claimId: _issuedLater, ...proposed } = structuredClone(parsed.value)
    void _issuedLater
    claims.push(proposed as ProposedClaim)
  }
  return claims
}

function control(use: ToolUse): ModelDecision | null {
  if (!isPlainObject(use.input)) return null
  switch (use.name) {
    case CONTROL.claims: {
      const claims = proposeClaims(use.input)
      return claims && { kind: 'claims', claims }
    }
    case CONTROL.clarification: {
      if (Object.keys(use.input).length !== 1) return null
      const q = QuestionKind.safeParse(use.input.question)
      return q.success ? { kind: 'clarification', question: q.data } : null
    }
    case CONTROL.stop:
      return Object.keys(use.input).length === 0 ? { kind: 'stop' } : null
    default:
      return null
  }
}

/** Normalize one generation response. */
export function normalizeDecision(message: unknown): Normalized {
  if (!isPlainObject(message) || !Array.isArray(message.content)) return INVALID
  if (message.stop_reason === 'refusal') return { ok: false, code: 'unavailable' }
  if (message.stop_reason !== 'tool_use') return INVALID
  const content = message.content as unknown[]
  const uses = toolUses(content)
  if (!uses || uses.length === 0 || uses.length > RUNTIME_DEFAULTS.toolAttempts) return INVALID

  const refs = new Set<string>()
  for (const u of uses) {
    if (!CALL_REF.test(u.id) || refs.has(u.id)) return INVALID
    refs.add(u.id)
  }

  let decision: ModelDecision | null
  if (uses.some((u) => CONTROL_TOOLS.has(u.name))) {
    decision = uses.length === 1 ? control(uses[0]) : null
  } else {
    const calls: ProposedToolCall[] = []
    for (const u of uses) {
      const call = proposeToolCall(u)
      if (!call) return INVALID
      calls.push(call)
    }
    decision = { kind: 'tools', calls }
  }
  if (!decision) return INVALID
  return { ok: true, decision: deepFreeze(decision), content: deepFreeze(structuredClone(content)) }
}

/** Read the critic's structured answer: the JSON text of its single text block. C-03 validates the result. */
export function readCriticAnswer(message: unknown): { ok: true; value: unknown } | { ok: false; code: 'invalid-response' | 'unavailable' } {
  if (!isPlainObject(message) || !Array.isArray(message.content)) return INVALID
  if (message.stop_reason === 'refusal') return { ok: false, code: 'unavailable' }
  if (message.stop_reason !== 'end_turn') return INVALID
  const texts = (message.content as unknown[]).filter((b) => isPlainObject(b) && b.type === 'text')
  if (texts.length !== 1) return INVALID
  const text = (texts[0] as Record<string, unknown>).text
  if (typeof text !== 'string' || text.length > LIMITS.messageBytes) return INVALID
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return INVALID
  }
}
