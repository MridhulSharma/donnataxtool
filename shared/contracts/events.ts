/**
 * Messages between the browser and the future backend.
 *
 * Backend → browser: AgentEvent, a discriminated union, delivered in order.
 * Browser → backend: ClientRequest, small and bounded.
 * Either direction, on failure: ApiErrorResponse, a code and nothing else.
 *
 * WHAT NEVER CROSSES THE WIRE. No event has a field for model reasoning,
 * a prompt, a provider response, a stack trace, an api key or a raw
 * exception message. Every object is strict, so such a field cannot be
 * slipped in alongside the ones that exist.
 *
 * WHAT IS SAFE TO DISPLAY. Progress events (`tool-started`,
 * `tool-completed`, `verification-started`) carry codes the interface
 * words itself. Evidence in `evidence-collected` was issued by application
 * code and may be shown as evidence, labelled with its provenance. Claims
 * appear ONLY in `verified-result` and `partial-result`, and only claims a
 * passing VerificationResult covers. An unverified claim has no event to
 * travel in.
 *
 * ORDERING. Within one investigation `sequence` starts at 0 on
 * `investigation-started` and rises by exactly 1 per event. A consumer that
 * sees a gap or a repeat must stop rendering and resynchronise. Nothing
 * follows a terminal event (`verified-result`, `investigation-failed`,
 * `investigation-cancelled`). AgentEventStream enforces all of this for a
 * recorded stream.
 */
import * as z from 'zod'
import { AnalysisMode, UnresolvedQuestion } from './case'
import { Claim } from './claims'
import { Evidence } from './evidence'
import {
  CalendarDate,
  Count,
  ErrorCode,
  EventId,
  EvidenceId,
  FiscalYear,
  Instant,
  InvestigationId,
  LIMITS,
  ParcelId,
  QuestionId,
  SessionId,
  ToolCallId,
} from './primitives'
import { ToolName } from './tools'
import { contentDigest } from './digest'

/**
 * contentDigest, or null when the value is outside canonical JSON's domain
 * (an unpaired surrogate). A refinement must never throw, even when a schema
 * is called directly rather than through safeParseContract; null matches no
 * recorded digest, so the publication is refused with an ordinary issue.
 */
function digestOrNull(value: unknown): string | null {
  try {
    return contentDigest(value)
  } catch {
    return null
  }
}
import { VerificationResult, type ClaimFinding } from './verification'
import { ContractVersion } from './version'

const eventBase = {
  contractVersion: ContractVersion,
  eventId: EventId,
  sessionId: SessionId,
  investigationId: InvestigationId,
  sequence: z.int().min(0),
  emittedAt: Instant,
}

const ParcelCandidate = z.strictObject({
  parcelId: ParcelId,
  address: z.string().min(1).max(200),
  zip: z.string().regex(/^[0-9]{5}$/).nullable(),
})

/**
 * The publication rules, applied to `verified-result` and `partial-result` alike.
 *
 *   1. Identities are unique: no claim id or evidence id appears twice, so every
 *      reference resolves to exactly one object.
 *   2. Every claim ships with every piece of evidence it cites.
 *   3. The verification passed, belongs to this investigation, and covers EXACTLY
 *      the published claims: same set, no missing, extra or substituted ids.
 *   4. Content binding: each published claim, and each piece of evidence a claim
 *      cites, has the digest the verifier recorded. Content changed after
 *      verification (a value, an evidence list, an explanation) no longer matches.
 *   5. Semantic coverage: a claim with an `explanation` needs a passing semantic
 *      finding for that claim whose explanationDigest is the digest of THAT
 *      explanation. A claim without one has no semantic finding. One claim's
 *      approval never covers another's prose.
 *
 * These make a publication internally consistent. They do not make it
 * authentic: see AGENT_CONTRACTS.md §8 for what A-08 must add.
 */
