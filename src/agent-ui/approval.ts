/**
 * The one gate an explanation passes before it is shown (docs/AGENT_HANDOFF.md,
 * rendering rule 2), copied from the handoff exactly.
 *
 * The schema already refuses a published result that breaks this, so for a
 * parsed event it always succeeds. It stays so that a rendering path that ever
 * skips parsing fails closed. It never looks at `verification.semantic.status`:
 * a layer-wide pass says nothing about any one explanation.
 */
import { contentDigest, type Claim, type VerificationResult } from '../../shared/contracts'

export function approvedExplanation(claim: Claim, verification: VerificationResult): string | null {
  if (!claim.explanation) return null
  const digest = contentDigest(claim.explanation)
  const approved = verification.findings.some(
    (f) => f.layer === 'semantic' && f.claimId === claim.claimId && f.verdict === 'pass' && f.explanationDigest === digest,
  )
  return approved ? claim.explanation.text : null // plain text only
}
