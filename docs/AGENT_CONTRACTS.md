# Agent contracts (A-01)

> **Status:** contract only. Nothing here runs an agent, calls a model, serves an
> endpoint, executes a tool or verifies a claim. Those are A-05, A-07, A-08, C-02
> and C-03. This PR fixes the shapes they will exchange.

**Governing principle.** Agents gather, orchestrate and explain. Deterministic code
calculates and validates. Humans make consequential decisions.

---

## 1. Architecture

```
shared/
  contracts/            the contracts: zod schemas, which are also the TypeScript types
    version.ts          CONTRACT_VERSION, supported versions
    digest.ts           canonical JSON + SHA-256: binds a verification to content
    primitives.ts       ids, dates, fiscal years, money, closed vocabularies, LIMITS,
                        the sales (3) and equity (5) comparable minimums
    case.ts             CaseState, HomeownerStatement, DatasetRef, transitions
    evidence.ts         the 13 evidence variants and their provenance
    tools.ts            ToolName allowlist, ToolCallRequest, ToolResult
    claims.ts           the 15 claim variants
    verification.ts     VerificationResult, binding, rejection reasons, C-02/C-03/A-08 seams
    events.ts           AgentEvent, AgentEventStream, ClientRequest, ApiErrorResponse
    index.ts            public entry: re-exports + safeParseContract / parseContractJson
  fixtures/             36 synthetic JSON fixtures + index.ts (loadFixture)
  tests/                contract, audit-regression, fixture, alignment, doc-example
                        and configuration tests
docs/
  AGENT_CONTRACTS.md    this file
  AGENT_TOOL_MAPPING.md each tool against the function behind it
  AGENT_HANDOFF.md      how Mridhul and Rabia use this
```

The contracts import nothing from `src/` and use no DOM, Node or time-zone API.
`tsconfig.shared.json` compiles `shared/contracts` and `shared/fixtures` with
`lib: ["ES2023"]` and `types: []`, so `npm run build` (`tsc -b`) fails if anything
browser-only or Node-only creeps in. The same module runs in the Vite frontend, a
Node backend or a serverless function.

`shared/tests` compiles separately (`tsconfig.shared-tests.json`, DOM allowed)
because the alignment tests import `src/lib` and `src/data` to check the contracts
against the real code.

### Schema strategy: zod 4, pinned

One source of truth: every contract is a zod schema, and its TypeScript type is
`z.infer<typeof Schema>`. Nothing is written twice.

- **Why a library.** Thirteen evidence variants, fifteen claim variants, eleven
  tools × seven result statuses and ten events need discriminated unions, strict
  objects and cross-field rules. Hand-written validators beside hand-written types
  would drift on day one.
- **Why zod.** Widely used, zero runtime dependencies, runs in browsers and Node,
  strict objects (`z.strictObject`) reject unknown keys instead of stripping them,
  discriminated unions report precise paths, and branded types make "validated"
  visible to the compiler. No LLM SDK, no code generation step.
- **Pinned:** `"zod": "4.6.7"` (exact) in `dependencies`, resolved in
  `package-lock.json`.
- **No coercion anywhere.** No `z.coerce`, no `.transform`, no `.default`, no
  `.catch`, no trimming. What does not match is rejected.

---

## 2. Versioning

```ts
export const CONTRACT_VERSION = '0.2'
export const SUPPORTED_CONTRACT_VERSIONS: readonly string[] = [CONTRACT_VERSION]
```

**Why 0.2, and why 0.1 is not supported.** `0.1` was the first draft of these
contracts (commit `007ddd2`). An independent audit found gaps in it before anyone
consumed it, and closing them changed wire shapes, enumerations and invariants
(see "Changes in 0.2" below). Under the policy that is a minor bump. Because `0.1`
was never published, merged or consumed, nothing needs a compatibility path:
`0.1` is simply refused as `unsupported-contract-version`, like any other
unknown version. The bump is still made, rather than re-using `0.1`, so a message
built against the audited draft can never be mistaken for a current one.

- Every top-level wire message carries `contractVersion`: `CaseState`,
  `ToolCallRequest`, `ToolResult`, `VerificationResult`, every `AgentEvent`,
  `ClientRequest`, `ApiErrorResponse`. (`Evidence` and `Claim` travel inside those.)
- A version that is present but not supported is rejected with
  `code: 'unsupported-contract-version'` **before** the schema runs, so the caller
  can tell "wrong version" from "malformed". A missing version is `invalid-schema`.
- While the major version is 0: any change to a wire shape, a closed enumeration or
  a cross-field invariant bumps the minor (`0.2` → `0.3`).
- From 1.0: removing or re-meaning anything bumps the major; adding an optional
  field or an enumeration member bumps the minor.
- A receiver lists exactly the versions it serves. Nothing is accepted on a best
  effort.

### Changes in 0.2

