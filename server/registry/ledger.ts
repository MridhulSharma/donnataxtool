/**
 * The trusted evidence store (A-05).
 *
 * Evidence enters the store in one way only: a tool call the registry ran
 * stages the items it produced, the registry checks the whole result, and the
 * batch is committed at once. Nothing else can add, change or remove an item.
 *
 *   - **Per investigation.** Each investigation has its own ledger. A read view
 *     is bound to one investigation and cannot see another's evidence.
 *   - **Application-issued ids.** Ids come from the ledger's `IdSource` through
 *     a staging, never from a model or a request. The ledger refuses an item
 *     whose id it did not mint for that staging.
 *   - **Once, for one content.** An id is issued once. Re-issuing it, with the
 *     same content or other content, is refused; nothing is ever overwritten.
 *   - **Immutable snapshots.** Each item is validated against the `Evidence`
 *     schema, copied, and deep-frozen. Readers get the frozen copy: changing
 *     the object an adapter built changes nothing in the store, and the copy
 *     handed out cannot be changed at all.
 *   - **Atomic.** A batch is checked in full before any of it is written. If
 *     one item fails, none is stored.
 *
 * The read view implements `TrustedEvidenceStore` from the shared contracts,
 * which is what C-02 and C-03 consume. Its `get` is an ordinary method on a
 * class: no accessor, no proxy, so the verifiers can read it without running
 * code they did not expect.
 */
import {
  safeParseContract,
  type Evidence,
  type InvestigationId,
  type ToolCallId,
  type TrustedEvidenceStore,
} from '../../shared/contracts'
import type { IdSource } from './ids'

/** Why the ledger refused a commit. Codes only; no item content travels with one. */
export type LedgerRefusal =
  | 'staging-spent'
  | 'investigation-mismatch'
  | 'id-not-minted'
  | 'id-already-issued'
  | 'duplicate-in-batch'
  | 'invalid-evidence'
  | 'unresolved-reference'

export class LedgerError extends Error {
  readonly refusal: LedgerRefusal
  /** Index of the offending item in the batch, when there is one. */
  readonly index: number | null
  constructor(refusal: LedgerRefusal, index: number | null = null) {
    super(`Evidence ledger refused the batch: ${refusal}${index === null ? '' : ` (item ${index})`}.`)
    this.name = 'LedgerError'
    this.refusal = refusal
    this.index = index
  }
}

/** Freeze an object graph made of plain JSON data. Returns the same graph. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
  }
  return value
}

/** A plain-data copy, frozen. Evidence is JSON by contract, so a JSON round trip is exact and drops nothing. */
function snapshot(item: Evidence): Evidence {
  return deepFreeze(JSON.parse(JSON.stringify(item)) as Evidence)
}

interface InvestigationLedger {
  readonly items: Map<string, Evidence>
  /** The tool call that issued each id, so evidence can be traced to the call that produced it. */
  readonly issuedBy: Map<string, string>
}

/**
 * A read-only view of one investigation's evidence. This is the
 * `TrustedEvidenceStore` the verifiers are given.
 */
export class EvidenceView implements TrustedEvidenceStore {
  readonly #ledger: InvestigationLedger
  readonly investigationId: InvestigationId

  constructor(ledger: InvestigationLedger, investigationId: InvestigationId) {
    this.#ledger = ledger
    this.investigationId = investigationId
    Object.freeze(this)
  }

  /** The frozen item with this id, if this investigation's ledger issued it. */
  get(evidenceId: Evidence['evidenceId']): Evidence | undefined {
    return typeof evidenceId === 'string' ? this.#ledger.items.get(evidenceId) : undefined
  }

  has(evidenceId: string): boolean {
    return this.#ledger.items.has(evidenceId)
  }

  /** The tool call that issued an item. */
  issuedBy(evidenceId: string): ToolCallId | undefined {
    return this.#ledger.issuedBy.get(evidenceId) as ToolCallId | undefined
  }

