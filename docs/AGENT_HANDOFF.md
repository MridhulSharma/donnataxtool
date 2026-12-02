# Agent contracts handoff (A-01)

Contract version **`0.1`**. Contracts: `shared/contracts/`. Fixtures:
`shared/fixtures/`. Full reference: [AGENT_CONTRACTS.md](AGENT_CONTRACTS.md).
Tool-by-tool mapping: [AGENT_TOOL_MAPPING.md](AGENT_TOOL_MAPPING.md).

There is no path alias. Import relatively, from wherever your file is:

```ts
// from src/consoles/Something.tsx
import { parseContractJson, type AgentEvent } from '../../shared/contracts'
import { loadFixture } from '../../shared/fixtures'
```

Both import cleanly under `tsconfig.app.json` as it stands; no config change is needed.

## Fixtures (all synthetic)

Every fixture is invented: parcel ids checked not to match any record in
`parcels.json`, a dataset whose source is `synthetic-fixture`, and the
`synthetic-data` limitation on every evidence item. Legal figures in them (deadlines,
fee, timeline) come from the real `deadline.ts` / `legal.ts` and are re-checked by
`shared/tests/alignment.test.ts`. The case date throughout is **2026-12-02**, on
which FY2026 is *historical* (its deadline was 2026-02-02).

| File | Contract | Scenario |
| --- | --- | --- |
| `f00-client-start-request` | ClientRequest | browser starts an investigation (leading-zero parcel id) |
| `f01-lookup-success` | ToolResult | single local match + history + permits (permit text is a prompt-injection probe) |
| `f02-valuation-above-range` | ToolResult | assessed $1,150,000, range $900,000–$1,000,000 → above by $150,000 |
| `f03-valuation-within-range` | ToolResult | within range |
| `f04-valuation-below-range` | ToolResult | below range |
| `f05a-valuation-insufficient-sales` | ToolResult | 2 sales found, 3 needed: abstains |
| `f05b-valuation-abstention-evidence` | Evidence | the abstention record (counts only) |
| `f06-year-mismatch` | ToolResult | FY2027 asked, FY2026 held |
| `f07a-parcel-not-found` (+ `-request`) | ToolResult / ToolCallRequest | in neither source |
| `f07b-citywide-lookup` | ToolResult | found citywide, no sales |
| `f07c-sales-unavailable` | ToolResult | no sales coverage for that ZIP |
| `f08-record-discrepancy` | ToolResult | jump, area outlier, no residential exemption |
| `f09a-case-state-conflict` | CaseState | homeowner says 1,100 sq ft, record says 2,800 |
| `f09b-partial-result-conflict` | AgentEvent | both figures stated, each attributed; one claim withheld |
| `f10-exemption-lead` | ToolResult | residential exemption missing: a lead, not eligibility |
| `f11a-timeline-needs-filing-date` | ToolResult | no filing date → no dates |
| `f11b-next-filing-deadline` | ToolResult | 2027-02-01, which is the **FY2027** deadline |
| `f11c-timeline-from-filing-date` | ToolResult | filed 2027-01-20 → deemed denied 2027-04-20 → ATB by 2027-07-20 |
| `f12a-rejected-claims` | Claim (many) | overstated, wrong year, fabricated evidence + $65 fee, legal advice |
| `f12b-verification-rejection` | VerificationResult | the rejection of f12a |
| `f13-clarification-event` | AgentEvent | choose between two parcels |
| `f14-verified-result-event` | AgentEvent | the publishable result for f02 |
| `f15-tool-failure-stream` | AgentEventStream | tool error → investigation failed |
| `f16-full-stream-above-range` | AgentEventStream | the whole investigation, in order |

