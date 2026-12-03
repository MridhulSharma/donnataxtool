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
import { DIGEST_METHOD, Sha256Hex } from './digest'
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

const VersionTag = z.string().regex(/^[a-z0-9][a-z0-9.+-]{0,39}$/)

/**
 * One layer's ruling on one claim.
 *
 * A SEMANTIC finding reviews one claim's `explanation` and names it by
 * `explanationDigest` (contentDigest of the explanation object). An approval
 * therefore covers that exact text and nothing else: another explanation, or
 * the same claim id with different prose, does not match it. A DETERMINISTIC
 * finding reviews the structured claim and has `explanationDigest: null`.
 */
export const ClaimFinding = z
  .strictObject({
    claimId: ClaimId,
    layer: VerificationLayer,
    verdict: z.enum(['pass', 'reject', 'unavailable']),
    reasons: z.array(RejectionReason).max(RejectionReason.options.length),
    /** The evidence the verifier consulted for this claim. Each must appear in the result's binding. */
    evidenceIds: z.array(EvidenceId).max(LIMITS.evidenceRefsPerClaim),
    explanationDigest: Sha256Hex.nullable(),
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
    if ((f.layer === 'semantic') !== (f.explanationDigest !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['explanationDigest'],
        message: 'A semantic finding names the explanation it reviewed; a deterministic one does not.',
      })
    }
  })
export type ClaimFinding = z.infer<typeof ClaimFinding>

/**
 * The content the verifier actually checked, by digest (see digest.ts).
 * Computed by the verifier over the claims it received and the evidence it
 * resolved from the trusted store. A publication must carry content with the
 * same digests, which the event schemas check. This binds verification to
 * content; it does not authenticate the result (see AGENT_CONTRACTS.md §8).
 */
