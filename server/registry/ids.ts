/**
 * Identifiers the application issues.
 *
 * Evidence ids are minted here and nowhere else: never by a model, never by a
 * client, never copied from a request. A well-formed `ev_…` id proves nothing
 * on its own (AGENT_CONTRACTS.md §5, rule 1); what makes one trusted is that
 * the evidence ledger issued it, once, for one content.
 */
import { randomBytes } from 'node:crypto'

/** Where new evidence ids come from. Injectable so tests are reproducible. */
export interface IdSource {
  /** A fresh id of the form `ev_<6–64 of [A-Za-z0-9_-]>`. Uniqueness is still checked by the ledger. */
  evidenceId(): string
}

/** Production ids: 96 random bits, base64url (16 characters). */
export function randomIds(): IdSource {
  return Object.freeze({
    evidenceId: () => `ev_${randomBytes(12).toString('base64url')}`,
  })
}

/**
 * Deterministic ids for tests: `ev_<label><000001>`, counting up. Never used
 * in production; the ledger refuses a duplicate even if two sources collide.
 */
export function sequentialIds(label = 'seq'): IdSource {
  let n = 0
  return Object.freeze({
    evidenceId: () => `ev_${label}${String(++n).padStart(6, '0')}`,
  })
}
