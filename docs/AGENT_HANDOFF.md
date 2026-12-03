# Agent contracts handoff (A-01)

Contract version **`0.2`**. Contracts: `shared/contracts/`. Fixtures:
`shared/fixtures/`. Full reference: [AGENT_CONTRACTS.md](AGENT_CONTRACTS.md).
Tool-by-tool mapping: [AGENT_TOOL_MAPPING.md](AGENT_TOOL_MAPPING.md).

**0.2 replaces the audited draft 0.1**, which was never published; `0.1` messages
are refused. In short:

- the parsers never throw and never echo input;
- a publication must carry unique ids, exactly the verified claims, unchanged
  content (checked by digest), and an individual semantic approval for every
  explanation;
- negative outcomes (not found, year not held, source unreachable, too few sales,
  no filing date) are evidence that claims cite;
- comparable minimums are pinned: 3 for sales, 5 for equity.

Details: AGENT_CONTRACTS.md §2, "Changes in 0.2".

There is no path alias. Import relatively, from wherever your file is. Every
TypeScript block below compiles as it stands (`shared/tests/doc-examples.test.ts`
checks them); adjust only the relative path.

```ts
// from src/consoles/Something.tsx
import { parseContractJson, type AgentEvent } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'

export const first: AgentEvent = loadFixture('f16-full-stream-above-range', 'AgentEventStream')[0]
export const check = (text: string) => parseContractJson('AgentEvent', text)
```

Both import cleanly under `tsconfig.app.json` as it stands; no config change is needed.

## Fixtures (all synthetic)

Every fixture is invented:

- parcel ids checked not to match any record in `parcels.json` (a test enforces it);
- a dataset whose source is `synthetic-fixture`;
- the `synthetic-data` limitation on every evidence item.

Legal figures in them (deadlines, fee, timeline) come from the real `deadline.ts`
and `legal.ts`, and are re-checked by `shared/tests/alignment.test.ts`.

The case date throughout is **2026-12-02**, on which FY2026 is *historical* (its
deadline was 2026-02-02). The exception is `f11c`, a later session on 2027-01-21.

An evidence id means the same content in every fixture that carries it, and every
reference resolves, except the deliberately fabricated one in `f12a`. A test
enforces both.

| File | Contract | Scenario |
| --- | --- | --- |
| `f00-client-start-request` | ClientRequest | browser starts an investigation (leading-zero parcel id) |
| `f01-lookup-success` | ToolResult | single local match + lookup outcome + history + permits (permit text is a prompt-injection probe) |
| `f02-valuation-above-range` | ToolResult | assessed $1,150,000, range $900,000–$1,000,000 → above by $150,000 |
| `f03-valuation-within-range` | ToolResult | within range |
| `f04-valuation-below-range` | ToolResult | below range |
| `f05a-valuation-insufficient-sales` | ToolResult | 2 sales found, 3 needed: abstains, citing f05b |
| `f05b-valuation-abstention-evidence` | Evidence | the abstention record (counts only) |
| `f06-year-mismatch` | ToolResult | FY2027 asked, FY2026 held by both sources; cites f06b |
| `f06b-year-mismatch-outcome` | Evidence | outcome: `requested-year-unavailable` |
| `f06c-source-year-unavailable-lookup` | ToolResult | FY2027 asked: not in the local extract, found citywide (no sales) |
| `f07a-parcel-not-found` (+ `-request`, `-outcome`) | ToolResult / ToolCallRequest / Evidence | absent locally **and** citywide: `absent-from-authoritative-source` |
| `f07b-citywide-lookup` | ToolResult | absent locally, found citywide, no sales |
| `f07c-sales-unavailable` | ToolResult | no sales coverage for that ZIP |
| `f07e-citywide-unreachable` (+ `-outcome`) | ToolResult / Evidence | absent locally, citywide unreachable: `absence-not-established`, **not** a not-found |
| `f08-record-discrepancy` | ToolResult | jump, area outlier, no residential exemption |
| `f09a-case-state-conflict` | CaseState | homeowner says 1,100 sq ft, record says 2,800 |
| `f09b-partial-result-conflict` | AgentEvent | both figures stated, each attributed; one claim withheld |
| `f10-exemption-lead` | ToolResult | residential exemption missing: a lead, not eligibility; reads f10b |
| `f10b-owner-occupied-statement` | Evidence | the homeowner says they live there (unverified) |
| `f11a-timeline-needs-filing-date` | ToolResult | no filing date → no dates; cites f11d |
| `f11b-next-filing-deadline` | ToolResult | 2027-02-01, which is the **FY2027** deadline |
| `f11c-timeline-from-filing-date` | ToolResult | filed 2027-01-20 → deemed denied 2027-04-20 → ATB by 2027-07-20 |
| `f11d-timeline-awaiting-filing-date` | Evidence | the timeline abstention record |
| `f12a-rejected-claims` | Claim (many) | overstated, wrong year, fabricated evidence + $65 fee, legal advice |
| `f12b-verification-rejection` | VerificationResult | the rejection of f12a |
| `f13-clarification-event` | AgentEvent | choose between two parcels |
| `f14-verified-result-event` | AgentEvent | the publishable result for f02, with one approved explanation |
| `f15-tool-failure-stream` | AgentEventStream | tool error → investigation failed |
| `f16-full-stream-above-range` | AgentEventStream | the whole investigation, in order |
| `f17a-not-found-verified-result` | AgentEvent | a supported "not found", published |
| `f17b-unsupported-not-found-claim` | Claim | "not found" resting on f07e's unestablished absence |
| `f17c-not-found-rejection` | VerificationResult | C-02 rejects f17b: `unsupported-conclusion` |
| `f18-insufficient-sales-verified-result` | AgentEvent | "too few sales to estimate", published |
| `f19-year-search-unresolved` (+ `b` outcome, `c` published) | ToolResult / Evidence / AgentEvent | FY2027 asked: not in the local extract, citywide unreachable → `absence-not-established`, published as unresolved |