| Area | Change | Audit finding |
| --- | --- | --- |
| Parsing | `safeParseContract` and `parseContractJson` never throw; accessors, symbols, class instances, cycles and over-deep input are refused before validation; issues are redacted | B1, N1 |
| Publications | duplicate claim or evidence ids refused; verification must cover exactly the published claim set; content bound by digest (`VerificationResult.binding`) | B2 |
| Semantic layer | each published `explanation` needs a passing semantic finding naming its digest (`explanationDigest`); a critic that ran names its version; structured-only path defined | B3 |
| Negative outcomes | new `parcel-lookup-outcome` evidence and claim; lookup failures cite it; `appeal-timeline` gains an `awaiting-filing-date` state; abstention subjects narrowed to those with evidence | B4 |
| Sufficiency | `found < needed` per reason; comparable parcels unique; sales minimum pinned to 3, equity to 5 | B5 |
| Ordering | events in time order; a verification is not checked after the event that carries it | — |
| Fixtures | 11 new; f10 and f11c corrected; every verification carries its binding | N3 |

**Corrections after the second audit (still 0.2).** The second audit found three
defects in 0.2: sparse arrays escaped the inspection budget, a source that was
never searched could support `requested-year-unavailable`, and canonical JSON
accepted invalid Unicode. They are fixed **within 0.2**, without a bump:

- 0.2 has not been published, pushed or consumed: it exists only on the local
  feature branch, so there is no receiver that could mistake one 0.2 for another.
  The versioning policy governs changes between versions others rely on.
- No wire shape, field or enumeration changes. Each fix makes a rule enforce what
  0.2 already documented: arrays as JSON data, RFC 8785 as named in
  `DIGEST_METHOD`, and conclusions supported by their sources.
- Every fixture except the three new `f19` ones is byte-identical before and after.

Once 0.2 is published, a change like these would bump the minor version.

---

## 3. Inventory

| Contract | Kind | Versioned | What it is |
| --- | --- | --- | --- |
| `CaseState` | orchestrator state | yes | one homeowner's investigation |
| `ToolCallRequest` | model → registry | yes | one proposed tool call |
| `ToolResult` | registry → orchestrator | yes | one tool's outcome |
| `Evidence` | part | — | an application-issued fact with provenance |
| `Claim` | part | — | a structured statement for verification |
| `VerificationResult` | verifier → gate | yes | deterministic + semantic verdicts |
| `AgentEvent` | backend → browser | yes | one event in an investigation |
| `AgentEventStream` | recorded | per event | an ordered list of events, ordering checked |
| `ClientRequest` | browser → backend | yes | start / answer / cancel |
| `ApiErrorResponse` | either way | yes | a code, and nothing else |

Primitives (`primitives.ts`): `ParcelId`, `FiscalYear`, `CalendarDate`, `Instant`,
`SessionId`, `InvestigationId`, `ToolCallId`, `EvidenceId`, `ClaimId`, `EventId`,
`StatementId`, `QuestionId`, `VerificationId`, `DatasetVersion`, `LegalSourceId`,
`LegalSourceRef`, `ErrorCode`, `UntrustedText`, `UsdWhole`, `UsdSigned`,
`CentsPerSqft`, `Count`, `SquareFeet`, `MoneyValue`, `ConfidenceLevel`,
`AreaSource`, `Condition`, `RangePosition`, `LIMITS`,
`SALES_MINIMUM_COMPARABLES` (3), `EQUITY_MINIMUM_COMPARABLES` (5), and from
`digest.ts`: `Sha256Hex`, `contentDigest`, `canonicalJson`, `DIGEST_METHOD`.

### Primitive rules

| Primitive | Rule | Rejected examples |
| --- | --- | --- |
| `ParcelId` | exactly ten ASCII digits, a **string**; first two digits are the ward, so wards 01–09 start with `0` | `21011560`, `2201042000 ` (not trimmed), `22-01042-000`, `2201042000` as a **number** |
| `FiscalYear` | integer 2000–2100; FY2026 is `2026` | `"2026"`, `"FY2026"`, `26`, `2026.5`, `NaN` |
| `CalendarDate` | `YYYY-MM-DD` that exists in the Gregorian calendar, checked by arithmetic (no `Date`, no zone) | `2026-02-29`, `2100-02-29`, `2026-04-31`, `2026-4-1`, `2026-12-02T00:00Z` |
| `Instant` | ISO 8601 with offset; event timestamps only, never a legal date | `2026-12-02 15:04` |
| `*Id` | fixed prefix + 6–64 of `[A-Za-z0-9_-]`: `ses_`, `inv_`, `call_`, `ev_`, `clm_`, `evt_`, `stm_`, `qst_`, `ver_` | `ev_abc` (short), an evidence id used as a claim id |
| `UsdWhole` | safe integer ≥ 0, whole dollars | `-1`, `1.5`, `2**53`, `"1000"`, `NaN`, `Infinity` |

Every id and date type is **branded**: a plain string does not type-check as a
`ParcelId` until it has been through the validator.

### Precision policy

- **Money is whole dollars, as safe integers.** Every money figure the analytical
  core reports is already rounded (`Math.round` in `valuation.ts` and `legal.ts`),
  and every value in the local extract is a whole dollar. Equality is exact.
- **Rates per square foot are whole cents** (`CentsPerSqft`), rounded by the A-05
  adapter, so they too compare exactly.
