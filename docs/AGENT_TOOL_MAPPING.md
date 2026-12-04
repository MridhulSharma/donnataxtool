# Agent tool mapping (A-01)

> **Implementation status: all eleven tools are implemented (A-05).** The request
> and result shapes are fixed in `shared/contracts/tools.ts`; the registry and the
> adapters are in `server/registry/` and documented in `docs/AGENT_REGISTRY.md`,
> including where an adapter departs from this mapping because contract 0.2 has
> no variant for a case.

The agent-facing names are a closed allowlist (`ToolName`). Arguments name the
**subject** (a parcel, a fiscal year) and never the **facts**: assessed values, floor
areas, sales and computed figures are read by the adapter from trusted data. Dates
(`asOf`, the filing date) come from the trusted `CaseState`, never from arguments.

Every request carries `contractVersion`, `toolCallId`, `sessionId`,
`investigationId`. Before executing, the A-05 registry checks the call against
the case state: confirmed parcel, requested fiscal year, matching ids, permitted at
this stage.

Every result is `success` (tool-specific) or one of the shared failures:
`not-found`, `year-mismatch`, `invalid-input`, `unavailable`, `execution-error`,
plus `insufficient-evidence` for the tools marked below. No failure variant can
carry a value, a range, evidence or a document. A failure that a claim may later
rest on **cites** the evidence the registry issued for it, by id:

| Failure | Cites (exactly one) | Counts |
| --- | --- | --- |
| `insufficient-evidence: too-few-comparables` | the abstention record (`sales-valuation` `insufficient-sales`, or `equity-comparison` `insufficient-data`) | `found < needed`; `needed` is 3 for `valueBySales`, 5 for `assess` |
| `insufficient-evidence: no-floor-area` | the `equity-comparison` `insufficient-data` record | `found` and `needed` null |
| `insufficient-evidence: filing-date-required` | the `appeal-timeline` `awaiting-filing-date` record | null |
| `insufficient-evidence: no-evidence-selected` | nothing | null |
| `not-found`, `year-mismatch`, `unavailable` from `lookupParcel` | the `parcel-lookup-outcome` for that call | — |
| any other failure | nothing (`evidenceIds: []`) | — |

`findComps` is **not** a tool and is not in `valuation.ts`: it is the equity
comparable filter in `assess.ts`, used inside `assess()`.

## Summary

| Tool | Backing function | Module | Mapping | `insufficient-evidence` |
| --- | --- | --- | --- | --- |
| `lookupParcel` | none single: `findLocalByPid`, `searchLocal`, `searchLive`, `datastoreSearch` + `mapRow`, `loadDetail` | `local.ts`, `live.ts`, `ckan.ts`, `data/index.ts` | **adapter** (composite) | — |
| `valueBySales` | `valueBySales(input: ValuationInput): ValuationResult` | `valuation.ts` | **adapter** (input assembly + output mapping) | `too-few-comparables` |
| `assess` | `assess(subject, pool, { poolComplete }): AssessmentResult` | `assess.ts` | **adapter** | `too-few-comparables`, `no-floor-area` |
| `checkRecord` | `checkRecord(subject, pool, detail): RecordCheck[]` | `recordCheck.ts` | **adapter** (prose → structured facts) | — |
| `rankGrounds` | `rankGrounds(subject, answers, signals): GroundAssessment[]` | `triage.ts` | **adapter** | — |
| `exemptionLeads` | `exemptionLeads(subject, { ownerOccupied }): ExemptionLead[]` | `exemptions.ts` | near-direct | — |
| `atbEntryFee` | `atbEntryFee(assessedValue): AtbFee` | `legal.ts` | direct | — |
| `nextFilingDeadline` | `nextFilingDeadline(today?: CalendarDay): FilingDeadline` | `deadline.ts` | direct (+ adapter for past years) | — |
| `appealTimeline` | `appealTimeline({ filedOn, deniedOn, fallbackFilingDate }): AppealTimeline` | `deadline.ts` | **adapter** (must never use the fallback) | `filing-date-required` |
| `buildCaseSummary` | `buildCaseSummary(input: CaseInput): string` | `caseSummary.ts` | **adapter** (rebuild inputs from store) | `no-evidence-selected` |
| `buildEvidencePacket` | `buildEvidencePacket(input: PacketInput): string` | `packet.ts` | **adapter** (no PII; Vite shim) | `no-evidence-selected` |

