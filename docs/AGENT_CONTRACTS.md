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
    primitives.ts       ids, dates, fiscal years, money, closed vocabularies, LIMITS
    case.ts             CaseState, HomeownerStatement, DatasetRef, transitions
    evidence.ts         the 12 evidence variants and their provenance
    tools.ts            ToolName allowlist, ToolCallRequest, ToolResult
    claims.ts           the 14 claim variants
    verification.ts     VerificationResult, rejection reasons, C-02/C-03 seams
    events.ts           AgentEvent, AgentEventStream, ClientRequest, ApiErrorResponse
    index.ts            public entry: re-exports + safeParseContract / parseContractJson
  fixtures/             25 synthetic JSON fixtures + index.ts (loadFixture)
  tests/                contract, fixture, alignment and configuration tests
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

- **Why a library.** Twelve evidence variants, fourteen claim variants, eleven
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
export const CONTRACT_VERSION = '0.1'
export const SUPPORTED_CONTRACT_VERSIONS = ['0.1']
```

- Every top-level wire message carries `contractVersion`: `CaseState`,
  `ToolCallRequest`, `ToolResult`, `VerificationResult`, every `AgentEvent`,
  `ClientRequest`, `ApiErrorResponse`. (`Evidence` and `Claim` travel inside those.)
- A version that is present but not supported is rejected with
  `code: 'unsupported-contract-version'` **before** the schema runs, so the caller
  can tell "wrong version" from "malformed". A missing version is `invalid-schema`.
- While the major version is 0: any change to a wire shape, a closed enumeration or
  a cross-field invariant bumps the minor (`0.1` → `0.2`).
- From 1.0: removing or re-meaning anything bumps the major; adding an optional
  field or an enumeration member bumps the minor.
- A receiver lists exactly the versions it serves. Nothing is accepted on a best
  effort.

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
`AreaSource`, `Condition`, `RangePosition`, and `LIMITS`.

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

```ts
import { safeParseContract, parseContractJson } from '../shared/contracts'

safeParseContract('ToolCallRequest', {
  contractVersion: '0.1',
  toolCallId: 'call_a1b2c3d4',
  sessionId: 'ses_a1b2c3d4',
  investigationId: 'inv_a1b2c3d4',
  tool: 'valueBySales',
  args: { parcelId: '2209990000', fiscalYear: 2026 },
})
// → { ok: true, value: { ... } }

safeParseContract('ToolCallRequest', { ...sameAsAbove, args: { parcelId: '2209990000', fiscalYear: 2026, assessedValue: 900000 } })
// → { ok: false, code: 'invalid-schema', issues: [{ path: 'args', code: 'unrecognized_keys', ... }] }
//   A model names the subject; it never supplies the facts.

safeParseContract('ToolCallRequest', { ...sameAsAbove, tool: 'fetchUrl' })
// → { ok: false, code: 'invalid-schema', issues: [{ path: 'tool', ... }] }

safeParseContract('CaseState', { ...validState, contractVersion: '0.2' })
// → { ok: false, code: 'unsupported-contract-version', issues: [{ path: 'contractVersion', ... }] }