- **Ratios, trends, distances and months** are finite decimals. No claim asserts one
  by equality; a verifier that compares one must state a tolerance.
- `z.number()` refuses `NaN` and `±Infinity`; `z.int()` also refuses fractions and
  unsafe integers.

### Absent, null and zero

These mean different things and the schemas keep them apart:

| Form | Meaning | Example |
| --- | --- | --- |
| field present, a number | known value, possibly `0` | `grossTax: 0` |
| field present, `null` | known to be unknown (the record has no value) | `residentialExemptionApplied: null` |
| field absent | **invalid** wherever the field is required (almost everywhere) | — |

Optional (may be absent) fields are rare and documented: `Claim.explanation`,
`FixtureMeta.many`. Zero is refused where it is impossible (`assessedTotal`,
`difference-above-range`), accepted where it is a value (`aboveRangeBy` within
range, `found: 0` sales).

---

## 4. Valid and invalid inputs

Every TypeScript block in these documents compiles against the contracts
(`shared/tests/doc-examples.test.ts` checks them), so each can be copied as is.

```ts
import { parseContractJson, safeParseContract } from '../shared/contracts'
import { loadFixture } from '../shared/fixtures'

const valid = {
  contractVersion: '0.2',
  toolCallId: 'call_a1b2c3d4',
  sessionId: 'ses_a1b2c3d4',
  investigationId: 'inv_a1b2c3d4',
  tool: 'valueBySales',
  args: { parcelId: '2209990000', fiscalYear: 2026 },
}

safeParseContract('ToolCallRequest', valid)
// → { ok: true, value: { ... } }

safeParseContract('ToolCallRequest', { ...valid, args: { ...valid.args, assessedValue: 900000 } })
// → { ok: false, code: 'invalid-schema', issues: [{ path: 'args', code: 'unrecognized_keys', message: 'Unexpected field(s) present. (1)' }] }
//   A model names the subject; it never supplies the facts.

safeParseContract('ToolCallRequest', { ...valid, tool: 'fetchUrl' })
// → { ok: false, code: 'invalid-schema', issues: [{ path: 'tool', ... }] }

const state = loadFixture('f09a-case-state-conflict', 'CaseState')
safeParseContract('CaseState', { ...state, contractVersion: '9.9' })
// → { ok: false, code: 'unsupported-contract-version', issues: [{ path: 'contractVersion', ... }] }
//   (the unpublished draft '0.1' is refused the same way)

parseContractJson('ClientRequest', ' '.repeat(20_000))
// → { ok: false, code: 'payload-too-large', ... }   (checked before JSON.parse)
```

More, runnable: `shared/tests/contracts.test.ts` breaks one thing per test, starting
from a valid fixture; `shared/tests/audit-regressions.test.ts` holds one test per
audit finding.

### What the parsers guarantee, and what they do not

`safeParseContract(name, value)` validates a JavaScript value;
`parseContractJson(name, text)` validates JSON text as received over the wire.

| | `safeParseContract` | `parseContractJson` |
| --- | --- | --- |
| Never throws, for any input | yes | yes |
| Refuses before validating (`not_plain_data`) | anything that is not plain JSON-shaped data: accessors (refused by descriptor, **never run**), symbol keys, class instances, `Date`, `Map`, functions, `bigint`, cycles, **sparse arrays or arrays with extra properties**, nesting deeper than 32, more than 300,000 values | the same, after parsing (JSON never yields a sparse array) |
| Refuses before validating (`invalid_unicode`) | any string or property name with an unpaired UTF-16 surrogate | the same, including one written as a JSON escape (`"\ud800"`) |
| Unsupported version vs malformed | `unsupported-contract-version` vs `invalid-schema` | the same, plus `invalid-json` |
| Per-field bounds (`LIMITS`) | yes | yes |
| **Aggregate size limit** | **no** | **yes**: UTF-8 bytes measured before `JSON.parse` (16 KiB for `ClientRequest`, 512 KiB otherwise) |
| Proxies | refused or caught, but a Proxy's traps **do run** during inspection | not applicable: JSON text has none |
| On success | a fresh copy built by the validator | the same |

Consequences:

- **Wire input goes through `parseContractJson`**, behind the backend's own request
  size limit. The direct-object API is for values your own code built. A large
  object handed to `safeParseContract` is bounded field by field (50 evidence
  items × 50 permits × 500 characters each still fits), but not in total.
- **Arrays must be dense and bounded.** Before anything iterates an array, its
  declared `length` is charged against the remaining 300,000-value budget, so
  `Array(4294967295)` is refused at once, without a loop. The array must then
  hold exactly its indices `0 … length-1` as enumerable data properties, plus
  `length`, and nothing else: no holes, no accessor elements, no named
  properties. Object key counts are charged the same way. Everything after the
  inspection (version scan, validation) sees only arrays that passed it.
- **Strings are well-formed Unicode.** An unpaired surrogate cannot be hashed
  under RFC 8785 (§8), so contract text and canonical JSON share one domain: the
  parsers refuse such text with `invalid_unicode` before any digest is computed.
  Valid supplementary-plane characters, emoji, combining marks and escaped
  control characters (including `\u0000`) are accepted unchanged; nothing is
  normalised.