function checkPublication(
  e: {
    investigationId: string
    claims: Claim[]
    evidence: Evidence[]
    verification: VerificationResult | null
    emittedAt: string
  },
  ctx: z.RefinementCtx,
): void {
  const evidenceById = new Map<string, Evidence>()
  e.evidence.forEach((x, i) => {
    if (evidenceById.has(x.evidenceId)) {
      ctx.addIssue({ code: 'custom', path: ['evidence', i, 'evidenceId'], message: 'Duplicate evidence id: references would be ambiguous.' })
    }
    evidenceById.set(x.evidenceId, x)
    if (x.investigationId !== e.investigationId) {
      ctx.addIssue({ code: 'custom', path: ['evidence', i, 'investigationId'], message: 'Evidence from another investigation.' })
    }
  })
  const claimIds = new Set<string>()
  e.claims.forEach((c, i) => {
    if (claimIds.has(c.claimId)) {
      ctx.addIssue({ code: 'custom', path: ['claims', i, 'claimId'], message: 'Duplicate claim id.' })
    }
    claimIds.add(c.claimId)
    c.evidenceIds.forEach((id, j) => {
      if (!evidenceById.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['claims', i, 'evidenceIds', j],
          message: 'A published claim must ship with the evidence it cites.',
        })
      }
    })
  })
  if (e.claims.length === 0) return
  const v = e.verification
  if (!v) {
    ctx.addIssue({ code: 'custom', path: ['verification'], message: 'Published claims need a verification result.' })
    return
  }
  if (v.status !== 'pass') {
    ctx.addIssue({ code: 'custom', path: ['verification', 'status'], message: 'Only a passing verification can publish claims.' })
  }
  if (v.investigationId !== e.investigationId) {
    ctx.addIssue({ code: 'custom', path: ['verification', 'investigationId'], message: 'Verification from another investigation.' })
  }
  if (Date.parse(v.checkedAt) > Date.parse(e.emittedAt)) {
    ctx.addIssue({ code: 'custom', path: ['verification', 'checkedAt'], message: 'Verified after the event claims to have been emitted.' })
  }
  const verified = new Set<string>(v.claimIds)
  if (verified.size !== claimIds.size || [...claimIds].some((id) => !verified.has(id))) {
    ctx.addIssue({
      code: 'custom',
      path: ['verification', 'claimIds'],
      message: 'The verification must cover exactly the claims published, no more and no fewer.',
    })
  }

  const claimDigest = new Map<string, string>(v.binding.claims.map((b) => [b.claimId, b.digest]))
  const evidenceDigest = new Map<string, string>(v.binding.evidence.map((b) => [b.evidenceId, b.digest]))
  const semantic = new Map<string, ClaimFinding>()
  for (const f of v.findings) if (f.layer === 'semantic') semantic.set(f.claimId, f)

  e.claims.forEach((c, i) => {
    if (claimDigest.get(c.claimId) !== digestOrNull(c)) {
      ctx.addIssue({ code: 'custom', path: ['claims', i], message: 'Claim content differs from the content that was verified.' })
    }
    c.evidenceIds.forEach((id, j) => {
      const item = evidenceById.get(id)
      if (item && evidenceDigest.get(id) !== digestOrNull(item)) {
        ctx.addIssue({
          code: 'custom',
          path: ['claims', i, 'evidenceIds', j],
          message: 'Cited evidence differs from the evidence the verifier consulted.',
        })
      }
    })
    const finding = semantic.get(c.claimId)
    if (c.explanation === undefined) {
      if (finding) {
        ctx.addIssue({ code: 'custom', path: ['claims', i], message: 'A semantic finding for a claim with no explanation.' })
      }
      return
    }
    if (!finding || finding.verdict !== 'pass' || finding.explanationDigest !== digestOrNull(c.explanation)) {
      ctx.addIssue({
        code: 'custom',
        path: ['claims', i, 'explanation'],
        message: 'An explanation is published only with a passing semantic finding for that exact text.',
      })
    }
  })
}