  /** Every item, in issue order. */
  list(): readonly Evidence[] {
    return Object.freeze([...this.#ledger.items.values()])
  }

  get size(): number {
    return this.#ledger.items.size
  }
}

/**
 * One tool call's right to add evidence. Ids come from here and nowhere else;
 * the batch is committed through the ledger, once.
 */
export class Staging {
  readonly investigationId: InvestigationId
  readonly toolCallId: ToolCallId
  readonly #minted = new Set<string>()
  readonly #mint: () => string
  #spent = false

  constructor(investigationId: InvestigationId, toolCallId: ToolCallId, mint: () => string) {
    this.investigationId = investigationId
    this.toolCallId = toolCallId
    this.#mint = mint
  }

  /** A fresh evidence id for an item this call will issue. */
  newId(): Evidence['evidenceId'] {
    if (this.#spent) throw new LedgerError('staging-spent')
    const id = this.#mint()
    this.#minted.add(id)
    return id as Evidence['evidenceId']
  }

  minted(id: string): boolean {
    return this.#minted.has(id)
  }

  get spent(): boolean {
    return this.#spent
  }

  /** @internal Called by the ledger when the batch is committed or abandoned. */
  spend(): void {
    this.#spent = true
  }
}

export class EvidenceLedger {
  readonly #ledgers = new Map<string, InvestigationLedger>()
  /** Every id ever minted, across investigations, so no id can be minted twice. */
  readonly #everMinted = new Set<string>()
  readonly #ids: IdSource

  constructor(ids: IdSource) {
    this.#ids = ids
  }

  #ledger(investigationId: string): InvestigationLedger {
    let ledger = this.#ledgers.get(investigationId)
    if (!ledger) {
      ledger = { items: new Map(), issuedBy: new Map() }
      this.#ledgers.set(investigationId, ledger)
    }
    return ledger
  }

  /** The read-only store for one investigation. */
  view(investigationId: InvestigationId): EvidenceView {
    return new EvidenceView(this.#ledger(investigationId), investigationId)
  }

  /** Begin staging the evidence of one tool call. */
  stage(investigationId: InvestigationId, toolCallId: ToolCallId): Staging {
    return new Staging(investigationId, toolCallId, () => this.#mintId())
  }

  #mintId(): string {
    // A random source will not collide in practice; a broken one must not be able to issue an id twice.
    for (let attempt = 0; attempt < 8; attempt++) {
      const id = this.#ids.evidenceId()
      if (/^ev_[A-Za-z0-9_-]{6,64}$/.test(id) && !this.#everMinted.has(id)) {
        this.#everMinted.add(id)
        return id
      }
    }
    throw new LedgerError('id-already-issued')
  }

  /**
   * Check a staged batch completely, then store all of it, or nothing.
   *
   * `references` are ids the call's result cites without issuing them (a
   * ranking's inputs, a document's selected evidence). Each must resolve in
   * this investigation's ledger or in the batch itself.
   */
  commit(staging: Staging, batch: readonly Evidence[], references: readonly string[] = []): readonly Evidence[] {
    if (staging.spent) throw new LedgerError('staging-spent')
    const ledger = this.#ledger(staging.investigationId)

    const ready: Evidence[] = []
    const inBatch = new Set<string>()
    batch.forEach((item, index) => {
      const parsed = safeParseContract('Evidence', item)
      if (!parsed.ok) throw new LedgerError('invalid-evidence', index)
      const value = parsed.value
      if (value.investigationId !== staging.investigationId) throw new LedgerError('investigation-mismatch', index)
      if (!staging.minted(value.evidenceId)) throw new LedgerError('id-not-minted', index)
      if (ledger.items.has(value.evidenceId)) throw new LedgerError('id-already-issued', index)
      if (inBatch.has(value.evidenceId)) throw new LedgerError('duplicate-in-batch', index)
      inBatch.add(value.evidenceId)
      ready.push(snapshot(value))
    })

    const cited = new Set<string>(references)
    for (const item of ready) {
      if (item.provenance.kind === 'deterministic-calculation') for (const id of item.provenance.inputs) cited.add(id)
    }
    for (const id of cited) {
      if (!inBatch.has(id) && !ledger.items.has(id)) throw new LedgerError('unresolved-reference')
    }

    // Everything checked: write it all. Nothing above has touched the ledger.
    staging.spend()
    for (const item of ready) {
      ledger.items.set(item.evidenceId, item)
      ledger.issuedBy.set(item.evidenceId, staging.toolCallId)
    }
    return Object.freeze(ready)
  }

  /** Give up a staging without storing anything. Its ids are never issued. */
  abandon(staging: Staging): void {
    staging.spend()
  }
}
