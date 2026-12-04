/**
 * The synthetic-demo boundary: what may be sent to the external provider.
 *
 * Assisted mode is synthetic-demo-only. Real homeowner data must not leave
 * the server, so before any paid call the provider checks what it is about to
 * send, not what the caller says it is:
 *
 *   - the case's dataset must be a `synthetic-fixture` (a case with no dataset
 *     yet has nothing proving it synthetic, so it is refused);
 *   - every dataset reference anywhere in the case or the evidence must be a
 *     `synthetic-fixture`: a local-extract or CKAN record anywhere refuses the
 *     whole call;
 *   - the transcript is checked as strictly as the current context: every
 *     earlier tool result must be a contract-valid result of this
 *     investigation, and no earlier decision, replayed turn or tool result may
 *     carry a dataset reference that is not synthetic. The current case's label
 *     does not vouch for history;
 *   - homeowner free text is refused outright. Typed statements about a
 *     synthetic parcel are synthetic by construction; free text can carry
 *     anything (a name, an address, a phone number).
 *
 * A refusal happens before reservation, so it costs nothing.
 */
import { safeParseContract, type CaseState, type Evidence } from '../../shared/contracts'
import type { ModelMessage } from '../agent/interfaces'

/** Does `value` contain a dataset reference that is not synthetic? Walks plain data only. */
function containsRealDataset(value: unknown): boolean {
  const pending: unknown[] = [value]
  const seen = new Set<object>()
  let visited = 0
  while (pending.length) {
    const next = pending.pop()
    if (!next || typeof next !== 'object' || seen.has(next)) continue
    if (++visited > 100_000) return true // too large to prove synthetic
    seen.add(next)
    const o = next as Record<string, unknown>
    // A DatasetRef is the only shape with both a `source` and a `datasetVersion`.
    if (Object.hasOwn(o, 'datasetVersion') && Object.hasOwn(o, 'source') && o.source !== 'synthetic-fixture') return true
    for (const child of Object.values(o)) pending.push(child)
  }
  return false
}

export type PrivacyRefusal = 'not-synthetic' | 'homeowner-free-text'

/** Check a generation request's context. Null when it may be sent. */
export function checkGenerationContext(caseState: CaseState, evidence: readonly Evidence[]): PrivacyRefusal | null {
  if (caseState.dataset === null || caseState.dataset.source !== 'synthetic-fixture') return 'not-synthetic'
  if (containsRealDataset(caseState) || containsRealDataset(evidence)) return 'not-synthetic'
  return null
}

/**
 * Check one earlier transcript message, and the content it will be replayed as.
 * Null when it may be sent. A tool outcome must be a refusal (only its code is
 * sent) or a contract-valid result of this session and investigation.
 */
export function checkTranscriptMessage(message: ModelMessage, caseState: CaseState, replayed: readonly unknown[] | null): PrivacyRefusal | null {
  if (message.role === 'assistant') {
    return containsRealDataset(message.decision) || (replayed !== null && containsRealDataset(replayed)) ? 'not-synthetic' : null
  }
  if (message.role !== 'tool') return 'homeowner-free-text'
  const outcome = message.outcome as { kind?: unknown; result?: unknown }
  if (outcome?.kind === 'refused') return null
  if (outcome?.kind !== 'result') return 'not-synthetic'
  const parsed = safeParseContract('ToolResult', outcome.result)
  if (!parsed.ok || parsed.value.sessionId !== caseState.sessionId || parsed.value.investigationId !== caseState.investigationId) return 'not-synthetic'
  return containsRealDataset(outcome) ? 'not-synthetic' : null
}

/** Check what a semantic review would send: only synthetic evidence, about a parcel already proven synthetic. */
export function checkCriticRequests(
  requests: readonly { evidence: readonly unknown[]; context: { parcelId: string | null } }[],
  syntheticParcels: ReadonlySet<string>,
): PrivacyRefusal | null {
  if (syntheticParcels.size === 0) return 'not-synthetic'
  for (const r of requests) {
    if (r.context.parcelId !== null && !syntheticParcels.has(r.context.parcelId)) return 'not-synthetic'
    // The whole request, not only its evidence: claim and context are model-bound too.
    if (containsRealDataset(r)) return 'not-synthetic'
  }
  return null
}
