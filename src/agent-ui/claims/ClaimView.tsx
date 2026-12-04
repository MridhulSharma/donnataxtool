/**
 * One published claim: its renderer, the explanation only if approval.ts
 * approves that exact text, and the evidence it cites.
 *
 * A claim whose type has no renderer (reachable only by skipping the
 * contract parser) renders nothing at all: never a blank row, never the raw
 * object.
 */
import type { ComponentType } from 'react'
import type { Claim, VerificationResult } from '../../../shared/contracts'
import { approvedExplanation } from '../approval'
import { Citations } from './Citations'
import type { ClaimProps, DossierContext } from './context'
import { CLAIM_RENDERERS } from './registry'

export function ClaimView({
  claim,
  verification,
  ctx,
}: {
  claim: Claim
  verification: VerificationResult | null
  ctx: DossierContext
}) {
  const Render = (CLAIM_RENDERERS as Partial<Record<string, ComponentType<ClaimProps<Claim['type']>>>>)[claim.type]
  if (!Render) return null
  const explanation = verification ? approvedExplanation(claim, verification) : null
  return (
    <li className="rounded-xl border border-lines bg-paper px-4 py-3 text-[0.95rem]" data-claim-type={claim.type}>
      <Render claim={claim as never} ctx={ctx} />
      {explanation !== null ? (
        <p className="m-0 mt-2 border-l-4 border-lines pl-3" data-explanation="">
          <span className="font-semibold">Donna’s explanation, checked against the evidence: </span>
          {explanation}
        </p>
      ) : null}
      <Citations claim={claim} ctx={ctx} />
    </li>
  )
}
