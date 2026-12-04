/**
 * Address matching for lookupParcel, by whole tokens.
 *
 * The browser's searchLocal is a substring match: "3 westford st" also finds
 * "13 …" and "23 …", and "59 Brighton Avenue" finds nothing, because the
 * records say "AV" (docs/LEVEL_DONNA_AUDIT.md §6). Here both sides are
 * normalised the same way (case, punctuation, street suffixes, unit words)
 * and every token of the query must appear as a whole token of the address.
 * A result is only ever a candidate: the homeowner confirms the parcel.
 */

/** Street suffixes, spelled out or abbreviated, onto the form the assessing records use. */
const SUFFIX: Readonly<Record<string, string>> = Object.freeze({
  STREET: 'ST',
  STR: 'ST',
  AVENUE: 'AV',
  AVE: 'AV',
  AVN: 'AV',
  ROAD: 'RD',
  TERRACE: 'TE',
  TER: 'TE',
  TERR: 'TE',
  PLACE: 'PL',
  WAY: 'WY',
  COURT: 'CT',
  DRIVE: 'DR',
  LANE: 'LA',
  LN: 'LA',
  BOULEVARD: 'BL',
  BLVD: 'BL',
  PARKWAY: 'PW',
  PKWY: 'PW',
  SQUARE: 'SQ',
  CIRCLE: 'CI',
  CIR: 'CI',
  HIGHWAY: 'HW',
  HWY: 'HW',
  PARK: 'PK',
  ROW: 'RO',
})

/** Words that introduce a unit and carry no meaning of their own. */
const FILLER = new Set(['UNIT', 'APT', 'APARTMENT', 'NO', 'NUMBER', 'STE', 'SUITE'])

/** The tokens of an address or a query, normalised. */
export function addressTokens(raw: string): string[] {
  return raw
    .toUpperCase()
    .replace(/[.,'#/]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && t !== '-' && !FILLER.has(t))
    .map((t) => SUFFIX[t] ?? t)
}

/** True when every token of the query is a whole token of the address. */
export function addressMatches(queryTokens: readonly string[], address: string): boolean {
  if (queryTokens.length === 0) return false
  const tokens = new Set(addressTokens(address))
  return queryTokens.every((t) => tokens.has(t))
}

/** Candidates whose address matches, the house number first, then in reading order. */
export function matchAddresses<T extends { pid: string; addr: string }>(query: string, records: readonly T[]): T[] {
  const q = addressTokens(query)
  const hits = records.filter((r) => addressMatches(q, r.addr))
  const first = q[0]
  const leads = (r: T) => (addressTokens(r.addr)[0] === first ? 0 : 1)
  return hits.sort((a, b) => leads(a) - leads(b) || a.addr.localeCompare(b.addr, 'en', { numeric: true }) || a.pid.localeCompare(b.pid))
}