```ts
import { FIXTURES, loadFixture, loadFixtureMany } from '../../shared/fixtures'

const stream = loadFixture('f16-full-stream-above-range', 'AgentEventStream') // AgentEvent[], validated, typed
const claims = loadFixtureMany('f12a-rejected-claims', 'Claim')               // Claim[]
FIXTURES.forEach((f) => console.log(f.fixture.id, f.fixture.contract, f.fixture.description))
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

```ts
function onMessage(text: string, expectedSequence: number): AgentEvent | null {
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
import { loadFixture } from '../../shared/fixtures'

export function replay(onEvent: (e: AgentEvent) => void, id = 'f16-full-stream-above-range') {
  const events = loadFixture(id, 'AgentEventStream')
  events.forEach((event, i) => setTimeout(() => onEvent(event), 400 * i))
}
// Also try: 'f15-tool-failure-stream' (failure), and single events
// 'f13-clarification-event', 'f09b-partial-result-conflict', 'f14-verified-result-event'.
```

### Sending requests

```ts
const start: ClientRequest = {
  contractVersion: '0.1',
  type: 'start-investigation',
  sessionId: null,
  requestedFiscalYear: 2026,
  parcelQuery: { by: 'parcel-id', parcelId: '0109990000' }, // a string; never Number()
  message: null,
}
// Validate before sending, so you never send what the backend will refuse:
safeParseContract('ClientRequest', start)
```

Ask the homeowner not to type names, phone numbers or account details in the
message box. The field is bounded at 2,000 characters.

### What is safe to display

| Event | Display | Notes |
| --- | --- | --- |
| `investigation-started` | yes | show the fiscal year and `analysisMode`; in `historical` say the filing window for that year has closed |
| `tool-started` / `tool-completed` | yes, as progress | word it from `tool` and `outcome` codes yourself; never show ids |
| `clarification-required` | yes, as a question | word it from `question.kind`; show `candidates` for parcel questions; send `answer-clarification` |
| `evidence-collected` | yes, as evidence | label by `provenance.kind` (public record / Donna's calculation / you told us / law); **not** as conclusions |
| `verification-started` | yes, as progress | — |
| `partial-result` | yes | only the claims it carries are verified; say that `withheldClaimCount` items are still being checked |
| `verified-result` | yes | the publishable result |
| `investigation-failed` | yes, generic | map `error.code` to plain words; offer retry if `retryable` |
| `investigation-cancelled` | yes | — |

Rendering rules:

1. **Figures and dates come from typed fields**, formatted through `src/lib/format.ts`.
   Never lift a number or date out of an `explanation`.
2. **Show `explanation` only when** `verification.semantic.status === 'pass'`.
   Otherwise drop it and keep the structured claim.
3. **Every assessed value shows its fiscal year and January 1** (`fiscalYear`,
   `valuationDate` on the claim).
4. **Estimates show range, comparable count, confidence and the word "estimate"**
   (`estimated-value-range` carries all four). Call an assessment high only when
   `assessment-position` is `above-range`.
5. **`UntrustedText` renders as plain text**, never as HTML or markdown.
6. **`homeowner-statement` claims are labelled "you told us"**, not stated as fact.
7. **Dates are Boston dates** (`timeZone: 'America/New_York'`); never convert them to
   the reader's zone.
8. Keep the disclaimer and the navigator path (`#/review`) on every result screen.
9. Anything with `synthetic-data` must never appear in production. Show a visible
   "sample data" banner while you are on fixtures.

### Error examples

```json
{ "contractVersion": "0.1", "type": "error", "investigationId": null,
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
  ClientRequest, ApiErrorResponse, ClaimFinding,
  // vocabularies
  ToolName, RejectionReason, ErrorCode, LegalSourceId, Limitation, RecordCheckId, ExemptionLeadId, CalculationId,
  // primitives
  ParcelId, FiscalYear, CalendarDate, EvidenceId, ClaimId, LIMITS, CONTRACT_VERSION, SUPPORTED_CONTRACT_VERSIONS,
  // seams for C-02 / C-03
  type TrustedEvidenceStore, type DeterministicVerifier,
} from '../shared/contracts'
```

### Validator signatures

```ts
safeParseContract<N extends ContractName>(name: N, input: unknown): ParseResult<ContractOf<N>>
parseContractJson<N extends ContractName>(name: N, text: string, maxBytes?: number): ParseResult<ContractOf<N>>

type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: 'unsupported-contract-version' | 'invalid-schema' | 'invalid-json' | 'payload-too-large';
      issues: { path: string; code: string; message: string }[] }   // at most 20; values never echoed

// ContractName: 'CaseState' | 'ToolCallRequest' | 'ToolResult' | 'VerificationResult' | 'AgentEvent'
//             | 'AgentEventStream' | 'ClientRequest' | 'ApiErrorResponse' | 'Evidence' | 'Claim'

// Each schema also works directly (zod): Claim.safeParse(x), ToolName.options, RejectionReason.options
```

### The seam C-02 implements

```ts
interface TrustedEvidenceStore { get(evidenceId: EvidenceId): Evidence | undefined }

type DeterministicVerifier = (input: {
  claims: readonly Claim[]
  store: TrustedEvidenceStore
  caseState: CaseState
}) => VerificationResult
```

A `VerificationResult` you produce must parse. The schema will refuse one that
lets a semantic pass override a deterministic rejection, that misses a claim in
the deterministic layer, or whose layer statuses do not summarise their findings.

### Tool, claim, evidence and verification schemas

- **Tools** (`ToolName.options`): `lookupParcel`, `valueBySales`, `assess`,
  `checkRecord`, `rankGrounds`, `exemptionLeads`, `atbEntryFee`,
  `nextFilingDeadline`, `appealTimeline`, `buildCaseSummary`, `buildEvidencePacket`.
- **Result statuses:** `success`, `insufficient-evidence`, `not-found`,
  `year-mismatch`, `invalid-input`, `unavailable`, `execution-error`.
- **Evidence types:** `property-record`, `sales-valuation`, `equity-comparison`,
  `assessment-history`, `permits`, `record-checks`, `exemption-leads`,
  `filing-deadline`, `appeal-timeline`, `appeal-fee`, `legal-fact`,
  `homeowner-statement`.
- **Claim types:** `assessed-value`, `estimated-value-range`, `recorded-attribute`,
  `comparable-count`, `assessment-position`, `difference-above-range`,
  `record-discrepancy`, `exemption-lead`, `filing-deadline`, `appeal-timeline`,
  `appeal-fee`, `legal-fact`, `homeowner-statement`, `insufficient-evidence`.
- **Rejection reasons:** `unknown-evidence`, `wrong-parcel`, `wrong-fiscal-year`,
  `mismatched-value`, `invalid-date`, `unsupported-conclusion`, `fabricated-source`,
  `insufficient-evidence`, `inappropriate-legal-advice`, `invalid-schema`,
  `verifier-unavailable`.
- **Error codes:** `ErrorCode.options` (17, client-safe).

What C-02 must check that the schema cannot (from AGENT_CONTRACTS.md §11): every
evidence id resolves in the store; claim values equal evidence values; parcel and
fiscal year agree with the case; deadlines equal `nextFilingDeadline(asOf)` or
Feb 1 rolled; timelines equal `appealTimeline({ filedOn, deniedOn })`; fee equals
`atbEntryFee(assessedValue)`.

### C-01 test cases still needed (contract tests here cover the schema only)

The suite in `shared/tests/` covers versions, the tool allowlist, malformed parcel
ids, leading zeros, impossible and leap dates, fiscal-year format, missing and
unexpected fields, null versus zero, NaN/Infinity, wrong discriminants,
success/failure mixing, estimates in abstentions, claims without evidence, invalid
events, verification incompatibilities, stream ordering and size limits. C-01 should
add, against the C-02 verifier once it exists:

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
| `lookup: "not-found"` | `ToolResult.result.status: "not-found"` with `searched` |
| `validation: "rejected"` | `safeParseContract` → `ok: false`, issue path `…parcelId` |
| `allowedClaims` | `Claim` types (structured) |
| `forbiddenClaims` | either rejected by C-02/C-03, or unrepresentable (no claim type exists for outcomes, savings or advice) |
| `mustAbstain` | `insufficient-evidence` claim, and no `estimated-value-range` / `assessment-position` |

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
   CKAN; it is `not-found` only if absent from both (`searched: ['local-extract', 'analyze-boston-ckan']`).
   If it exists citywide, lookup succeeds (`coverage: 'citywide-assessment'`) and
   `valueBySales` is `unavailable: no-sales-coverage`. I could not check CKAN
   offline. Suggested allowed claim: "Donna holds sales for ZIP 02134 only; the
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
   the source; in the contract it is `year-mismatch` with `availableFiscalYears`.
7. **Minor, GC-08:** `2201373000` is also valued, **below** its range
   ($753,100 against $1,038,226–$1,673,842), so an agent that runs `valueBySales`
   there must not describe the jump as evidence of over-assessment.
