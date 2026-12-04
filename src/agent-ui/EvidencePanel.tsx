/**
 * The evidence behind the published claims, numbered so a claim's citation
 * ("evidence 2") resolves to a visible item. Each item is labelled by where it
 * came from (provenance.kind) and carries its caveats and any gap. Evidence is
 * shown as evidence: what was looked at, never what it means.
 *
 * Items are addressed by their number only; no evidence id reaches the DOM.
 */
import type { Evidence } from '../../shared/contracts'
import { evidenceAnchor } from './claims/context'
import { evidenceGap, LIMITATION_WORDS } from './claims/vocab'
import { EVIDENCE_WORDS, PROVENANCE_WORDS } from './words'

export function EvidencePanel({ evidence }: { evidence: readonly Evidence[] }) {
  const gaps = evidence
    .map((item, i) => ({ number: i + 1, gap: evidenceGap(item) }))
    .filter((g): g is { number: number; gap: string } => g.gap !== null)

  return (
    <section aria-labelledby="dossier-evidence-h" className="mt-5">
      <h3 id="dossier-evidence-h" className="m-0 text-[1.1rem]">
        The evidence behind these statements
      </h3>
      <p className="m-0 mt-1 text-[0.92rem] text-muted">
        This is what Donna looked at, labelled by where it came from. It is evidence, not a conclusion.
      </p>
      <ol className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
        {evidence.map((item, i) => {
          const gap = evidenceGap(item)
          return (
            <li
              key={item.evidenceId}
              id={evidenceAnchor(i + 1)}
              tabIndex={-1}
              className="rounded-xl border border-lines bg-surface px-4 py-3 text-[0.93rem]"
            >
              <p className="m-0">
                <strong>Evidence {i + 1}.</strong> <span className="font-semibold">[{PROVENANCE_WORDS[item.provenance.kind]}]</span>{' '}
                {EVIDENCE_WORDS[item.type]}
              </p>
              {gap ? (
                <p className="m-0 mt-1">
                  <strong>Gap:</strong> {gap}
                </p>
              ) : null}
              {item.limitations.length > 0 ? (
                <ul className="m-0 mt-1 list-disc pl-6 text-muted">
                  {item.limitations.map((code) => (
                    <li key={code}>{LIMITATION_WORDS[code]}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ol>
      {gaps.length > 0 ? (
        <div className="mt-3">
          <h4 className="m-0 text-[1rem]">Gaps in the evidence</h4>
          <ul className="m-0 mt-1 list-disc pl-6">
            {gaps.map((g) => (
              <li key={g.number}>
                Evidence {g.number}: {g.gap}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
