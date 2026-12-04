/**
 * The published result: the verified statements, then the evidence they rest
 * on. A partial result says plainly that only the statements shown are
 * verified and how many are still being checked.
 *
 * Statements are worded from typed fields by ../claims; explanations appear
 * only through ../approval.ts. The review path stays on this screen, and the
 * page around it keeps the disclaimer.
 */
import { useMemo } from 'react'
import type { Evidence } from '../../../shared/contracts'
import { Note, btnSecondary } from '../../components/ui'
import { parseISO } from '../../lib/deadline'
import { ClaimView } from '../claims/ClaimView'
import { evidenceAnchor, type DossierContext } from '../claims/context'
import { EvidencePanel } from '../EvidencePanel'
import { statementsAre } from '../progress'
import type { PublishedResult } from '../types'

export function Dossier({
  result,
  asOf,
  onRetry,
}: {
  result: PublishedResult
  /** The case's asOf from investigation-started (YYYY-MM-DD), or null. */
  asOf: string | null
  onRetry?: () => void
}) {
  const ctx = useMemo<DossierContext>(() => {
    const evidence = new Map<string, { item: Evidence; number: number }>()
    result.evidence.forEach((item, i) => evidence.set(item.evidenceId, { item, number: i + 1 }))
    return {
      asOf: asOf ? parseISO(asOf) : null,
      bill: {},
      claims: result.claims,
      evidence,
      onCite: (n) => document.getElementById(evidenceAnchor(n))?.focus(),
      onRetry,
    }
  }, [result, asOf, onRetry])

  const withheld = result.kind === 'partial' ? result.incomplete.withheldClaimCount : 0

  return (
    <section
      aria-labelledby="dossier-h"
      className="rounded-card border border-lines bg-surface p-5 shadow-card sm:p-6"
      data-testid="dossier"
    >
      <h2 id="dossier-h" className="m-0 text-[1.3rem]">
        What Donna found
      </h2>
      <div aria-live="polite">
        <p className="m-0 mt-2">
          {result.kind === 'verified'
            ? 'Each statement below was checked against the evidence it cites.'
            : 'Only the statements shown are verified.'}{' '}
          {withheld > 0 ? `${statementsAre(withheld)} still being checked and ${withheld === 1 ? 'is' : 'are'} not shown.` : ''}
        </p>
        {result.claims.length > 0 ? (
          <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0" aria-label="Checked statements">
            {result.claims.map((claim) => (
              <ClaimView key={claim.claimId} claim={claim} verification={result.verification} ctx={ctx} />
            ))}
          </ul>
        ) : (
          <p className="m-0 mt-3">No statement has been checked yet.</p>
        )}
      </div>

      {result.evidence.length > 0 ? <EvidencePanel evidence={result.evidence} /> : null}

      <Note tone="neutral" title="Have someone review this before you file" className="mt-5">
        <p className="m-0">
          Donna gives legal information, not legal advice, and files nothing. You make and sign every decision. A navigator or
          clinic can check this with you.
        </p>
        <p className="m-0 mt-3">
          <a href="#/review" className={btnSecondary}>
            See what a reviewer sees
          </a>
        </p>
      </Note>
    </section>
  )
}