The alignment test (`shared/tests/alignment.test.ts`) asserts that every function in
this table exists and is a function, that `lookupParcel` is the only composite, and
that `findComps` is absent from `valuation.ts`.

---

## `lookupParcel`

- **Request args:** `{ fiscalYear, query: { by: 'parcel-id', parcelId } | { by: 'address', text } }`.
  Address text: 2–120 characters, letters, digits and `. , ' # / -` only.
- **Existing code:** no single function.
  - Local, by id: `findLocalByPid(pid): Promise<Property | null>` (`local.ts`).
  - Local, by address: `searchLocal(query, limit = 25): Promise<Property[]>`.
  - Citywide, by address: `searchLive(query, signal): Promise<LiveSearch>` (`live.ts`).
  - Citywide, **by id: nothing exists.** A-05 needs `datastoreSearch({ resourceId, filters: { <pid column>: pid } })`
    (`ckan.ts`) + `mapRow(record, fiscalYear)` (`live.ts`).
  - History and permits: `loadDetail(pid): Promise<ParcelDetail | null>` (`src/data/index.ts`), local only.
- **Success:** `match: 'single'` with one `property-record`, one
  `parcel-lookup-outcome` (conclusion `found`, issued for **this** `toolCallId`),
  plus optional `assessment-history` and `permits` evidence, and
  `coverage: 'local-detail' | 'citywide-assessment'`; or `match: 'candidates'` (2–25).
  Both carry `requiresConfirmation: true`: the homeowner confirms before anything runs.
- **Outcome evidence, always.** Every lookup by id issues one
  `parcel-lookup-outcome` recording what each source said for the **requested**
  parcel and year (see AGENT_CONTRACTS.md §5, "Negative outcomes"). The adapter
  reports `absent` only after a search that completed; a CKAN call that failed is
  `unavailable`, a truncated result is `incomplete`, a source that does not hold the
  year is `year-unavailable`. The conclusion is derived, not chosen.
- **Mapping:** `Property` → `PropertyRecordData`: `tv` → `assessedTotal`, `la`/`areaSrc` →
  `floorArea`/`areaSource`, `ex` 0/1/null → `residentialExemptionApplied` false/true/null,
  `ownerOcc` likewise, `cond`, `remodel` → `yearRemodelled`, `gt` → `grossTax` (rounded
  to the dollar if a citywide row carries cents). `valuationDate` = the dataset's.
- **Failures**, each citing the outcome evidence:

  | Sources said | Result | Outcome conclusion | Fixture |
  | --- | --- | --- | --- |
  | local `absent`, citywide `absent` | `not-found` | `absent-from-authoritative-source` | `f07a` |
  | local `absent`, citywide `found` | `success`, `coverage: 'citywide-assessment'` | `found` | `f07b` |
  | local `absent`, citywide `unavailable` | `unavailable: source-unreachable`, `retryable: true` | `absence-not-established` | `f07e` |
  | both `year-unavailable` | `year-mismatch` with `availableFiscalYears` | `requested-year-unavailable` | `f06`, `f06b` |
  | local `year-unavailable`, citywide `unavailable` | `unavailable: source-unreachable`, `retryable: true` | `absence-not-established` | `f19`, `f19b` |
  | local `year-unavailable`, citywide `found` | `success`, citywide | `found` | `f06c` |

  A local miss alone is never `not-found`: the extract covers a few ZIPs. One
  source lacking the year is never `year-mismatch` on its own either: both
  sources must have been reached and both must lack it. A source the adapter did
  not query is listed as `not-searched`, never left out, and counts as unresolved.

  The result status follows the outcome's conclusion, never the other way round:
  `not-found` only with `absent-from-authoritative-source`, `year-mismatch` only
  with `requested-year-unavailable`, `success` only with `found`. Every
  `absence-not-established` outcome is `unavailable`, with the reason of the
  unresolved source (`source-unreachable`, `rate-limited`, or `not-implemented`
  for a disabled one). The schema cannot see the cited evidence from the result,
  so A-05 must keep this pairing and C-02 checks claims against the outcome.
