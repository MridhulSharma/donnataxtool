/**
 * One published claim: its renderer, the explanation only if approval.ts
 * approves that exact text, and the evidence it cites.
 *
 * A position or a difference above the range is shown only beside the
 * estimated range it is measured against (rangeFor). Without that range the
 * verdict, and any explanation of it, is withheld.
 *
 * A claim whose type has no renderer (reachable only by skipping the
 * contract parser) renders nothing at all: never a blank row, never the raw
 * object.
 */
import type { ComponentType } from 'react'
import type { Claim, VerificationResult } from '../../../shared/contracts'
import { approvedExplanation } from '../approval'
import { Citations } from './Citations'
import { rangeFor, type ClaimProps, type DossierContext } from './context'
import { CLAIM_RENDERERS } from './registry'
import { ComparisonWithheld } from './values'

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
  const withheld =
    (claim.type === 'assessment-position' || claim.type === 'difference-above-range') && rangeFor(claim, ctx) === null
  const explanation = verification && !withheld ? approvedExplanation(claim, verification) : null
  return (
    <li
      className="rounded-xl border border-lines bg-paper px-4 py-3 text-[0.95rem]"
      data-claim-type={claim.type}
      data-verdict={withheld ? 'withheld' : undefined}
    >
      {withheld ? <ComparisonWithheld fiscalYear={claim.fiscalYear} /> : <Render claim={claim as never} ctx={ctx} />}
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