export const AgentEvent = z.discriminatedUnion('type', [
  z.strictObject({
    ...eventBase,
    type: z.literal('investigation-started'),
    requestedFiscalYear: FiscalYear,
    analysisMode: AnalysisMode,
    asOf: CalendarDate,
  }),
  z.strictObject({ ...eventBase, type: z.literal('tool-started'), toolCallId: ToolCallId, tool: ToolName }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-completed'),
    toolCallId: ToolCallId,
    tool: ToolName,
    outcome: z.enum([
      'success',
      'insufficient-evidence',
      'not-found',
      'year-mismatch',
      'invalid-input',
      'unavailable',
      'execution-error',
    ]),
    evidenceIds: z.array(EvidenceId).max(LIMITS.evidencePerMessage),
  }),
  z
    .strictObject({
      ...eventBase,
      type: z.literal('clarification-required'),
      question: UnresolvedQuestion,
      /** Offered only when the question is which parcel. */
      candidates: z.array(ParcelCandidate).max(LIMITS.candidatesPerLookup),
    })
    .superRefine((e, ctx) => {
      const parcelQuestion = e.question.kind === 'choose-parcel' || e.question.kind === 'confirm-parcel'
      if (!parcelQuestion && e.candidates.length > 0) {
        ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'Candidates belong only to a parcel question.' })
      }
      if (e.question.kind === 'choose-parcel' && e.candidates.length < 2) {
        ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'A choice needs at least two candidates.' })
      }
      if (e.question.kind === 'confirm-parcel' && e.candidates.length !== 1) {
        ctx.addIssue({ code: 'custom', path: ['candidates'], message: 'A confirmation shows exactly one candidate.' })
      }
    }),
  z
    .strictObject({
      ...eventBase,
      type: z.literal('evidence-collected'),
      evidence: z.array(Evidence).min(1).max(LIMITS.evidencePerMessage),
    })
    .superRefine((e, ctx) => {
      const ids = new Set<string>()
      e.evidence.forEach((x, i) => {
        if (ids.has(x.evidenceId)) {
          ctx.addIssue({ code: 'custom', path: ['evidence', i, 'evidenceId'], message: 'Duplicate evidence id.' })
        }
        ids.add(x.evidenceId)
        if (x.investigationId !== e.investigationId) {
          ctx.addIssue({ code: 'custom', path: ['evidence', i, 'investigationId'], message: 'Evidence from another investigation.' })
        }
      })
    }),
  z.strictObject({ ...eventBase, type: z.literal('verification-started'), claimCount: Count.min(1).max(LIMITS.claimsPerMessage) }),
  z
    .strictObject({
      ...eventBase,
      type: z.literal('verified-result'),
      claims: z.array(Claim).min(1).max(LIMITS.claimsPerMessage),
      evidence: z.array(Evidence).min(1).max(LIMITS.evidencePerMessage),
      verification: VerificationResult,
    })
    .superRefine((e, ctx) => checkPublication(e, ctx)),
  z
    .strictObject({
      ...eventBase,
      type: z.literal('partial-result'),
      /** Verified claims only. Anything not yet verified is counted below, never shown. */
      claims: z.array(Claim).max(LIMITS.claimsPerMessage),
      evidence: z.array(Evidence).max(LIMITS.evidencePerMessage),
      verification: VerificationResult.nullable(),
      incomplete: z.strictObject({
        reasons: z
          .array(z.enum(['awaiting-clarification', 'tool-unavailable', 'claims-withheld', 'insufficient-evidence']))
          .min(1)
          .max(4),
        withheldClaimCount: Count,
      }),
    })
    .superRefine((e, ctx) => {
      checkPublication(e, ctx)
      if (e.claims.length === 0 && e.verification !== null) {
        ctx.addIssue({ code: 'custom', path: ['verification'], message: 'No claims, no verification.' })
      }
    }),
  z.strictObject({
    ...eventBase,
    type: z.literal('investigation-failed'),
    error: z.strictObject({ code: ErrorCode, retryable: z.boolean() }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('investigation-cancelled'),
    by: z.enum(['homeowner', 'system']),
    reason: z.enum(['homeowner-request', 'session-expired', 'superseded']),
  }),
])
export type AgentEvent = z.infer<typeof AgentEvent>
export type AgentEventType = AgentEvent['type']

export const TERMINAL_EVENTS: readonly AgentEventType[] = [
  'verified-result',
  'investigation-failed',
  'investigation-cancelled',
]