- **Data:** `parcels.json`, `details.json`; Analyze Boston CKAN.
- **Limitations:** citywide records have no sales, no history and no permits.
  Citywide fiscal-year detection goes through `ckan.ts` `fiscalYearOf`, which has
  the **time-zone bug reported in PR #1**: when a resource's name carries no
  four-digit year, it falls back to `new Date(resource.created).getFullYear()`, and a
  `created` of `2020-01-01` reads as 2019 in any US time zone. Until that is fixed
  separately, a citywide record can be labelled with the wrong fiscal year, which is
  exactly what `year-mismatch` exists to catch. Not fixed here.

## `valueBySales` (the ground the tool leads with)

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `valueBySales({ subject, pool, salesByPid, valuationDate, fiscalYear }): SalesValuation | NoValuation`.
- **Adapter, input:** only for a parcel in the local extract's ZIPs
  (`isLocalZip`, as `useSubject.ts` does). Pool = `localRecords()`, sales =
  `allSales()`, date and year from `localVintage()`. Check
  `subject.fy === vintage.fy === requested fiscalYear` first. For any other parcel
  return `unavailable: no-sales-coverage`, **not** an estimate.
- **Adapter, output (`status: 'valued'`):**

  | `SalesValuation` | `SalesValued` |
  | --- | --- |
  | `low`, `high` | `range.low`, `range.high` |
  | `indicatedValue` | `indicatedValue` |
  | `assessedValue` | `assessedValue` |
  | `aboveRange` (signed) | `assessedMinusHigh` |
  | — | `aboveRangeBy = max(0, aboveRange)` |
  | `overAssessed` | `position` (`below-range` also needs `assessedValue < low`, which the core does not report) |
  | — | `confidence`: **not returned by `valueBySales`**; compute with `scoreConfidence({ count, values, distances, monthsOld, fromSales: true, modelled })` exactly as `src/consoles/Estimate.tsx` does |
  | `comps[]` | `comparables[]`: `property.pid`, `sale.date`, `sale.price`, `adjustedPrice`, `monthsBefore`, `miles` |
  | `model.method` | `method` (+ limitation `time-adjusted-only` / `unadjusted-comparison`) |
  | `windowMonths`, `taxAtStake` | same |
  | — | `minimumRequired = TUNING.minComps` (**3**) |
  | `excluded`, `model.note`, `model.fit` | not carried (prose / diagnostics) |
- **`status: 'insufficient-sales'`** → `insufficient-evidence { reason: 'too-few-comparables', found, needed: 3, evidenceIds: [<abstention>] }`,
  with `found < needed`, and a `sales-valuation` abstention record with counts only. `nearMisses` are **not**
  carried, so nothing can be read as an estimate. If the near-miss sales are to be
  shown as evidence (as `Estimate.tsx` does), that needs a separate, estimate-free
  evidence type: a contract change for 0.2.
- **Minimum:** `TUNING.minComps = 3` sales, pinned in the contract as
  `SALES_MINIMUM_COMPARABLES`. Do not confuse with the equity minimum (5).
- **Comparables:** one sale per parcel (`valueBySales` keeps one per parcel), so a
  parcel appears once; `comparableCount` is the list's length.

## `assess` (equity comparison: supporting material only)

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `assess(subject, pool, { poolComplete }): AssessmentResult`.
- **Adapter:** pool as `useSubject.ts` builds it: local records, or
  `fetchLiveCohort(subject)` widened when fewer than 10 come back. Rates
  (`subjPsf`, `medPsf`, `lowPsf`, `highPsf`) → whole **cents** per sq ft.
  `criteria.widened` → `classWidened` (+ `class-widened`); `criteria.poolComplete`
  → `poolComplete` (+ `pool-incomplete`). `confidence.level` → `confidence`.
