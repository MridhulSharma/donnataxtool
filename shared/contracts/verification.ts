/**
 * The result of verifying a set of claims.
 *
 * Two layers, never confused:
 *
 *   deterministic  code (C-02) that resolves every evidence id in the trusted
 *                  store and recomputes or compares every typed value, date,
 *                  parcel and fiscal year against that evidence and against
 *                  src/lib/legal.ts.
 *   semantic       a critic (C-03) that reads any free-form explanation for
 *                  things code cannot check: legal advice, outcome
 *                  predictions, prose contradicting the typed values.
 *
 * A semantic critic can never override a deterministic rejection, and the
 * schema enforces it: if the deterministic layer rejects or is unavailable,
 * the overall status cannot be `pass`.
 *
 * Parsing a VerificationResult proves it is well-formed and internally
 * consistent. It does not prove a verifier actually produced it; the
 * publication gate (A-08) accepts only results it obtained from the
 * verifier itself, never one supplied by a model or a client.
 */
import * as z from 'zod'
import type { CaseState } from './case'
import type { Claim } from './claims'
import type { Evidence } from './evidence'
import { ClaimId, EvidenceId, Instant, InvestigationId, LIMITS, VerificationId } from './primitives'
import { ContractVersion } from './version'

export const RejectionReason = z.enum([
  'unknown-evidence',
  'wrong-parcel',
  'wrong-fiscal-year',
  'mismatched-value',
  'invalid-date',
  'unsupported-conclusion',
  'fabricated-source',
  'insufficient-evidence',
  'inappropriate-legal-advice',
  'invalid-schema',
  'verifier-unavailable',
])
export type RejectionReason = z.infer<typeof RejectionReason>

export const VerificationLayer = z.enum(['deterministic', 'semantic'])
export type VerificationLayer = z.infer<typeof VerificationLayer>

export const ClaimFinding = z
  .strictObject({
    claimId: ClaimId,
    layer: VerificationLayer,
    verdict: z.enum(['pass', 'reject', 'unavailable']),
    reasons: z.array(RejectionReason).max(RejectionReason.options.length),
    /** The evidence the verifier consulted for this claim. */
    evidenceIds: z.array(EvidenceId).max(LIMITS.evidenceRefsPerClaim),
  })
  .superRefine((f, ctx) => {
    if (f.verdict === 'pass' && f.reasons.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['reasons'], message: 'A pass carries no rejection reasons.' })
    }
    if (f.verdict === 'reject' && (f.reasons.length === 0 || f.reasons.includes('verifier-unavailable'))) {
      ctx.addIssue({ code: 'custom', path: ['reasons'], message: 'A rejection names at least one substantive reason.' })
    }
    if (f.verdict === 'unavailable' && !(f.reasons.length === 1 && f.reasons[0] === 'verifier-unavailable')) {
      ctx.addIssue({ code: 'custom', path: ['reasons'], message: 'Unavailable carries exactly "verifier-unavailable".' })
    }
    if (f.layer === 'semantic' && f.reasons.some((r) => r === 'unknown-evidence' || r === 'fabricated-source' || r === 'invalid-schema')) {
      ctx.addIssue({ code: 'custom', path: ['reasons'], message: 'Evidence and schema checks belong to the deterministic layer.' })
    }
  })
export type ClaimFinding = z.infer<typeof ClaimFinding>

export const VerificationStatus = z.enum(['pass', 'reject', 'unavailable'])
export type VerificationStatus = z.infer<typeof VerificationStatus>

