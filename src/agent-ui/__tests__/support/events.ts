/**
 * Contract-valid AgentEvents for tests, built from scratch.
 *
 * Nothing under src/ reads the shared fixture files: those are for the
 * contract suites and the dev mock server, and must never be reachable from
 * the app's module graph. Every value built here is passed through
 * safeParseContract, so a test can only ever drive the UI with events the
 * real contract accepts.
 */
import { contentDigest, safeParseContract, type AgentEvent } from '../../../../shared/contracts'

export const SESSION = 'ses_test000001'
export const INVESTIGATION = 'inv_test000001'
export const PARCEL = '0109990000'
const AS_OF = '2026-12-02'

type Fields = Record<string, unknown>

/** The bare JSON object for an event, before parsing. */
export function rawEvent(sequence: number, type: string, fields: Fields = {}): Fields {
  const seconds = String(sequence % 60).padStart(2, '0')
  return {
    contractVersion: '0.2',
    eventId: `evt_test${String(sequence).padStart(6, '0')}`,
    sessionId: SESSION,
    investigationId: INVESTIGATION,
    sequence,
    emittedAt: `2026-12-02T15:10:${seconds}-05:00`,
    type,
    ...fields,
  }
}

export function parseEvent(raw: unknown): AgentEvent {
  const parsed = safeParseContract('AgentEvent', raw)
  if (!parsed.ok) throw new Error(`test event does not parse: ${parsed.code} ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

const event = (sequence: number, type: string, fields: Fields = {}) => parseEvent(rawEvent(sequence, type, fields))

/* ------------------------------------------------------------------ *
 * Evidence and claims
 * ------------------------------------------------------------------ */

export const SYNTHETIC_DATASET = {
  source: 'synthetic-fixture',
  datasetVersion: 'synthetic.test.fy2026',
  fiscalYear: 2026,
  valuationDate: '2025-01-01',
  hasSalePrices: true,
}

/** Permit evidence from a synthetic dataset, carrying untrusted text. */
export function permitEvidence(description = 'Kitchen remodel'): Fields {
  return {
    evidenceId: 'ev_test_permits',
    investigationId: INVESTIGATION,
    issuedOn: AS_OF,
    limitations: ['permit-text-untrusted', 'synthetic-data'],
    type: 'permits',
    scope: { kind: 'parcel', parcelId: PARCEL, fiscalYear: 2026 },
    provenance: { kind: 'public-record', dataset: SYNTHETIC_DATASET },
    data: {
      permits: [
        {
          issuedOn: '2024-05-01',
          workType: { untrusted: true, text: 'Renovation' },
          description: { untrusted: true, text: description },
          declaredValue: 40000,
          squareFeet: null,
        },
      ],
    },
  }
}

const legalEvidence: Fields = {
  evidenceId: 'ev_test_legal',
  investigationId: INVESTIGATION,
  issuedOn: AS_OF,
  limitations: [],
  type: 'legal-fact',
  scope: { kind: 'general' },
  provenance: {
    kind: 'legal-reference',
    legalSource: { legalSourceId: 'legal.GROUNDS.overvaluation', factsChecked: '2026-11-01' },
  },
  data: { legalSourceId: 'legal.GROUNDS.overvaluation' },
}

const legalClaim: Fields = {
  claimId: 'clm_test_legal',
  evidenceIds: ['ev_test_legal'],
  type: 'legal-fact',
  legalSourceId: 'legal.GROUNDS.overvaluation',
}

function passingVerification(claims: Fields[], evidence: Fields[]): Fields {
  return {
    contractVersion: '0.2',
    verificationId: 'ver_test000001',
    investigationId: INVESTIGATION,
    status: 'pass',
    claimIds: claims.map((c) => c.claimId),
    deterministic: { status: 'pass', verifierVersion: 'test-1' },
    semantic: { status: 'not-run', criticVersion: null },
    findings: claims.map((c) => ({
      claimId: c.claimId,
      layer: 'deterministic',
      verdict: 'pass',
      reasons: [],
      evidenceIds: c.evidenceIds,
      explanationDigest: null,
    })),
    binding: {
      method: 'rfc8785-sha256',
      claims: claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) })),
      evidence: evidence.map((e) => ({ evidenceId: e.evidenceId, digest: contentDigest(e) })),
    },
    checkedAt: '2026-12-02T15:09:00-05:00',
  }
}

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */

export const started = (sequence = 0) =>
  event(sequence, 'investigation-started', { requestedFiscalYear: 2026, analysisMode: 'historical', asOf: AS_OF })

export const toolStarted = (sequence: number, call = 'call_test000001', tool = 'lookupParcel') =>
  event(sequence, 'tool-started', { toolCallId: call, tool })

export const toolCompleted = (
  sequence: number,
  call = 'call_test000001',
  tool = 'lookupParcel',
  outcome = 'success',
  evidenceIds: string[] = ['ev_test_permits'],
) => event(sequence, 'tool-completed', { toolCallId: call, tool, outcome, evidenceIds })

export const evidenceCollected = (sequence: number, evidence: Fields[] = [permitEvidence()]) =>
  event(sequence, 'evidence-collected', { evidence })

export const verificationStarted = (sequence: number) => event(sequence, 'verification-started', { claimCount: 1 })

export const verifiedResult = (sequence: number) =>
  event(sequence, 'verified-result', {
    claims: [legalClaim],
    evidence: [legalEvidence],
    verification: passingVerification([legalClaim], [legalEvidence]),
  })

export const partialResult = (sequence: number) =>
  event(sequence, 'partial-result', {
    claims: [],
    evidence: [],
    verification: null,
    incomplete: { reasons: ['claims-withheld'], withheldClaimCount: 2 },
  })

export const clarification = (sequence: number) =>
  event(sequence, 'clarification-required', {
    question: { questionId: 'qst_test000001', kind: 'choose-parcel', blocking: true },
    candidates: [
      { parcelId: '0109990000', address: '1 Sample St', zip: '02134' },
      { parcelId: '0109990001', address: '1 Sample St Unit 2', zip: '02134' },
    ],
  })

export const failed = (sequence: number) =>
  event(sequence, 'investigation-failed', { error: { code: 'source-unavailable', retryable: true } })

export const cancelled = (sequence: number) =>
  event(sequence, 'investigation-cancelled', { by: 'homeowner', reason: 'homeowner-request' })

/** A complete, clean investigation: lookup, evidence, a second tool, verification, result. Sequences 0-7. */
export function fullStream(): AgentEvent[] {
  return [
    started(0),
    toolStarted(1),
    toolCompleted(2),
    evidenceCollected(3),
    toolStarted(4, 'call_test000002', 'valueBySales'),
    toolCompleted(5, 'call_test000002', 'valueBySales', 'insufficient-evidence', []),
    verificationStarted(6),
    verifiedResult(7),
  ]
}
