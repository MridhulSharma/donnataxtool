/**
 * What a claim renderer may read besides its own claim: the case's date, any
 * bill facts the homeowner gave, and the published evidence, numbered in the
 * order it is shown. Nothing here carries an id into the DOM: evidence is
 * referred to by its number.
 */
import type { Claim, ClaimType, Evidence } from '../../../shared/contracts'
import type { ActualBillFacts, CalendarDay } from '../../lib/deadline'

export interface DossierContext {
  /** The case's "today" (investigation-started asOf), a Boston calendar day. Null if unknown. */
  asOf: CalendarDay | null
  /** Facts from the homeowner's actual bill, when known. Empty means none. */
  bill: ActualBillFacts
  /** Published evidence by id, with the number it is shown under. */
  evidence: ReadonlyMap<string, { item: Evidence; number: number }>
  /** Moves focus to the evidence item with this number. */
  onCite: (number: number) => void
  /** Starts the same check again; offered where a search could not establish anything. */
  onRetry?: () => void
}

export type ClaimOf<T extends ClaimType> = Extract<Claim, { type: T }>
export interface ClaimProps<T extends ClaimType> {
  claim: ClaimOf<T>
  ctx: DossierContext
}

/** The first cited evidence item of a given type, or null. */
export function citedOfType<T extends Evidence['type']>(
  claim: Claim,
  ctx: DossierContext,
  type: T,
): Extract<Evidence, { type: T }> | null {
  for (const id of claim.evidenceIds) {
    const found = ctx.evidence.get(id)?.item
    if (found && found.type === type) return found as Extract<Evidence, { type: T }>
  }
  return null
}

/** The DOM id of evidence item n: its number, never its evidence id. */
export const evidenceAnchor = (n: number) => `dossier-evidence-${n}`