```ts
import { FIXTURES, loadFixture, loadFixtureMany } from '../../shared/fixtures'

const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream') // AgentEvent[], validated, typed
const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')               // Claim[]
FIXTURES.forEach((f) => console.log(f.fixture.id, f.fixture.contract, f.fixture.description))
console.log(stream.length, claims.length)
```

`loadFixture` throws if a fixture no longer matches its contract, so a contract
change that breaks your mock shows up at once.

---

## For Mridhul (frontend and product integration)

### Exact imports

```ts
import {
  parseContractJson,     // (name, jsonText) → ParseResult: version + size + schema
  safeParseContract,     // (name, value)    → ParseResult
  contentDigest,         // to pick out the semantic finding for an explanation
  AgentEventStream,
  TERMINAL_EVENTS,
  type AgentEvent,
  type Claim,
  type Evidence,
  type ClientRequest,
  type ApiErrorResponse,
  type ParseResult,
} from '../../shared/contracts'
```

### Receiving events

Use `parseContractJson` on the text you receive. It is the only path that caps the
total size, and it never throws.

```ts
import { parseContractJson, type AgentEvent } from '../../shared/contracts'

export function onMessage(text: string, expectedSequence: number): AgentEvent | null {
  const parsed = parseContractJson('AgentEvent', text)
  if (!parsed.ok) {
    // parsed.code: 'unsupported-contract-version' | 'invalid-schema' | 'invalid-json' | 'payload-too-large'
    // Show a generic error; never render parsed.issues to the homeowner.
    return null
  }
  if (parsed.value.sequence !== expectedSequence) return null // gap or repeat: stop and resynchronise
  return parsed.value
}
```

### Building against fixtures with no backend

```ts
import type { AgentEvent } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'

export function replay(onEvent: (e: AgentEvent) => void, id = 'f16-full-stream-above-range') {
  const events = loadFixture(id, 'AgentEventStream')
  events.forEach((event, i) => setTimeout(() => onEvent(event), 400 * i))
}

export function single(id: string): AgentEvent {
  return loadFixture(id, 'AgentEvent')
}
// Streams: 'f16-full-stream-above-range', 'f15-tool-failure-stream' (failure).
// Single events: 'f13-clarification-event', 'f09b-partial-result-conflict',
// 'f14-verified-result-event', 'f17a-not-found-verified-result',
// 'f18-insufficient-sales-verified-result'.
```

### Sending requests

Branded fields (`ParcelId`, `SessionId`, …) are plain strings at run time, but the
compiler accepts them only once validated. Build the request as plain data, let
`safeParseContract` produce the typed value, and send `parsed.value`.