- **Always carries** `equity-not-overvaluation` and `disproportionate-high-legal-bar`.
  The disproportionate ground needs proof of an intentional, widespread scheme
  (`legal.GROUNDS.disproportionate`); this comparison is never presented as the
  easy ground.
- **Insufficient:** no floor area → `no-floor-area` (counts null; the
  `insufficient-data` record has `comparableCount: 0`); fewer than `MIN_COMPS`
  (**5**, pinned as `EQUITY_MINIMUM_COMPARABLES`) → `too-few-comparables` with
  `found < 5`. Either way the result cites the `insufficient-data` record.

## `checkRecord`

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `checkRecord(subject, pool, detail): RecordCheck[]`, each
  `{ id, severity, title, detail, question }`.
- **Adapter:** the contract carries **structured facts**, not the prose, because the
  prose interpolates untrusted permit text. The numbers (typical area, jump values)
  exist only inside `detail` strings today, so A-05 must either re-derive them from
  the same inputs or, better, have `checkRecord` return them alongside. Not changed
  in this PR.
- **Ids:** `no-area`, `area-outlier`, `condition`, `remodel`, `permit-remodel`,
  `permit-no-remodel`, `jump`, `no-residential-exemption` (checked against the
  source by the alignment test). Always `record-check-is-question`.

## `rankGrounds`

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `rankGrounds(subject, answers: TriageAnswers, signals: { salesSaysLower?, equityOutOfLine?, recordFlags? })`.
- **Adapter:** `answers` from the case's homeowner statements (`owner-occupied`,
  `purchase`, `record-wrong`, `condition-problems`, `value-too-high`), never from
  arguments. `signals` from evidence: `salesSaysLower` = valuation position
  `above-range`; `equityOutOfLine` = equity `outOfLine`; `recordFlags` = number of
  checks.
- **Quirk:** the function returns `id: 'overvaluation'` **twice**, once for value and
  once titled "the city's record of the property is wrong". The contract adds
  `basis` (`value` | `record` | `exemption` | `disproportionate`) to tell them apart;
  the adapter currently has to tell them apart by position or title. A stable field in
  `triage.ts` would be better.
- **Guardrail in the schema:** `disproportionate` is never `likely` and always has
  `cautionRequired: true`.

