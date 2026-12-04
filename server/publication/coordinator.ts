import {
  InvestigationId, LIMITS, contentDigest, safeParseContract,
  type CaseState, type Claim, type Evidence, type PublicationGate,
  type PublicationRefusal, type TrustedEvidenceStore, type VerificationResult,
} from '../../shared/contracts'
import { createDeterministicVerifier, VerifierUnavailableError, type VerifierOptions } from '../verification/deterministic'
import { createSemanticCritic, type CriticOptions } from '../verification/semantic'
import { publicationGate } from './gate'
import { candidateSnapshot, plainSnapshot, type PublicationCandidate } from './snapshot'

export interface PublicationCoordinatorOptions {
  investigationId: InvestigationId
  /** The actual registry.store(investigationId), never reconstructed from candidate evidence. */
  store: TrustedEvidenceStore
  verifier: VerifierOptions
  /** Trusted application wiring; the provider returns critic verdicts, never verification results. */
  critic: CriticOptions
  /** Defaults to production. synthetic-test is explicit trusted test/demo configuration only. */
  mode?: 'production' | 'synthetic-test'
}

export interface AuthorizedPublication {
  readonly verification: VerificationResult
  readonly claims: readonly Claim[]
  readonly evidence: readonly Evidence[]
}
export type PublicationCommit =
  | { ok: true; publication: AuthorizedPublication }
  | { ok: false; refusal: PublicationRefusal }

/**
 * One instance per investigation, retained across resumes. Owns ONLY verification
 * issuance and publication history, not case state, cancellation or event delivery.
 * No register(result) API: only the application-owned C-02/C-03 path can issue.
 */
export function createPublicationCoordinator(options: PublicationCoordinatorOptions) {
  const investigationId = InvestigationId.parse(options.investigationId)
  const store = options.store
  const mode = options.mode ?? 'production'
  if (mode !== 'production' && mode !== 'synthetic-test') throw new Error('Invalid publication mode')
  const deterministic = createDeterministicVerifier({ ...options.verifier })
  const critic = createSemanticCritic({ ...options.critic })
  const issued = new Map<VerificationResult['verificationId'], VerificationResult>()
  const usedIds = new Set<string>()
  let history = { verificationIds: new Set<string>(), claimDigests: new Map<string, string>() }
  let committing = false

  const check: (candidate: PublicationCandidate) => ReturnType<PublicationGate> = (candidate) => {
    const v = issued.get(candidate.verificationId)
    if (v && v.investigationId !== investigationId) return { ok: false, refusal: 'binding-mismatch' }
    return publicationGate(candidate, { issued, store, published: history, production: mode === 'production' })
  }

  return Object.freeze({
    /**
     * Application caller only. A-07 supplies validated claims and its current
     * case snapshot. The configured critic adapter belongs to this investigation.
     * No result is accepted as input. Failed/throwing verification cannot authorize publication.
     */
    async verify(input: { claims: readonly Claim[]; caseState: CaseState }, currentCritic?: CriticOptions): Promise<VerificationResult> {
      const claims = plainSnapshot(input.claims)
      const state = safeParseContract('CaseState', plainSnapshot(input.caseState))
      if (!state.ok || state.value.investigationId !== investigationId ||
          !Array.isArray(claims) || claims.length < 1 || claims.length > LIMITS.claimsPerMessage ||
          claims.some((c) => !safeParseContract('Claim', c).ok) ||
          new Set(claims.map((c) => c.claimId)).size !== claims.length) {
        throw new VerifierUnavailableError('Invalid publication verification input')
      }
      const det = plainSnapshot(deterministic({ claims, caseState: state.value, store }))
      if (det.investigationId !== investigationId || usedIds.has(det.verificationId)) {
        throw new VerifierUnavailableError('Verification identity conflict')
      }
      // Reserve before awaiting the critic; conflicting concurrent issuance fails closed.
      usedIds.add(det.verificationId)
      const sem = await (currentCritic === undefined ? critic : createSemanticCritic(currentCritic))({ claims, deterministicResult: det, store, caseState: state.value })
      const status = det.deterministic.status !== 'pass' ? det.deterministic.status
        : sem.status === 'reject' ? 'reject' : sem.status === 'unavailable' ? 'unavailable' : 'pass'
      const parsed = safeParseContract('VerificationResult', {
        ...det, status,
        semantic: { status: sem.status, criticVersion: sem.criticVersion },
        findings: [...det.findings, ...sem.findings],
      })
      if (!parsed.ok) throw new VerifierUnavailableError('Verification assembly unavailable')
      const result = plainSnapshot(parsed.value)
      issued.set(result.verificationId, result)
      return result
    },

    /** Advisory check only. A successful check neither reserves nor publishes. */
    check(candidate: PublicationCandidate): ReturnType<PublicationGate> {
      const snapshot = candidateSnapshot(candidate)
      return snapshot ? check(snapshot) : { ok: false, refusal: 'schema-invalid' }
    },

    /**
     * Synchronous atomic check-and-commit. No await, external write or callback
     * between validation and history replacement. At most one call succeeds for
     * an issued verification ID, including callers scheduled concurrently.
     */
    commit(candidate: PublicationCandidate): PublicationCommit {
      if (committing) return { ok: false, refusal: 'schema-invalid' }
      committing = true
      try {
        const snapshot = candidateSnapshot(candidate)
        if (!snapshot) return { ok: false, refusal: 'schema-invalid' }
        const authorization = check(snapshot)
        if (!authorization.ok) return authorization
        const next = {
          verificationIds: new Set(history.verificationIds),
          claimDigests: new Map(history.claimDigests),
        }
        next.verificationIds.add(snapshot.verificationId)
        for (const c of snapshot.claims) next.claimDigests.set(c.claimId, contentDigest(c))
        const publication = plainSnapshot({
          verification: issued.get(snapshot.verificationId)!,
          claims: snapshot.claims, evidence: snapshot.evidence,
        })
        history = next
        return { ok: true, publication }
      } catch {
        return { ok: false, refusal: 'schema-invalid' }
      } finally {
        committing = false
      }
    },

    /** Detached, deeply frozen data; no mutable Map/Set or authoritative handle escapes. */
    history() {
      return plainSnapshot({
        verificationIds: [...history.verificationIds],
        claimDigests: [...history.claimDigests].map(([claimId, digest]) => ({ claimId, digest })),
      })
    },
  })
}

export type PublicationCoordinator = ReturnType<typeof createPublicationCoordinator>
