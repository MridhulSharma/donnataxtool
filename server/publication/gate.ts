import {
  contentDigest, safeParseContract,
  type Evidence, type PublicationGate, type PublicationRefusal,
} from '../../shared/contracts'
import { candidateSnapshot } from './snapshot'

const refused = (refusal: PublicationRefusal) => ({ ok: false as const, refusal })
const sameIds = (a: readonly string[], b: readonly string[]) =>
  new Set(a).size === a.length && new Set(b).size === b.length &&
  a.length === b.length && a.every((id) => b.includes(id))

/** Dataset provenance occurs both at the top level and in lookup source outcomes. */
function synthetic(evidence: Evidence): boolean {
  const walk = (x: unknown): boolean => {
    if (!x || typeof x !== 'object') return false
    if ('source' in x && x.source === 'synthetic-fixture') return true
    return Object.values(x).some(walk)
  }
  return evidence.limitations.includes('synthetic-data') || walk(evidence)
}

/**
 * Pure check, NEVER a history commitment. `trusted` is application infrastructure,
 * not deserialized request data. Use the coordinator for atomic check-and-commit.
 */
export const publicationGate: PublicationGate = (input, trusted) => {
  try {
    const candidate = candidateSnapshot(input)
    if (!candidate) return refused('schema-invalid')
    const issued = trusted.issued.get(candidate.verificationId)
    if (!issued) return refused('unknown-verification')
    const parsed = safeParseContract('VerificationResult', issued)
    if (!parsed.ok) return refused('schema-invalid')
    const v = parsed.value
    if (v.verificationId !== candidate.verificationId) return refused('binding-mismatch')
    if (trusted.published.verificationIds.has(v.verificationId)) return refused('verification-already-published')
    if (v.status !== 'pass' || v.deterministic.status !== 'pass') return refused('binding-mismatch')
    if (!sameIds(candidate.claims.map((c) => c.claimId), v.claimIds) ||
        !sameIds(candidate.evidence.map((e) => e.evidenceId), v.binding.evidence.map((b) => b.evidenceId))) {
      return refused('binding-mismatch')
    }
    const evidence = new Map(candidate.evidence.map((e) => [e.evidenceId, e]))
    const boundClaims = new Map(v.binding.claims.map((b) => [b.claimId, b.digest]))
    const deterministic = new Map(v.findings.filter((f) => f.layer === 'deterministic').map((f) => [f.claimId, f]))
    const semantic = new Map(v.findings.filter((f) => f.layer === 'semantic').map((f) => [f.claimId, f]))
    const explained = candidate.claims.filter((c) => c.explanation !== undefined)
    if (semantic.size !== explained.length ||
        v.semantic.status !== (explained.length ? 'pass' : 'not-run')) return refused('binding-mismatch')

    for (const c of candidate.claims) {
      const digest = contentDigest(c)
      const old = trusted.published.claimDigests.get(c.claimId)
      if (old !== undefined && old !== digest) return refused('claim-id-reused')
      if (boundClaims.get(c.claimId) !== digest) return refused('binding-mismatch')
      const det = deterministic.get(c.claimId)
      if (!det || det.verdict !== 'pass' || !sameIds(det.evidenceIds, c.evidenceIds) ||
          c.evidenceIds.some((id) => !evidence.has(id))) return refused('binding-mismatch')
      const sem = semantic.get(c.claimId)
      if (c.explanation !== undefined) {
        if (!sem || sem.verdict !== 'pass' || sem.explanationDigest !== contentDigest(c.explanation) ||
            !sameIds(sem.evidenceIds, c.evidenceIds)) return refused('binding-mismatch')
      } else if (sem) return refused('binding-mismatch')
    }
    for (const b of v.binding.evidence) {
      const held = trusted.store.get(b.evidenceId)
      if (held === undefined) return refused('evidence-not-in-store')
      const stored = safeParseContract('Evidence', held)
      if (!stored.ok) return refused('schema-invalid')
      const e = stored.value
      if (e.evidenceId !== b.evidenceId || e.investigationId !== v.investigationId ||
          evidence.get(b.evidenceId)!.investigationId !== v.investigationId ||
          contentDigest(e) !== b.digest || contentDigest(evidence.get(b.evidenceId)) !== b.digest) {
        return refused('binding-mismatch')
      }
      if (trusted.production && synthetic(e)) return refused('synthetic-data-in-production')
    }
    return { ok: true }
  } catch {
    // Broken infrastructure or non-data input never means approval.
    return refused('schema-invalid')
  }
}