export const VerificationResult = z
  .strictObject({
    contractVersion: ContractVersion,
    verificationId: VerificationId,
    investigationId: InvestigationId,
    status: VerificationStatus,
    /** Every claim submitted for verification. */
    claimIds: z.array(ClaimId).min(1).max(LIMITS.claimsPerMessage),
    deterministic: z.strictObject({
      status: z.enum(['pass', 'reject', 'unavailable']),
      verifierVersion: z.string().regex(/^[a-z0-9][a-z0-9.+-]{0,39}$/),
    }),
    semantic: z.strictObject({
      status: z.enum(['pass', 'reject', 'unavailable', 'not-run']),
      criticVersion: z.string().regex(/^[a-z0-9][a-z0-9.+-]{0,39}$/).nullable(),
    }),
    findings: z.array(ClaimFinding).max(LIMITS.claimsPerMessage * 2),
    checkedAt: Instant,
  })
  .superRefine((v, ctx) => {
    const claims = new Set<string>(v.claimIds)
    if (claims.size !== v.claimIds.length) {
      ctx.addIssue({ code: 'custom', path: ['claimIds'], message: 'Duplicate claim id.' })
    }
    const seen = new Set<string>()
    v.findings.forEach((f, i) => {
      const key = `${f.layer}:${f.claimId}`
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['findings', i], message: 'One finding per claim per layer.' })
      seen.add(key)
      if (!claims.has(f.claimId)) {
        ctx.addIssue({ code: 'custom', path: ['findings', i, 'claimId'], message: 'Finding for a claim that was not submitted.' })
      }
    })

    const layer = (name: 'deterministic' | 'semantic') => v.findings.filter((f) => f.layer === name)
    const det = layer('deterministic')
    const sem = layer('semantic')

    // The deterministic layer must account for every claim unless it could not run at all.
    if (v.deterministic.status !== 'unavailable' && det.length !== claims.size) {
      ctx.addIssue({ code: 'custom', path: ['findings'], message: 'The deterministic layer must rule on every claim.' })
    }
    const summarise = (fs: ClaimFinding[]) =>
      fs.some((f) => f.verdict === 'reject') ? 'reject' : fs.some((f) => f.verdict === 'unavailable') ? 'unavailable' : 'pass'
    if (v.deterministic.status !== 'unavailable' && summarise(det) !== v.deterministic.status) {
      ctx.addIssue({ code: 'custom', path: ['deterministic', 'status'], message: 'Layer status must summarise its findings.' })
    }
    if (v.semantic.status === 'not-run') {
      if (sem.length > 0) ctx.addIssue({ code: 'custom', path: ['findings'], message: 'A critic that did not run has no findings.' })
      if (v.semantic.criticVersion !== null) {
        ctx.addIssue({ code: 'custom', path: ['semantic', 'criticVersion'], message: 'No critic version when not run.' })
      }
    } else if (v.semantic.status !== 'unavailable' && sem.length > 0 && summarise(sem) !== v.semantic.status) {
      ctx.addIssue({ code: 'custom', path: ['semantic', 'status'], message: 'Layer status must summarise its findings.' })
    }

    // Overall status. Deterministic first; the critic can only make things stricter.
    const expected: VerificationStatus =
      v.deterministic.status === 'unavailable'
        ? 'unavailable'
        : v.deterministic.status === 'reject'
          ? 'reject'
          : v.semantic.status === 'reject'
            ? 'reject'
            : v.semantic.status === 'unavailable'
              ? 'unavailable'
              : 'pass'
    if (v.status !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['status'],
        message: `Overall status must be "${expected}" for these layer results; a semantic pass never overrides a deterministic rejection.`,
      })
    }
  })
export type VerificationResult = z.infer<typeof VerificationResult>

/* ------------------------------------------------------------------ *
 * Seams for C-02 and C-03 (types only; no implementation here)
 * ------------------------------------------------------------------ */

/**
 * The trusted evidence store for one investigation, as the tool registry
 * (A-05) keeps it. An id the store does not hold is `unknown-evidence`, however
 * well-formed it is.
 */
export interface TrustedEvidenceStore {
  get(evidenceId: Evidence['evidenceId']): Evidence | undefined
}

/** The deterministic verifier C-02 implements. */
export type DeterministicVerifier = (input: {
  claims: readonly Claim[]
  store: TrustedEvidenceStore
  caseState: CaseState
}) => VerificationResult