## `exemptionLeads`

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `exemptionLeads(subject, { ownerOccupied }): ExemptionLead[]`.
- **Adapter:** `ownerOccupied` from an `owner-occupied` statement (then the
  residential lead's `basis` is `record-and-homeowner-statement`). Note: `missing` can
  also arise from the record alone (`ownerOcc === 1`). Personal exemptions →
  `basis: 'general-information'`, `worth-checking`.
- **Always** `eligibilityDetermined: false` and `lead-not-eligibility`.
- **Finding:** `EXEMPTION_DEADLINE` (April 1) lives in `exemptions.ts`, not
  `legal.ts`, against the project rule that legal facts live in `legal.ts`. The
  contract cites it as `exemptions.EXEMPTION_DEADLINE` and does not move it.

## `atbEntryFee`

- **Request args:** `{ parcelId, fiscalYear }` (the adapter reads the assessed value from the record).
- **Existing:** `atbEntryFee(assessedValue): { amount: number | null; basis: string }`.
- **Mapping:** `amount` → `data.amount`; `amount === null` cannot occur with a known
  value, and is `execution-error` if it does. `basis` prose is not carried; the UI
  renders the explanation from `legal.ts`. Never `ATB_MUNICIPAL_TRANSFER_FEE` ($65).

## `nextFilingDeadline`

- **Request args:** `{}`. The model cannot choose the date.
- **Existing:** `nextFilingDeadline(today = todayInBoston()): { date, nominal, rolled, fiscalYear }`.
- **Adapter:** `today` = the case's `asOf`. `scope.fiscalYear` = `fiscalYear`
  (**which may differ from the requested year**: on 2026-12-02 it is FY2027).
  `cutoff.hour` = `FILING_CUTOFF_HOUR_ET`, `timeZone` = `BOSTON_TZ`.
- **Past years:** the adapter calls `filingDeadlineForFiscalYear(fy)` (the presumed
  February 1 basis) and labels the calculation `deadline.filingDeadlineForYear`,
  `timing: 'passed'`.
- **Limitations:** the contract requires `holidays-not-modelled`; holidays are now
  modelled in `src/lib/holidays.ts`, and none falls on February 1–3, so the limitation
  cannot change a presumed date. `confirm-date-on-bill` stands: the bill is never
  consulted (`docs/A03_DEADLINES.md`, D-1).

## `appealTimeline`

- **Request args:** `{ parcelId, fiscalYear }`.
- **Existing:** `appealTimeline({ filedOn?, deniedOn?, fallbackFilingDate? })`.
- **Adapter:** `filedOn` from the `filed-on` statement, cited in `provenance.inputs`.
  With no `written-denial-on` statement the dates are `appealTimeline({ filedOn })`:
  counted from the deemed denial, the petition day moved past a Sunday or legal holiday
  (G.L. c. 4, s. 9). A `written-denial-on` statement (a RECEIPT date) is always kept and
  cited, and the record carries the contract's receipt-counted arithmetic
  (`reportedDenialArithmetic`); C-02 verifies **neither** milestone on such a record,
  because the decision date that governs is unknown (`docs/A03_DEADLINES.md`, D-2). **Never pass `fallbackFilingDate`**:
  that produces projected dates counted from the deadline, which CLAUDE.md forbids
  showing as fixed dates. With no filing date → an `appeal-timeline` record with
  `status: 'awaiting-filing-date'` (no dates, no inputs), `insufficient-evidence:
  filing-date-required` citing it, and a `provide-filing-date` clarification. A
  `success` always has `status: 'computed'`.

## `buildCaseSummary`

- **Request args:** `{ parcelId, fiscalYear, evidenceIds }`.
- **Existing:** `buildCaseSummary({ subject, valuation, equity, deadline, purchase?, recordErrors? }): string`.
- **Adapter:** rebuilds `CaseInput` from the trusted store (the original `Property`,
  `ValuationResult`, `AssessmentResult`), never from model output. `recordErrors`
  from `record-wrong` statements.
- **Result:** `document { kind: 'case-summary', text, evidenceIds, signatureLeftBlank: true, opinionOfValueLeftBlank: true, requiresHumanReview: true }`.

## `buildEvidencePacket`

- **Request args:** as `buildCaseSummary`.
- **Existing:** `buildEvidencePacket(input: PacketInput): string`. `PacketInput`
  adds `ownerName`, `phone`, `opinionOfValue`: the adapter passes **null** for all
  three. The homeowner adds them in the browser.
- **Not a tool:** `fillForm128` (PDF fill) stays a homeowner action in the browser.
  Nothing is ever filed.
- **Runtime note:** `packet.ts` used to read `import.meta.env.BASE_URL` at module
  load. It now reads it only inside `fillForm128` (`form128Path()`), so the backend
  imports the module in plain Node; `server/registry/standalone.test.ts` proves it.

## Data requirements

| Data | Holds | Tools |
| --- | --- | --- |
| `src/data/parcels.json` | 4,284 parcels, ZIP 02134, FY2026, valued 2025-01-01 | lookup, valuation, equity, checks, leads, fee |
| `src/data/sales.json` | 5,338 transfers, arm's-length screened | valuation |
| `src/data/details.json` | history and permits | lookup, checks |
| Analyze Boston CKAN | citywide assessments, **no sale prices** | lookup, equity |
| `src/lib/legal.ts` | every legal figure, `FACTS_CHECKED = 2026-11-15` | deadline, timeline, fee, legal facts |