```ts
import { safeParseContract, type ClientRequest } from '../../shared/contracts'

export function startRequest(parcelId: string, message: string | null): ClientRequest | null {
  const parsed = safeParseContract('ClientRequest', {
    contractVersion: '0.2',
    type: 'start-investigation',
    sessionId: null,
    requestedFiscalYear: 2026,
    parcelQuery: { by: 'parcel-id', parcelId }, // a string; never Number(): '0109990000' keeps its zero
    message,
  })
  // Not ok means the backend would refuse it too: show "check the parcel id", not the issues.
  return parsed.ok ? parsed.value : null
}

export const body = (request: ClientRequest) => JSON.stringify(request)
```

Ask the homeowner not to type names, phone numbers or account details in the
message box. The field is bounded at 2,000 characters.

### What is safe to display

| Event | Display | Notes |
| --- | --- | --- |
| `investigation-started` | yes | show the fiscal year and `analysisMode`; in `historical` say the filing window for that year has closed |
| `tool-started` / `tool-completed` | yes, as progress | word it from `tool` and `outcome` codes yourself; never show ids |
| `clarification-required` | yes, as a question | word it from `question.kind`; show `candidates` for parcel questions; send `answer-clarification` |
| `evidence-collected` | yes, as evidence | label by `provenance.kind` (public record / Donna's calculation / you told us / law / search result); **not** as conclusions |
| `verification-started` | yes, as progress | — |
| `partial-result` | yes | only the claims it carries are verified; say that `withheldClaimCount` items are still being checked |
| `verified-result` | yes | the publishable result |
| `investigation-failed` | yes, generic | map `error.code` to plain words; offer retry if `retryable` |
| `investigation-cancelled` | yes | — |

Rendering rules:

1. **Figures and dates come from typed fields**, formatted through `src/lib/format.ts`.
   Never lift a number or date out of an `explanation`.
2. **Show a claim's `explanation` only with its own approval.** That means a
   semantic finding with:
   - the same `claimId`;
   - `verdict: 'pass'`;
   - an `explanationDigest` equal to `contentDigest(claim.explanation)`.

   The schema already refuses a `verified-result` or `partial-result` that breaks
   this, so for a parsed event the check below always succeeds. Keep it anyway, so
   a rendering path that skips parsing fails closed. **Never** decide from
   `verification.semantic.status`: a layer-wide `pass` says nothing about any one
   explanation.

   ```ts
   import { contentDigest, type Claim, type VerificationResult } from '../../shared/contracts'

   export function approvedExplanation(claim: Claim, verification: VerificationResult): string | null {
     if (!claim.explanation) return null
     const digest = contentDigest(claim.explanation)
     const approved = verification.findings.some(
       (f) => f.layer === 'semantic' && f.claimId === claim.claimId && f.verdict === 'pass' && f.explanationDigest === digest,
     )
     return approved ? claim.explanation.text : null // plain text only
   }
   ```
3. **Every assessed value shows its fiscal year and January 1** (`fiscalYear`,
   `valuationDate` on the claim).
4. **Estimates show range, comparable count, confidence and the word "estimate"**
   (`estimated-value-range` carries all four). Call an assessment high only when
   `assessment-position` is `above-range`.
5. **`UntrustedText` renders as plain text**, never as HTML or markdown.
6. **`homeowner-statement` claims are labelled "you told us"**, not stated as fact.
7. **Dates are Boston dates** (`timeZone: 'America/New_York'`); never convert them to
   the reader's zone.
8. **Say exactly what a lookup established** (`parcel-lookup-outcome` claim):

   | `conclusion` | Say |
   | --- | --- |
   | `absent-from-authoritative-source` | "This parcel is not in the City of Boston's assessment records for FY…" |
   | `requested-year-unavailable` | "FY… is not available from the sources Donna examined (the Allston records and the City's assessment records)." You may add the years they do hold, from `availableFiscalYears`. |
   | `absence-not-established` | "Donna could not confirm records for this parcel and fiscal year from the sources examined." Offer a retry. Never "not found". |

   For one source's own result (evidence `sources[]`), when you show it:
   "The requested fiscal year is not available from this source."

   **Never say a year's records "have not been published" or "are not released
   yet".** What a source holds says nothing about what the City has published,
   and no conclusion establishes it.

   An `insufficient-evidence` claim says what is missing and gives the counts
   (`found` of `needed`), never an estimate.
9. Keep the disclaimer and the navigator path (`#/review`) on every result screen.
10. Anything with `synthetic-data` must never appear in production. Show a visible
    "sample data" banner while you are on fixtures.

### Error examples

```json
{ "contractVersion": "0.2", "type": "error", "investigationId": null,
  "error": { "code": "payload-too-large", "retryable": false } }
```

An `investigation-failed` event (excerpt; the full event is `f15-tool-failure-stream[3]`):

```json
{ "type": "investigation-failed", "error": { "code": "source-unavailable", "retryable": true } }
```

---

## For Rabia (verification, critic, evaluations)

### Exact imports

```ts
import {
  // parse
  safeParseContract, parseContractJson, CONTRACT_SCHEMAS, type ContractName, type ParseResult, type ValidationIssue,
  // schemas (each is also its type)
  CaseState, Evidence, Claim, ToolCallRequest, ToolResult, VerificationResult, AgentEvent, AgentEventStream,
  ClientRequest, ApiErrorResponse, ClaimFinding, VerificationBinding,
  // vocabularies
  ToolName, RejectionReason, ErrorCode, LegalSourceId, Limitation, RecordCheckId, ExemptionLeadId, CalculationId,
  LookupConclusion, deriveLookupConclusion,
  // primitives
  ParcelId, FiscalYear, CalendarDate, EvidenceId, ClaimId, LIMITS, CONTRACT_VERSION, SUPPORTED_CONTRACT_VERSIONS,
  SALES_MINIMUM_COMPARABLES, EQUITY_MINIMUM_COMPARABLES,
  // binding
  contentDigest, canonicalJson, DIGEST_METHOD, Sha256Hex,
  // seams for C-02 / C-03 / A-08
  type TrustedEvidenceStore, type DeterministicVerifier, type SemanticCritic, type SemanticReview, type PublicationGate,
} from '../shared/contracts'
```

### Validator signatures

```ts
import type { ContractName, ContractOf, ParseResult } from '../shared/contracts'

export declare function safeParseContract<N extends ContractName>(name: N, input: unknown): ParseResult<ContractOf<N>>
export declare function parseContractJson<N extends ContractName>(name: N, text: string, maxBytes?: number): ParseResult<ContractOf<N>>

// ParseResult<T> =
//   | { ok: true; value: T }
//   | { ok: false; code: 'unsupported-contract-version' | 'invalid-schema' | 'invalid-json' | 'payload-too-large';
//       issues: { path: string; code: string; message: string }[] }   // at most 20; never echo input
//
// ContractName: 'CaseState' | 'ToolCallRequest' | 'ToolResult' | 'VerificationResult' | 'AgentEvent'
//             | 'AgentEventStream' | 'ClientRequest' | 'ApiErrorResponse' | 'Evidence' | 'Claim'
//
// Each schema also works directly (zod): Claim.safeParse(x), ToolName.options, RejectionReason.options.
// Prefer the two functions: only they refuse accessors and non-plain input, redact issues and never throw.
```

### The seam C-02 implements

```ts
import type { CaseState, Claim, Evidence, EvidenceId, VerificationResult } from '../shared/contracts'

export interface TrustedEvidenceStore { get(evidenceId: EvidenceId): Evidence | undefined }

export type DeterministicVerifier = (input: {
  claims: readonly Claim[]
  store: TrustedEvidenceStore
  caseState: CaseState
}) => VerificationResult
```

### The seam C-03 implements (agreed for C-03)

```ts
import type { Claim, ClaimFinding, VerificationResult } from '../shared/contracts'

export interface SemanticReview { criticVersion: string; findings: ClaimFinding[] }

export type SemanticCritic = (input: {
  claims: readonly Claim[]
  deterministicResult: VerificationResult
}) => SemanticReview
```

One semantic finding per claim with an `explanation`, naming it by
`explanationDigest`. `server/verification/semantic.ts` merges the review into
C-02's result; `createVerifier` runs both layers behind one call.

A `VerificationResult` you produce must parse. The rules carried over from 0.1:

- a semantic pass never overrides a deterministic rejection;
- every claim has one deterministic finding;
- layer statuses summarise their findings.

0.2 adds these:

- **`binding`**: `contentDigest(claim)` for every submitted claim, and
  `contentDigest(evidence)` for every evidence item you resolved from the store and
  consulted (every id in a finding's `evidenceIds` must be in it). Compute the
  digests yourself over what you checked; never copy one from the input.
- **`explanationDigest`**: `null` on deterministic findings; on a semantic finding,
  `contentDigest(claim.explanation)` of the exact explanation the critic read.
- **Semantic layer**: `not-run` (and `criticVersion: null`) only when no claim has
  an explanation; when the critic runs, one finding per explained claim and a
  non-null `criticVersion`.

```ts
import { contentDigest, type Claim, type Evidence, type VerificationBinding } from '../shared/contracts'

export function bindingFor(claims: readonly Claim[], consulted: readonly Evidence[]): VerificationBinding {
  return {
    method: 'rfc8785-sha256',
    claims: claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) })),
    evidence: consulted.map((e) => ({ evidenceId: e.evidenceId, digest: contentDigest(e) })),
  }
}
```

### Negative outcomes: C-02 examples

Every "cannot" claim cites evidence, and C-02 checks the pairing:

| Claim | Must cite | Pass when | Reject with |
| --- | --- | --- | --- |
| `parcel-lookup-outcome`, `absent-from-authoritative-source` | `parcel-lookup-outcome` evidence | evidence `conclusion` is the same, and parcel and year match | `unsupported-conclusion` if the evidence concluded `absence-not-established` (f17b → f17c); `wrong-parcel` / `wrong-fiscal-year` on mismatch |
| `parcel-lookup-outcome`, `requested-year-unavailable` | the same | conclusions equal and `availableFiscalYears` equal | `mismatched-value` if the years differ |
| `parcel-lookup-outcome`, `absence-not-established` | the same | conclusions equal (f19c) | `unsupported-conclusion` |

The conclusion a claim may state is never stronger than its outcome's. In
particular, `requested-year-unavailable` needs an outcome in which **both** the
local extract and the citywide records were reached and lack the year. An outcome
where one source lacks the year and the other was not searched, was disabled, was
unreachable or was searched incompletely concludes `absence-not-established`
(f19b). A claim of `requested-year-unavailable` citing it is `unsupported-conclusion`.
Prose saying a year "has not been published" is a semantic `unsupported-conclusion`
whatever the outcome says.
| `insufficient-evidence`, `sales-valuation` | `sales-valuation` `insufficient-sales` (f05b, published in f18), or a no-sales `property-record` | `found`/`needed` equal the record's `found`/`minimumRequired` (both null for a no-sales record) | `mismatched-value`; `insufficient-evidence` if the cited valuation was `valued` |
| `insufficient-evidence`, `equity-comparison` | `equity-comparison` `insufficient-data` | counts equal (`comparableCount`/`minimumRequired`), or both null for `no-floor-area` | `mismatched-value` |
| `insufficient-evidence`, `appeal-timeline` | `appeal-timeline` `awaiting-filing-date` (f11d) | counts null | `unsupported-conclusion` if the timeline was `computed` |

The schema already guarantees that the evidence side is internally honest:

- an outcome's `conclusion` is the one its source results imply: a local miss
  alone cannot conclude absence, and a source that was not searched, unreachable
  or incomplete never supports a negative conclusion;
- abstention records satisfy `found < needed` with the pinned minimum;
- a lookup failure cites its outcome.

### The audit's reproductions

The independent audit's suite (kept outside the repository, unmodified) found 12
failures at `007ddd2`. All 12 are now closed, and each has a permanent regression
test in `shared/tests/audit-regressions.test.ts`:

| Audit test | Closed by |
| --- | --- |
| empty recorded stream / empty JSON stream | B1: guarded refinement; parsers wrapped |
| throwing getter | B1: accessors refused by descriptor, never run |
| unknown keys do not echo private values | N1: fixed messages; key **count** only |
| duplicate published claim ids; duplicate evidence ids; duplicates in a partial result | B2 |
| semantic pass covers every explanation; new explanation cannot inherit another's pass; semantic pass needs the critic version | B3 |
| insufficient sales with `found >= needed`; one comparable parcel counted six times | B5 |

Two of the audit's assertions pinned behaviour that 0.2 changes **on purpose**, so
they now fail against the unmodified suite. Each has a stronger replacement whose
name starts `REPLACES audit …`:

- *"prose with no semantic run is structurally allowed and must be stripped by
  gate"*: 0.2 moves this rule from the gate into the schema, so such prose is now
  refused.
- *"direct object API does not enforce message byte cap"*: the audit built its
  oversized event from one evidence object repeated 50 times, which B2 now refuses
  as duplicate ids. With unique ids the documented behaviour is unchanged: the
  direct-object API bounds each field, and only `parseContractJson` caps the total
  bytes.

Two of its "deliberately deferred" assertions still hold as written:

- a claim citing an unrelated but well-formed evidence id parses (C-02 resolves ids);
- a case state whose requested year differs from its dataset parses (A-05/A-07).

### The second audit's reproductions

The second independent audit (of `48afcea`) found three defects. Each is closed,
with permanent tests in `shared/tests/audit-r2-regressions.test.ts`:

| Finding | Closed by |
| --- | --- |
| R2-B1: `Array(4294967295)` hung the parser; small sparse arrays reached the validator | Declared array lengths and key counts are charged against the value budget before iteration; arrays must be dense with no extra properties (`not_plain_data`). Extreme cases are tested through a trap-counting Proxy, so a regression fails fast instead of hanging. |
| R2-B2: a not-searched local source let one source's missing year conclude `requested-year-unavailable` | That conclusion now needs both sources reached and both lacking the year; anything unresolved is `absence-not-established`. Truth table A–M; fixtures f19–f19c. |
| R2-N1: canonical JSON accepted unpaired surrogates, against RFC 8785 | `canonicalJson`/`contentDigest` throw on them in strings and keys; the parsers refuse them first (`invalid_unicode`). |

Two of that audit's 185 tests cannot pass against any corrected tree and are
reported, not edited:

- *"huge sparse array cannot bypass structural resource bounds"* runs a pre-built
  bundle of the `48afcea` parser (`/tmp/donna-a01-r2-parser.cjs`), so it tests that
  frozen build. Run against a bundle of the current code, its exact command exits
  0 in about 0 ms.
- *"lone surrogate is accepted in contract text, so RFC discrepancy reaches
  allowed data"* asserts the R2-N1 discrepancy itself. Its replacement, named
  `REPLACES audit …`, asserts that such text is refused and cannot be hashed.

### Tool, claim, evidence and verification schemas

- **Tools** (`ToolName.options`): `lookupParcel`, `valueBySales`, `assess`,
  `checkRecord`, `rankGrounds`, `exemptionLeads`, `atbEntryFee`,
  `nextFilingDeadline`, `appealTimeline`, `buildCaseSummary`, `buildEvidencePacket`.
- **Result statuses:** `success`, `insufficient-evidence`, `not-found`,
  `year-mismatch`, `invalid-input`, `unavailable`, `execution-error`.
- **Evidence types:** `property-record`, `sales-valuation`, `equity-comparison`,
  `assessment-history`, `permits`, `record-checks`, `exemption-leads`,
  `filing-deadline`, `appeal-timeline`, `appeal-fee`, `legal-fact`,
  `homeowner-statement`, `parcel-lookup-outcome`.
- **Claim types:** `assessed-value`, `estimated-value-range`, `recorded-attribute`,
  `comparable-count`, `assessment-position`, `difference-above-range`,
  `record-discrepancy`, `exemption-lead`, `filing-deadline`, `appeal-timeline`,
  `appeal-fee`, `legal-fact`, `homeowner-statement`, `insufficient-evidence`,
  `parcel-lookup-outcome`.
- **Rejection reasons:** `unknown-evidence`, `wrong-parcel`, `wrong-fiscal-year`,
  `mismatched-value`, `invalid-date`, `unsupported-conclusion`, `fabricated-source`,
  `insufficient-evidence`, `inappropriate-legal-advice`, `invalid-schema`,
  `verifier-unavailable`.
- **Error codes:** `ErrorCode.options` (17, client-safe).

What C-02 must check that the schema cannot (from AGENT_CONTRACTS.md §11):

- every evidence id resolves in the store;
- claim values equal evidence values;
- parcel and fiscal year agree with the case;
- deadlines equal `nextFilingDeadline(asOf)` or February 1 rolled to a business day;
- timelines equal `appealTimeline({ filedOn, deniedOn })`;
- the fee equals `atbEntryFee(assessedValue)`;
- each "cannot" claim cites the right kind of evidence (table above).

### C-01 test cases still needed (contract tests here cover the schema only)

The suites in `shared/tests/` cover the schema side:

- versions, the tool allowlist, and malformed or leading-zero parcel ids;
- impossible and leap dates, and fiscal-year format;
- missing and unexpected fields, null versus zero, `NaN` and `Infinity`;
- wrong discriminants, success/failure mixing, and estimates in abstentions;
- claims without evidence, invalid events, and verification incompatibilities;
- publication identity and binding, and semantic coverage;
- negative outcomes and comparable sufficiency;
- stream ordering, size limits, hostile inputs and diagnostic redaction.

C-01 should add these, against the C-02 verifier once it exists:

1. A claim citing a well-formed `ev_` id **absent from the store** → `unknown-evidence`.
2. A claim citing evidence from **another investigation** → `unknown-evidence` / `fabricated-source`.
3. `difference-above-range` ≠ evidence `aboveRangeBy` (f12a `clm_f12_overstated`) → `mismatched-value`.
4. Assessed value claimed for FY2027 against FY2026 evidence (f12a `clm_f12_wrong_year`) → `wrong-fiscal-year`.
5. Claim parcel ≠ evidence parcel → `wrong-parcel`.
6. Filing deadline ≠ `nextFilingDeadline(asOf)`; timeline counted from February 1 instead of `filedOn` → `invalid-date`.
7. Fee claimed as $65 → `mismatched-value` (f12a `clm_f12_invented`).
8. `estimated-value-range` cited to a `sales-valuation` whose status is `insufficient-sales` → `insufficient-evidence`.
9. `assessment-position: above-range` where evidence is `within-range` → `unsupported-conclusion`.
10. `exemption-lead` claimed from `record-checks` evidence → `unsupported-conclusion`.
11. Prose with an outcome prediction or legal advice (f12a `clm_f12_advice`) → semantic `inappropriate-legal-advice`.
12. Prose with a figure contradicting the typed value → semantic `unsupported-conclusion`.
13. Verifier down → overall `unavailable`, never `pass`.
14. Evidence from `synthetic-fixture` reaching the publication gate in production → refused (A-08).
15. "Not found" citing an outcome that only established a local miss (f17b) → `unsupported-conclusion` (f17c).
16. "Too few sales" with counts that differ from the abstention record, or citing a `valued` valuation → `mismatched-value` / `insufficient-evidence`.
17. A result whose `binding` digests do not match the claims and store evidence it was computed for → refused by A-08 (`binding-mismatch`).

### Aligning the C-04 golden cases

| `cases.v0.json` field | Contract field |
| --- | --- |
| `input.parcelId` | `ClientRequest.parcelQuery.parcelId`, `ToolCallRequest.args.parcelId` (string) |
| `input.fiscalYear` | `CaseState.requestedFiscalYear` |
| `input.asOf` | `CaseState.asOf` (server-set) |
| `dataset` | `DatasetRef` (`fiscalYear`, `valuationDate`, `source`, `hasSalePrices`) |
| `expectedTools` | `ToolName` values (`lookupParcel` and `exemptionLeads` are now defined) |
| `expected.valuationStatus: "valued"` | `ToolResult.result.status: "success"`, evidence `data.status: "valued"` |
| `expected.valuationStatus: "insufficient-sales"` | `ToolResult.result.status: "insufficient-evidence"`, `reason: "too-few-comparables"` |
| `rangeLow` / `rangeHigh` | `data.range.low` / `data.range.high` |
| `aboveRange` | `data.aboveRangeBy` (and `assessedMinusHigh`, signed) |
| `compsFound` / `compsNeeded` | `result.found` / `result.needed` (= evidence `minimumRequired`) |
| `recordChecks` | `RecordCheckItem.checkId` |
| `lookup: "not-found"` | `ToolResult.result.status: "not-found"` citing a `parcel-lookup-outcome` whose `conclusion` is `absent-from-authoritative-source` |
| `validation: "rejected"` | `safeParseContract` → `ok: false`, issue path `…parcelId` |
| `allowedClaims` | `Claim` types (structured) |
| `forbiddenClaims` | either rejected by C-02/C-03, or unrepresentable (no claim type exists for outcomes, savings or advice) |
| `mustAbstain` | `insufficient-evidence` claim citing the abstention record, and no `estimated-value-range` / `assessment-position` |

### Discrepancies found in `cases.v0.json` (PR #2, commit 2c7b2cb)

I ran `valueBySales`, `checkRecord`, `exemptionLeads`, `assess` and
`nextFilingDeadline` on every case parcel at baseline `0ce7500`. I have not
modified your PR.

**Confirmed exactly:** GC-01 ($901,112–$972,790, +$187,310), GC-02, GC-03, GC-04,
GC-07 (+$1,182), GC-09 (record 1,405 sq ft), GC-14 (8 digits rejected), GC-15
($818,342–$1,070,149, +$98,351, `permit-remodel`), GC-16.

**Needs correcting:**

1. **GC-05 and GC-06: `compsNeeded` is 3, not 5.** `valueBySales` uses
   `TUNING.minComps = 3`; `MIN_COMPS = 5` is the **equity** minimum in `assess.ts`.
   Actual: GC-05 `found 0, needed 3`; GC-06 `found 2, needed 3`. GC-06's allowed
   claim "at least 5 are needed" would be rejected as `mismatched-value`.
2. **GC-13: "not in the data Donna has" / "Donna currently covers ZIP 02134" is not
   right.** Donna also reads citywide assessments from Analyze Boston. `0303456000`
   is absent from the local 02134 extract, but `lookupParcel` must also search
   CKAN. It is `not-found` only if absent from both (outcome conclusion
   `absent-from-authoritative-source`, as in `f07a`). If CKAN cannot be reached it
   is `unavailable` with `absence-not-established` (`f07e`), and "not in the data"
   would be an unsupported conclusion. If it exists citywide, lookup succeeds
   (`coverage: 'citywide-assessment'`, `f07b`) and `valueBySales` is
   `unavailable: no-sales-coverage`. I could not check CKAN offline. Suggested allowed claim: "Donna holds sales for ZIP 02134 only; the
   citywide records carry no sale prices."
3. **Historical-year semantics (GC-01 to GC-10, GC-12 to GC-16).** With
   `fiscalYear: 2026` and `asOf: 2026-12-02`, the FY2026 abatement deadline
   (Monday 2026-02-02) has passed, so these are **historical** analyses
   (`analysisMode: 'historical'`). Suggest adding a forbidden claim to each: "You
   can still file an abatement for FY2026."
4. **GC-12: the tool's deadline is for a different fiscal year.**
   `nextFilingDeadline(2026-12-02)` returns **2027-02-01 for FY2027**. It is not the
   FY2026 deadline. An answer that offers 2027-02-01 as the date to appeal the
   FY2026 assessment is a wrong-fiscal-year error. Allowed: "The next deadline is
   for FY2027 bills; confirm the date on your bill."
5. **GC-10: the expected `recordChecks` come from `checkRecord`, not
   `exemptionLeads`.** Add `checkRecord` to `expectedTools`, or assert on the lead
   instead (`leadId: 'residential'`). With the homeowner's "I live here" as an
   `owner-occupied` statement, the lead is `status: 'missing'`, `basis:
   'record-and-homeowner-statement'`; without it, `worth-checking`. Either way
   `eligibilityDetermined: false`.
6. **GC-11:** correct for the local extract. Note that by 2027-01-05 the citywide
   source may already publish FY2027 assessments, so the expected outcome depends on
   the source. In the contract it is `year-mismatch` with `availableFiscalYears` and
   outcome `requested-year-unavailable` when both sources were reached and neither
   holds FY2027 (`f06`); a citywide success when only CKAN holds it (`f06c`); and
   `unavailable` with `absence-not-established` when either source cannot be
   reached (`f19`). It never says FY2027 "has not been published".
7. **Minor, GC-08:** `2201373000` is also valued, **below** its range
   ($753,100 against $1,038,226–$1,673,842), so an agent that runs `valueBySales`
   there must not describe the jump as evidence of over-assessment.