export const VerificationBinding = z.strictObject({
  method: z.literal(DIGEST_METHOD),
  claims: z.array(z.strictObject({ claimId: ClaimId, digest: Sha256Hex })).min(1).max(LIMITS.claimsPerMessage),
  evidence: z.array(z.strictObject({ evidenceId: EvidenceId, digest: Sha256Hex })).max(LIMITS.evidencePerMessage),
})
export type VerificationBinding = z.infer<typeof VerificationBinding>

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
      verifierVersion: VersionTag,
    }),
    /**
     * not-run      no claim carried an explanation, so there was nothing to review
     * pass/reject  the critic ran (criticVersion required) and ruled on every explanation
     * unavailable  the critic was needed but could not run
     */
    semantic: z.strictObject({
      status: z.enum(['pass', 'reject', 'unavailable', 'not-run']),
      criticVersion: VersionTag.nullable(),
    }),
    findings: z.array(ClaimFinding).max(LIMITS.claimsPerMessage * 2),
    binding: VerificationBinding,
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

    // Binding: exactly one digest per submitted claim; evidence ids unique and covering every finding's evidence.
    const boundClaims = v.binding.claims.map((b) => b.claimId as string)
    if (new Set(boundClaims).size !== boundClaims.length || boundClaims.length !== claims.size || boundClaims.some((id) => !claims.has(id))) {
      ctx.addIssue({ code: 'custom', path: ['binding', 'claims'], message: 'The binding names each submitted claim exactly once.' })
    }
    const boundEvidence = new Set<string>()
    v.binding.evidence.forEach((b, i) => {
      if (boundEvidence.has(b.evidenceId)) {
        ctx.addIssue({ code: 'custom', path: ['binding', 'evidence', i], message: 'Duplicate evidence id in the binding.' })
      }
      boundEvidence.add(b.evidenceId)
    })
    v.findings.forEach((f, i) => {
      f.evidenceIds.forEach((id, j) => {
        if (!boundEvidence.has(id)) {
          ctx.addIssue({ code: 'custom', path: ['findings', i, 'evidenceIds', j], message: 'Consulted evidence missing from the binding.' })
        }
      })
    })

    const det = v.findings.filter((f) => f.layer === 'deterministic')
    const sem = v.findings.filter((f) => f.layer === 'semantic')

    // The deterministic layer must account for every claim unless it could not run at all.
    if (v.deterministic.status !== 'unavailable' && det.length !== claims.size) {
      ctx.addIssue({ code: 'custom', path: ['findings'], message: 'The deterministic layer must rule on every claim.' })
    }
    const summarise = (fs: ClaimFinding[]) =>
      fs.some((f) => f.verdict === 'reject') ? 'reject' : fs.some((f) => f.verdict === 'unavailable') ? 'unavailable' : 'pass'
    if (v.deterministic.status !== 'unavailable' && summarise(det) !== v.deterministic.status) {
      ctx.addIssue({ code: 'custom', path: ['deterministic', 'status'], message: 'Layer status must summarise its findings.' })
    }

    const ran = v.semantic.status === 'pass' || v.semantic.status === 'reject'
    if (ran && v.semantic.criticVersion === null) {
      ctx.addIssue({ code: 'custom', path: ['semantic', 'criticVersion'], message: 'A critic that ran must identify itself.' })
    }
    if (ran && sem.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['findings'], message: 'A critic that ran rules on at least one explanation.' })
    }
    if (ran && summarise(sem) !== v.semantic.status) {
      ctx.addIssue({ code: 'custom', path: ['semantic', 'status'], message: 'Layer status must summarise its findings.' })
    }
    if (v.semantic.status === 'not-run') {
      if (sem.length > 0) ctx.addIssue({ code: 'custom', path: ['findings'], message: 'A critic that did not run has no findings.' })
      if (v.semantic.criticVersion !== null) {
        ctx.addIssue({ code: 'custom', path: ['semantic', 'criticVersion'], message: 'No critic version when not run.' })
      }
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
 * Seams for C-02, C-03 and A-08 (types only; no implementation here)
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

/**
 * What the semantic critic returns: one semantic finding per claim that has an
 * `explanation`, each naming that explanation by `explanationDigest`, and the
 * critic's version. Agreed by the team for C-03 (Dec 2026).
 */
export interface SemanticReview {
  criticVersion: string
  findings: ClaimFinding[]
}

/**
 * The semantic critic C-03 implements. It reads the prose of the claims C-02
 * has already checked, given C-02's result, and never changes a deterministic
 * finding: the overall status is derived from both layers, and a semantic pass
 * cannot override a deterministic rejection (the schema enforces it).
 */
export type SemanticCritic = (input: { claims: readonly Claim[]; deterministicResult: VerificationResult }) => SemanticReview

/**
 * The publication gate A-08 implements (types only; no implementation here).
 *
 * The event schemas check that a publication is CONSISTENT with the
 * verification it carries. The gate must establish that it is AUTHENTIC:
 *
 *   1. Take the VerificationResult from `issued`, the results the verifier
 *      returned to this process, keyed by verificationId. Never take the one
 *      inside the candidate event, which a model or client could have built.
 *   2. Recompute contentDigest() of every published claim, and of every cited
 *      evidence item AS HELD IN THE TRUSTED STORE, and compare each with that
 *      result's binding. The candidate's own evidence objects must also match
 *      the store's.
 *   3. Publish each verificationId at most once, and refuse a claim id already
 *      published in this investigation with different content.
 *   4. Refuse `synthetic-fixture` data in production.
 */
export type PublicationRefusal =
  | 'unknown-verification'
  | 'binding-mismatch'
  | 'evidence-not-in-store'
  | 'verification-already-published'
  | 'claim-id-reused'
  | 'synthetic-data-in-production'
  | 'schema-invalid'

export type PublicationGate = (
  candidate: { verificationId: VerificationResult['verificationId']; claims: readonly Claim[]; evidence: readonly Evidence[] },
  trusted: {
    issued: ReadonlyMap<VerificationResult['verificationId'], VerificationResult>
    store: TrustedEvidenceStore
    published: { verificationIds: ReadonlySet<string>; claimDigests: ReadonlyMap<string, string> }
    production: boolean
  },
) => { ok: true } | { ok: false; refusal: PublicationRefusal }
