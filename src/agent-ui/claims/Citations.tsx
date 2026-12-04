import type { Claim } from '../../../shared/contracts'
import type { DossierContext } from './context'

/**
 * "Based on evidence 1, 3": each a button that moves focus to the item, so the
 * citation resolves visibly. An id that is not in the published evidence is
 * said to be missing, never shown.
 */
export function Citations({ claim, ctx }: { claim: Claim; ctx: DossierContext }) {
  const numbers = claim.evidenceIds.map((id) => ctx.evidence.get(id)?.number ?? null)
  const resolved = numbers.filter((n): n is number => n !== null)
  const missing = numbers.length - resolved.length
  return (
    <p className="m-0 mt-2 flex flex-wrap items-center gap-2 text-[0.88rem] text-muted">
      <span>Based on</span>
      {resolved.map((n) => (
        <button
          key={n}
          type="button"
          className="rounded-md border border-lines bg-surface px-2 py-0.5 text-ink underline-offset-2 hover:underline"
          onClick={() => ctx.onCite(n)}
        >
          evidence {n}
        </button>
      ))}
      {missing > 0 ? <span>(cited evidence not included, so this statement is not shown as checked)</span> : null}
    </p>
  )
}