- An exception thrown while inspecting the input becomes `invalid-schema` with
  issue code `uninspectable_input`. The exception itself is discarded and never
  reported.

**Diagnostics never reflect input.** Each issue is `{ path, code, message }`:

- `message` is fixed text chosen by `code` (for the validator's own codes) or
  written in these contracts (for `custom` rules). It never contains an input
  value or key. Unexpected keys are reported by **count**: `"Unexpected field(s)
  present. (2)"`.
- `path` is built from schema field names and array indices. A segment that is not
  a plain identifier or index is shown as `?`.
- At most 20 issues are returned (`LIMITS.validationIssuesReported`).
- Show issues to developers and logs, never to the homeowner.

## 5. Evidence and provenance

Every evidence item carries `evidenceId`, `investigationId`, `issuedOn` (the
case's Boston `asOf`), a `scope`, a `provenance`, typed `data` and `limitations`.

### Scope

| `scope.kind` | Fields | Used by |
| --- | --- | --- |
| `parcel` | `parcelId`, `fiscalYear` | records, valuations, checks, leads, fee, timeline |
| `fiscal-year` | `fiscalYear` | the filing deadline (applies to every parcel that year) |
| `general` | — | an approved legal fact; a homeowner statement with no parcel |

### Provenance, fixed per type

| Evidence `type` | Provenance | Calculation / source |
| --- | --- | --- |
| `property-record` | `public-record` | dataset |
| `assessment-history` | `public-record` | dataset |
| `permits` | `public-record` | dataset |
| `sales-valuation` | `deterministic-calculation` | `valuation.valueBySales`, dataset **with sale prices** |
| `equity-comparison` | `deterministic-calculation` | `assess.assess` |
| `record-checks` | `deterministic-calculation` | `recordCheck.checkRecord` |
| `exemption-leads` | `deterministic-calculation` | `exemptions.exemptionLeads` |
| `filing-deadline` | `deterministic-calculation` | `deadline.nextFilingDeadline` or `deadline.filingDeadlineForYear`, citing `legal.FILING_CUTOFF_HOUR_ET` |
| `appeal-timeline` | `deterministic-calculation` | `deadline.appealTimeline`, with the filing-date statement in `inputs` |
| `appeal-fee` | `deterministic-calculation` | `legal.atbEntryFee`, citing `legal.atbEntryFee` |
| `legal-fact` | `legal-reference` | a `LegalSourceId`, pinned to `FACTS_CHECKED` |
| `homeowner-statement` | `homeowner-statement` | the `statementId` |
| `parcel-lookup-outcome` | `tool-outcome` | the `toolCallId` of the `lookupParcel` call that produced it |

The schema rejects any other pairing.

### Datasets: local versus citywide

`DatasetRef.source` names which body of records a figure came from, and the
difference is structural, not a comment:

| `source` | Coverage | `hasSalePrices` | Notes |
| --- | --- | --- | --- |
| `local-extract` | the ZIPs listed (today `02134` only) | `true` (literal) | `src/data/*.json` |
| `analyze-boston-ckan` | citywide assessments | `false` (literal) | resource id discovered at run time |
| `synthetic-fixture` | none: made up | either | **the A-08 gate must refuse it in production** |

A `sales-valuation` on a dataset without sale prices is rejected. A
`property-record` from such a dataset must carry `citywide-record-no-sales`.
Every dataset's `valuationDate` must be January 1 of the year before its fiscal
year, and a parcel-scoped item's dataset must be for the scope's fiscal year.

### Rules

1. **Ids and provenance are issued by application code** (the A-05 registry), never
   by a model. A well-formed `ev_…` id proves nothing: C-02 must resolve every id in
   the trusted store for that investigation (`TrustedEvidenceStore`), and an
   unresolved id is `unknown-evidence` / `fabricated-source`.
2. **External free text is data, not instructions.** Permit work types and
   descriptions travel as `UntrustedText` (`{ untrusted: true, text }`, ≤ 500
   chars). Render as plain text; never as markup; never as a prompt instruction.
   Fixture `f01` carries a synthetic prompt-injection string to test exactly this.
3. **No restated law.** The schemas never encode February 1, the 5:00 pm hour, the
   three-month periods or the fee brackets. `src/lib/legal.ts` remains the only
   source; C-02 checks evidence against it. (The alignment tests already check the
   fixtures against it.)
4. **Limitations are codes, and some are mandatory.** A valuation must carry
   `estimate-not-appraisal` and `range-not-point-value` (and say if it is
   `time-adjusted-only` or `unadjusted-comparison`); an equity comparison must
   carry `equity-not-overvaluation` and `disproportionate-high-legal-bar`; record
   checks `record-check-is-question`; leads `lead-not-eligibility`; deadlines
   `holidays-not-modelled` and `confirm-date-on-bill`; homeowner-derived items
   `unverified-homeowner-statement`; synthetic data `synthetic-data`.
5. **Abstention carries no estimate.** `sales-valuation` with
   `status: 'insufficient-sales'` holds counts only: no range, no indicated value,
   no position, no confidence. The strict object refuses each of them.
6. **No projected dates.** Before a filing date is known, `appeal-timeline` has
   `status: 'awaiting-filing-date'` and no dates at all, and the tool returns
   `insufficient-evidence` (`filing-date-required`) citing it. Once a date is
   known, `status: 'computed'` carries dates counted from it.
7. **Every abstention and every negative outcome is evidence.** Whatever Donna
   says it cannot do (too few sales, no floor area, no filing date, a parcel not
   found, a year not held, a source not reached) rests on an evidence item the
   registry issued, so C-02 can check the claim against it like any other.
8. **An identity names one object, forever.** Within an investigation an
   `evidenceId` is issued once, for one content, and never re-issued with other
   content; the same holds for `claimId`. A publication carrying two objects with
   one id is refused. (A-05 enforces this in the store; A-07 and A-08 across
   messages.)
9. **Comparable minimums are fixed per analysis.** Sales comparison:
   `SALES_MINIMUM_COMPARABLES = 3` (`TUNING.minComps`). Equity comparison:
   `EQUITY_MINIMUM_COMPARABLES = 5` (`MIN_COMPS`). Each schema accepts only its
   own, so "5 sales needed" is unrepresentable. A valued sales comparison lists
   each comparable parcel once, and `comparableCount` equals the list's length.

### Negative outcomes: what a lookup established

A failed lookup is not one fact. "Not in the Allston extract", "not in the city's
records", "the city's records could not be reached" and "the city's records do
not hold that year yet" support very different sentences. `parcel-lookup-outcome`
evidence records what **each source** said, for the parcel and fiscal year that were
**requested**:

| Source `status` | Meaning |
| --- | --- |
| `found` | the parcel is in this source for the requested year (with its `dataset`) |
| `absent` | searched successfully and completely for that year; not there (with its `dataset`) |
| `year-unavailable` | reached, but it does not hold that year (`availableFiscalYears`) |
| `unavailable` | could not be searched (`source-unreachable`, `rate-limited`, `timeout`) |
| `incomplete` | a search ran but cannot support absence (`results-truncated`, `unsupported-query`) |
| `not-searched` | not searched (`outside-coverage`, `disabled`) |

The `conclusion` is derived by a fixed rule (`deriveLookupConclusion`), and the
schema refuses any other:

| Conclusion | When |
| --- | --- |
| `found` | some source returned the record for the requested year |
| `absent-from-authoritative-source` | the citywide source was searched completely for the requested year and the parcel is not there (scoped, by its name, to that source; the local extract is a subset of it) |
| `requested-year-unavailable` | **both** applicable sources, the local extract and the citywide records, were reached and neither holds the requested year |
| `absence-not-established` | anything else |

**Unresolved sources never support a negative conclusion.** A source that was
`not-searched` (for any reason, `outside-coverage` and `disabled` included),
`unavailable` or `incomplete` may hold the record or the year, so it is treated as
unresolved. Hence:

- one source lacking the year is a **source-specific** fact ("not available from
  this source"); it becomes `requested-year-unavailable` only when the other
  applicable source was also reached and also lacks it;
- local `year-unavailable` with citywide unreachable, or citywide
  `year-unavailable` with local not searched, is `absence-not-established`
  (fixtures `f19`, `f19b`, `f19c`);
- `requested-year-unavailable` means "not available from the sources examined".
  It says nothing about publication: what a source holds does not establish
  whether the City has published or released a year, and nothing may say so.

The full truth table is tested in `shared/tests/audit-r2-regressions.test.ts`
(cases A–M), including that no conclusion stronger than the derived one is
accepted.

**Absence from the local extract never establishes absence.** It covers a few
ZIPs. An outcome with a local miss and no `found` must carry
`local-absence-not-citywide`, and one that is `absence-not-established` must say
so. Examples: fixtures `f07a-parcel-not-found-outcome` (absent from both),
`f07b-citywide-lookup` (local miss, citywide hit), `f07e-citywide-unreachable-outcome`
(local miss, citywide down: **not** a not-found), `f06b-year-mismatch-outcome`
(neither holds FY2027) and `f06c-source-year-unavailable-lookup` (FY2027 only
citywide), and `f19b-year-search-unresolved-outcome` (FY2027 missing locally,
citywide unreachable: unresolved).

---

## 6. Case state

`CaseState` holds: `sessionId`, `investigationId`, `requestedFiscalYear`,
`fiscalYearConfirmed`, `parcel` (`none` | `proposed` | `confirmed`),
`analysisMode`, `asOf`, `dataset`, `homeownerStatements`, `unresolvedQuestions`,
`status`.

- **Statements are not records.** `HomeownerStatement` is a closed set of
  structured topics (`owner-occupied`, `floor-area`, `purchase`, `record-wrong`,
  `condition-problems`, `value-too-high`, `filed-on`, `written-denial-on`,
  `bill-due-date`, `believed-deadline`), each with `verification: 'unverified'`
  as a literal. Nothing overwrites a record field.
- **No PII.** There is no field for a name, telephone, e-mail, signature or free
  text, and strict objects refuse one added alongside.
- **Questions are codes** (`QuestionKind`); the interface supplies the words.
- **`asOf` is set by the server** (Boston's calendar day), never by a model or a
  client. It is what every deadline is reckoned from.
- **`analysisMode`.** `current-year` when the requested fiscal year's filing
  deadline has not passed on `asOf`; otherwise `historical`. On 2026-12-02, FY2026
  is historical (its deadline was Monday 2026-02-02, because February 1 was a
  Sunday) and the next deadline, 2027-02-01, belongs to FY2027. In historical mode
  figures may be explained, but nothing may suggest filing for that year.

### Transitions (enforced by A-07)

| From | Allowed to |
| --- | --- |
| `collecting` | `awaiting-clarification`, `investigating`, `failed`, `cancelled` |
| `awaiting-clarification` | `collecting`, `investigating`, `failed`, `cancelled` |
| `investigating` | `awaiting-clarification`, `verifying`, `failed`, `cancelled` |
| `verifying` | `investigating`, `complete`, `failed`, `cancelled` |
| `complete`, `failed`, `cancelled` | — (terminal) |

Exported as `ALLOWED_TRANSITIONS` / `isAllowedTransition()`. A schema sees one state
and cannot see the previous one, so the orchestrator enforces the edges. The schema
does enforce what one state can show:

- `investigating`, `verifying` and `complete` require a **confirmed** parcel;
- `awaiting-clarification` requires at least one **blocking** question;
- statement ids are unique, and no statement concerns a different parcel.

---

## 7. Claims

Fifteen claim types, each with `claimId`, `evidenceIds` (1–20) and an optional
untrusted `explanation`:

`assessed-value`, `estimated-value-range`, `recorded-attribute`,
`comparable-count`, `assessment-position`, `difference-above-range`,
`record-discrepancy`, `exemption-lead`, `filing-deadline`, `appeal-timeline`,
`appeal-fee`, `legal-fact`, `homeowner-statement`, `insufficient-evidence`,
`parcel-lookup-outcome`.

- **Numbers carry units** (`{ unit: 'USD', amount }`, `{ unit: 'comparables', count }`,
  `{ unit: 'sq-ft', amount }`). **Dates carry their type and basis**
  (`dateType: 'abatement-filing-deadline'`, `basis: 'due-date-of-first-actual-bill'`,
  `countedFrom: 'filing-date' | 'written-denial' | 'deemed-denial'`,
  `timeZone: 'America/New_York'`).
- **Every assessed value states its year**: `fiscalYear` and `valuationDate`.
- **Distinctions are literals:** an estimate has `label: 'estimate'`; a lead has
  `eligibility: 'not-determined'`; a discrepancy has
  `characterization: 'question-for-assessor'`; a statement has
  `attribution: 'homeowner-reported'`, `verified: false`.
- **What cannot be said.** There is no type for a predicted outcome, a chance of
  winning, a guaranteed saving, an appraisal or a recommendation to appeal, sue or
  hire anyone. The union is closed, so those claims do not parse.
- **A claim is not verified because it parses, nor because it cites an evidence
  id.** It is publishable only when a passing `VerificationResult` covers it.
- `difference-above-range` must be positive. `insufficient-evidence` carries
  counts only; adding `low` or `estimate` is rejected.
- **Saying what Donna cannot say.** `insufficient-evidence` has three subjects,
  each with the evidence it must cite (C-02 checks the pairing):

  | Subject | Cites | Counts |
  | --- | --- | --- |
  | `sales-valuation` | `sales-valuation` with `insufficient-sales`, or a `property-record` from a dataset without sale prices | `found < needed = 3`, or both null |
  | `equity-comparison` | `equity-comparison` with `insufficient-data` | `found < needed = 5`, or both null |
  | `appeal-timeline` | `appeal-timeline` with `awaiting-filing-date` | both null |

  What a parcel lookup could not find is a `parcel-lookup-outcome` claim, whose
  `conclusion` (`absent-from-authoritative-source`, `requested-year-unavailable`
  or `absence-not-established`) must equal the conclusion of the outcome evidence
  it cites. C-02 rejects "this parcel does not exist" resting on an outcome that
  only established a local miss (fixtures `f17b`, `f17c`).

### Prose

`explanation` is `{ untrusted: true, text }` (≤ 1,000 chars). How rendering must
handle it (A-08 and Mridhul):

1. Every figure and date the homeowner sees is rendered **from the typed fields**,
   through `src/lib/format.ts`, never lifted from prose.
2. An `explanation` is published only with **its own** passing semantic finding:
   one whose `claimId` is that claim's and whose `explanationDigest` equals
   `contentDigest(claim.explanation)`. The schema refuses a publication in which any
   explanation lacks one, so a claim cannot borrow another claim's approval, and
   prose edited after approval no longer matches. A claim **without** an
   explanation has no semantic finding (**structured-only path**); a publication
   in which no claim has prose has `semantic.status: 'not-run'` and
   `criticVersion: null`. To publish a claim whose prose was not approved, the
   orchestrator drops the `explanation` and submits the structured claim for
   verification again; it is never published with the prose attached.
3. C-03 must reject prose that contradicts the typed values (a different number,
   year, direction or certainty), gives legal advice or predicts an outcome. C-02
   cannot see those, which is why there are two layers.

---

## 8. Verification

`VerificationResult` = `status` (`pass` | `reject` | `unavailable`), `claimIds`, a
`deterministic` layer summary, a `semantic` layer summary, per-claim `findings`
(`layer`, `verdict`, `reasons`, `evidenceIds`, `explanationDigest`), a `binding`
and `checkedAt`.

Rejection reasons: `unknown-evidence`, `wrong-parcel`, `wrong-fiscal-year`,
`mismatched-value`, `invalid-date`, `unsupported-conclusion`, `fabricated-source`,
`insufficient-evidence`, `inappropriate-legal-advice`, `invalid-schema`,
`verifier-unavailable`.

Invariants the schema enforces:

- **The critic can never override a deterministic rejection.** Overall status is
  derived: deterministic `unavailable` → `unavailable`; deterministic `reject` →
  `reject`; else semantic `reject` → `reject`; semantic `unavailable` →
  `unavailable`; else `pass`. Any other combination is refused.
- The deterministic layer rules on **every** claim (unless unavailable), once.
  `claimIds` are unique.
- A `pass` finding has no reasons; a `reject` has at least one substantive reason;
  `unavailable` has exactly `verifier-unavailable`.
- `unknown-evidence`, `fabricated-source` and `invalid-schema` are deterministic
  reasons only.
- Layer statuses summarise their findings.
- **The semantic layer.** `not-run` means there was no prose to review: no semantic
  findings, `criticVersion: null`. `pass` or `reject` means the critic ran: it names
  its `criticVersion` and rules on at least one explanation. `unavailable` means it
  was needed and could not run, so the result cannot pass.
- **Findings name what they reviewed.** A semantic finding carries the
  `explanationDigest` of the explanation it ruled on; a deterministic finding has
  `explanationDigest: null`.
- **The binding** lists one digest per submitted claim and one per evidence item the
  verifier consulted; every finding's `evidenceIds` must appear in it.

### Publication binding

What the schema proves about a `verified-result` or `partial-result`:

1. **Unique identities.** No claim id and no evidence id appears twice.
2. **Exactly the verified set.** The verification's `claimIds` equal the published
   claim ids as sets: nothing missing, nothing extra, nothing substituted.
3. **Unchanged content.** Each published claim, and each evidence item a claim
   cites, has the digest recorded in `verification.binding`. Change a value, an
   evidence list, or one character of an explanation after verification, and the
   publication is refused.
4. **Exact semantic coverage**, as in §7.
5. The verification passed, is for this investigation, and was checked no later
   than the event was emitted.

`contentDigest(x)` is SHA-256 over the RFC 8785 canonical JSON of `x` (keys sorted,
no whitespace, absent optionals omitted), in pure TypeScript, so it runs the same
in the browser, Node and serverless.

**Input domain.** RFC 8785 §3.2.2.2 requires canonicalization to fail on invalid
Unicode, so `canonicalJson` and `contentDigest` throw a `TypeError` for an
unpaired surrogate in any string or property name, at any depth, as they do for
`NaN`, `Infinity` and cycles. Nothing is normalised or replaced, so `"e\u0301"`
and `"é"` have different digests. The public parsers refuse such text first
(`invalid_unicode`, §4), and the publication rules use a non-throwing wrapper,
so a schema called directly reports an issue rather than throwing.
`utf8Bytes` and `sha256Hex` are lower-level byte helpers, not canonical JSON:
`utf8Bytes` encodes as `TextEncoder` does (an unpaired surrogate becomes
U+FFFD), and `sha256Hex` hashes whatever bytes it is given. Matching another
SHA-256 implementation shows only that the hashing is right; compliance with
RFC 8785 is a property of the serialization, tested separately.

**What the binding does not prove.** A digest is not a signature. Anyone who can
write the event can recompute every digest over altered content, and the schema
will accept the result as consistent (a regression test demonstrates exactly
this). Nor does a model-supplied id or digest authenticate anything. Authenticity
is A-08's job, and `PublicationGate` (in `verification.ts`) fixes its shape:

- use only a `VerificationResult` the verifier returned to the gate's own process,
  looked up by `verificationId`, never the one inside the candidate event;
- recompute the digest of every published claim, and of every cited evidence item
  **as held in the trusted store**, and compare with that result's binding;
- publish each `verificationId` at most once, and refuse a `claimId` already
  published in the investigation with different content;
- refuse `synthetic-fixture` data in production.

If a later phase needs a portable proof (results crossing a trust boundary), add
a signature over the binding then. It would be a version bump; nothing here
pretends to be one.

**Schema validation is not truth verification.** `safeParseContract` proves a
message is well-formed and internally consistent. It cannot know whether
`ev_f02_valuation` exists, whether $187,310 is what the valuation said, or whether
FY2026 is the year the homeowner asked about. That is C-02's job, against the
trusted store and `legal.ts`.

---

## 9. Events and API

Backend → browser: `AgentEvent`, one of `investigation-started`, `tool-started`,
`tool-completed`, `clarification-required`, `evidence-collected`,
`verification-started`, `verified-result`, `partial-result`,
`investigation-failed`, `investigation-cancelled`.

- **Correlation:** every event has `eventId`, `sessionId`, `investigationId`,
  `sequence`, `emittedAt`, `contractVersion`.
- **Ordering:** `sequence` starts at `0` on `investigation-started` and rises by
  exactly 1. Gap or repeat → the client stops and resynchronises. Nothing follows a
  terminal event (`verified-result`, `investigation-failed`,
  `investigation-cancelled`). Tool calls start once and complete once, in that
  order. `AgentEventStream` checks all of this for a recorded stream.
- **Nothing private leaks.** No field exists for reasoning, prompts, provider
  output, stack traces or exception messages, and strict objects refuse one added.
  Failures carry an `ErrorCode` and `retryable`, nothing more.
- **Unverified claims have no event to travel in.** Claims appear only in
  `verified-result` and `partial-result`, under the publication rules of §8: unique
  ids, exactly the verified set, content unchanged since verification, every
  explanation individually approved, and the evidence every claim cites shipped
  alongside. Withheld claims are counted, never shown. `evidence-collected` also
  refuses duplicate evidence ids.
- **Time:** `emittedAt` never decreases along a stream.

Browser → backend: `ClientRequest` (`start-investigation`, `answer-clarification`,
`cancel-investigation`). Bounded: 16 KiB per request body, homeowner message
≤ 2,000 characters, address query ≤ 120. Error responses are
`ApiErrorResponse`: `{ contractVersion, type: 'error', investigationId, error: { code, retryable } }`.

All other wire messages are bounded at 512 KiB, and every array and string has a
maximum (`LIMITS`). `parseContractJson` measures UTF-8 bytes **before** parsing.
The aggregate limits apply to JSON text only (see §4): the backend that receives a
request owns the transport limit and must parse with `parseContractJson`.

---

## 10. Runtime-validation boundaries

| Layer | Owner | Checks | Cannot check |
| --- | --- | --- | --- |
| Schema (`safeParseContract`) | A-01 (this) | shape, types, closed sets, bounds, internal arithmetic, version | whether ids exist, whether values are true |
| Tool registry | A-05 | call matches case state: confirmed parcel, requested year, ids, stage; issues evidence ids | whether a model's later prose is right |
| Orchestrator | A-07 | state transitions, asOf, analysis mode, sequence numbers, clarification flow | claim truth |
| Deterministic verifier | C-02 | every claim against the trusted store and `legal.ts` | meaning of prose |
| Semantic critic | C-03 | prose: advice, predictions, contradiction of typed values | anything C-02 rejected (cannot override) |
| Publication gate | A-08 | only passing results it obtained itself, re-checked against the store by digest; each published once; no synthetic data in production | — |
| Human | homeowner + navigator | the decision, the signature, the filing | — |

## 11. Deferred semantic invariants

These need more than one message, trusted data or the law itself, so a schema
cannot hold them. Each is assigned:

| Invariant | Owner |
| --- | --- |
| A tool call's `parcelId` equals the case's confirmed parcel; `fiscalYear` equals the requested year | A-05 |
| Evidence ids and provenance are issued only by the registry; the store is per investigation | A-05 |
| An evidence id is issued once, for one content; the store refuses to re-issue it with other content | A-05 |
| Each lookup issues one `parcel-lookup-outcome` recording every source's result honestly: `absent` and `year-unavailable` only after a search that reached the source and completed; a source not queried is listed as `not-searched`, never omitted or reported as absent | A-05 |
| A lookup result's status matches its outcome's conclusion (`not-found` ⇔ `absent-from-authoritative-source`, `year-mismatch` ⇔ `requested-year-unavailable`, otherwise `unavailable`) | A-05 |
| Claim ids are unique within an investigation and never reused for other content in a later message | A-07 / A-08 |
| Mapping core outputs to evidence (cents rounding, confidence via `scoreConfidence`, structured record-check facts) | A-05 |
| `asOf` is Boston's date from the server; `analysisMode` is derived from it with `deadline.ts` | A-07 |
| State transitions follow `ALLOWED_TRANSITIONS`; sequence numbers are gapless | A-07 |
| Requested fiscal year not later than the next filing deadline's fiscal year | A-07 |
| Filing deadline equals `nextFilingDeadline(asOf)` / Feb 1 rolled; cut-off hour equals `FILING_CUTOFF_HOUR_ET` | C-02 |
| Timeline dates equal `appealTimeline({ filedOn, deniedOn })`; never from February 1 | C-02 |
| Fee equals `atbEntryFee(assessedValue)`, never `ATB_MUNICIPAL_TRANSFER_FEE` | C-02 |
| Every claim value equals its evidence value; parcel and fiscal year agree | C-02 |
| Prose agrees with the typed values and gives no advice or prediction | C-03 |
| Only passing, verifier-produced results publish, matched to the trusted store by digest and published once; `synthetic-fixture` data never publishes | A-08 |
| An abstention or not-found claim cites the right kind of evidence, and a not-found claim's conclusion equals its outcome's (never stronger: an unresolved outcome supports only `absence-not-established`) | C-02 |
| Disclaimer and navigator path present on every result screen | A-08 / Mridhul |