parseContractJson('ClientRequest', hugeBody)
// → { ok: false, code: 'payload-too-large', ... }   (checked before JSON.parse)
```

More, runnable: `shared/tests/contracts.test.ts` breaks one thing per test, starting
from a valid fixture.

---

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
6. **No projected dates.** An `appeal-timeline` exists only once a filing date is
   known; before then the tool returns `insufficient-evidence`
   (`filing-date-required`).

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

Fourteen claim types, each with `claimId`, `evidenceIds` (1–20) and an optional
untrusted `explanation`:

`assessed-value`, `estimated-value-range`, `recorded-attribute`,
`comparable-count`, `assessment-position`, `difference-above-range`,
`record-discrepancy`, `exemption-lead`, `filing-deadline`, `appeal-timeline`,
`appeal-fee`, `legal-fact`, `homeowner-statement`, `insufficient-evidence`.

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

### Prose

`explanation` is `{ untrusted: true, text }` (≤ 1,000 chars). How rendering must
handle it (A-08 and Mridhul):

1. Every figure and date the homeowner sees is rendered **from the typed fields**,
   through `src/lib/format.ts`, never lifted from prose.
2. `explanation` is shown only for claims in a passing `VerificationResult` whose
   semantic layer ran (`semantic.status === 'pass'`); with `not-run`, the gate
   drops the prose and keeps the structured claim.
3. C-03 must reject prose that contradicts the typed values (a different number,
   year, direction or certainty), gives legal advice or predicts an outcome. C-02
   cannot see those, which is why there are two layers.

---

## 8. Verification

`VerificationResult` = `status` (`pass` | `reject` | `unavailable`),
`claimIds`, a `deterministic` layer summary, a `semantic` layer summary
(`not-run` allowed), and per-claim `findings` (`layer`, `verdict`, `reasons`,
`evidenceIds`).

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
- A `pass` finding has no reasons; a `reject` has at least one substantive reason;
  `unavailable` has exactly `verifier-unavailable`.
- `unknown-evidence`, `fabricated-source` and `invalid-schema` are deterministic
  reasons only.
- Layer statuses summarise their findings.

**Schema validation is not truth verification.** `safeParseContract` proves a
message is well-formed and internally consistent. It cannot know whether
`ev_f02_valuation` exists, whether $187,310 is what the valuation said, or whether
FY2026 is the year the homeowner asked about. That is C-02's job, against the
trusted store and `legal.ts`. And a well-formed `VerificationResult` does not prove
the verifier produced it: the gate accepts only results it obtained from the
verifier itself.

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
  `verified-result` and `partial-result`, and each requires a passing
  `VerificationResult` covering **exactly** the claims it publishes, plus the
  evidence every claim cites. Withheld claims are counted, never shown.

Browser → backend: `ClientRequest` (`start-investigation`, `answer-clarification`,
`cancel-investigation`). Bounded: 16 KiB per request body, homeowner message
≤ 2,000 characters, address query ≤ 120. Error responses are
`ApiErrorResponse`: `{ contractVersion, type: 'error', investigationId, error: { code, retryable } }`.

All other wire messages are bounded at 512 KiB, and every array and string has a
maximum (`LIMITS`). `parseContractJson` measures UTF-8 bytes **before** parsing.

---

## 10. Runtime-validation boundaries

| Layer | Owner | Checks | Cannot check |
| --- | --- | --- | --- |
| Schema (`safeParseContract`) | A-01 (this) | shape, types, closed sets, bounds, internal arithmetic, version | whether ids exist, whether values are true |
| Tool registry | A-05 | call matches case state: confirmed parcel, requested year, ids, stage; issues evidence ids | whether a model's later prose is right |
| Orchestrator | A-07 | state transitions, asOf, analysis mode, sequence numbers, clarification flow | claim truth |
| Deterministic verifier | C-02 | every claim against the trusted store and `legal.ts` | meaning of prose |
| Semantic critic | C-03 | prose: advice, predictions, contradiction of typed values | anything C-02 rejected (cannot override) |
| Publication gate | A-08 | only passing results it obtained itself; no synthetic data in production | — |
| Human | homeowner + navigator | the decision, the signature, the filing | — |

## 11. Deferred semantic invariants

These need more than one message, trusted data or the law itself, so a schema
cannot hold them. Each is assigned:

| Invariant | Owner |
| --- | --- |
| A tool call's `parcelId` equals the case's confirmed parcel; `fiscalYear` equals the requested year | A-05 |
| Evidence ids and provenance are issued only by the registry; the store is per investigation | A-05 |
| Mapping core outputs to evidence (cents rounding, confidence via `scoreConfidence`, structured record-check facts) | A-05 |
| `asOf` is Boston's date from the server; `analysisMode` is derived from it with `deadline.ts` | A-07 |
| State transitions follow `ALLOWED_TRANSITIONS`; sequence numbers are gapless | A-07 |
| Requested fiscal year not later than the next filing deadline's fiscal year | A-07 |
| Filing deadline equals `nextFilingDeadline(asOf)` / Feb 1 rolled; cut-off hour equals `FILING_CUTOFF_HOUR_ET` | C-02 |
| Timeline dates equal `appealTimeline({ filedOn, deniedOn })`; never from February 1 | C-02 |
| Fee equals `atbEntryFee(assessedValue)`, never `ATB_MUNICIPAL_TRANSFER_FEE` | C-02 |
| Every claim value equals its evidence value; parcel and fiscal year agree | C-02 |
| Prose agrees with the typed values and gives no advice or prediction | C-03 |
| Only passing, verifier-produced results publish; `synthetic-fixture` data never publishes; prose dropped unless semantic `pass` | A-08 |
| Disclaimer and navigator path present on every result screen | A-08 / Mridhul |