/** A recorded stream of events for one investigation, with the ordering rules applied. */
export const AgentEventStream = z
  .array(AgentEvent)
  .min(1)
  .max(LIMITS.eventsPerStream)
  .superRefine((events, ctx) => {
    // Refinements still run after .min(1) has failed, so never assume an element exists.
    const first = events[0]
    if (first === undefined) return
    if (first.type !== 'investigation-started') {
      ctx.addIssue({ code: 'custom', path: [0, 'type'], message: 'A stream begins with investigation-started.' })
    }
    const started = new Map<string, string>()
    const completed = new Set<string>()
    const eventIds = new Set<string>()
    events.forEach((e, i) => {
      if (e.sequence !== i) {
        ctx.addIssue({ code: 'custom', path: [i, 'sequence'], message: `Expected sequence ${i}: no gaps, no repeats.` })
      }
      if (e.sessionId !== first.sessionId || e.investigationId !== first.investigationId) {
        ctx.addIssue({ code: 'custom', path: [i], message: 'One stream, one session, one investigation.' })
      }
      if (eventIds.has(e.eventId)) ctx.addIssue({ code: 'custom', path: [i, 'eventId'], message: 'Duplicate event id.' })
      if (i > 0 && Date.parse(e.emittedAt) < Date.parse(events[i - 1].emittedAt)) {
        ctx.addIssue({ code: 'custom', path: [i, 'emittedAt'], message: 'Events are emitted in time order.' })
      }
      eventIds.add(e.eventId)
      if (i > 0 && e.type === 'investigation-started') {
        ctx.addIssue({ code: 'custom', path: [i, 'type'], message: 'Only the first event starts the investigation.' })
      }
      if (i > 0 && TERMINAL_EVENTS.includes(events[i - 1].type)) {
        ctx.addIssue({ code: 'custom', path: [i], message: 'Nothing follows a terminal event.' })
      }
      if (e.type === 'tool-started') {
        if (started.has(e.toolCallId)) ctx.addIssue({ code: 'custom', path: [i, 'toolCallId'], message: 'Tool call started twice.' })
        started.set(e.toolCallId, e.tool)
      }
      if (e.type === 'tool-completed') {
        if (started.get(e.toolCallId) !== e.tool) {
          ctx.addIssue({ code: 'custom', path: [i, 'toolCallId'], message: 'Completed a tool call that was not started.' })
        }
        if (completed.has(e.toolCallId)) ctx.addIssue({ code: 'custom', path: [i, 'toolCallId'], message: 'Tool call completed twice.' })
        completed.add(e.toolCallId)
      }
    })
  })
export type AgentEventStream = z.infer<typeof AgentEventStream>

/* ------------------------------------------------------------------ *
 * Browser → backend
 * ------------------------------------------------------------------ */

const ClarificationAnswer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('parcel-choice'), parcelId: ParcelId }),
  z.strictObject({ kind: z.literal('confirmation'), confirmed: z.boolean() }),
  z.strictObject({ kind: z.literal('fiscal-year'), fiscalYear: FiscalYear }),
  z.strictObject({ kind: z.literal('date'), date: CalendarDate }),
  z.strictObject({ kind: z.literal('owner-occupancy'), occupies: z.boolean() }),
  z.strictObject({ kind: z.literal('decline'), declined: z.literal(true) }),
])

export const ClientRequest = z.discriminatedUnion('type', [
  z.strictObject({
    contractVersion: ContractVersion,
    type: z.literal('start-investigation'),
    /** Issued by the backend on first contact; null to ask for a new session. */
    sessionId: SessionId.nullable(),
    requestedFiscalYear: FiscalYear,
    parcelQuery: z.discriminatedUnion('by', [
      z.strictObject({ by: z.literal('parcel-id'), parcelId: ParcelId }),
      z.strictObject({ by: z.literal('address'), text: z.string().min(2).max(LIMITS.addressQueryChars) }),
    ]),
    /**
     * What the homeowner typed, if anything. The interface must ask them not
     * to include names, phone numbers or account details; the backend treats
     * it as untrusted input to the model and never echoes it in an event.
     */
    message: z.string().min(1).max(LIMITS.homeownerMessageChars).nullable(),
  }),
  z.strictObject({
    contractVersion: ContractVersion,
    type: z.literal('answer-clarification'),
    sessionId: SessionId,
    investigationId: InvestigationId,
    questionId: QuestionId,
    answer: ClarificationAnswer,
  }),
  z.strictObject({
    contractVersion: ContractVersion,
    type: z.literal('cancel-investigation'),
    sessionId: SessionId,
    investigationId: InvestigationId,
  }),
])
export type ClientRequest = z.infer<typeof ClientRequest>

/** The only error body a client ever receives. */
export const ApiErrorResponse = z.strictObject({
  contractVersion: ContractVersion,
  type: z.literal('error'),
  investigationId: InvestigationId.nullable(),
  error: z.strictObject({ code: ErrorCode, retryable: z.boolean() }),
})
export type ApiErrorResponse = z.infer<typeof ApiErrorResponse>
