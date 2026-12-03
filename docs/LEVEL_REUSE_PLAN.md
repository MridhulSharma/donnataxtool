# Level reuse plan (A-00)

What Donna should take from Level, and in what order. The evidence behind each
decision is in [`LEVEL_DONNA_AUDIT.md`](LEVEL_DONNA_AUDIT.md), cited by section (§).
References use the same `L:` (Level at `19971ba`) and `D:` (Donna at `cd84841`)
form, and every one was checked to exist.

Everything here is a **recommendation**. Nothing has been implemented, and no contract has been changed.

## Principles

1. **Donna's analytical core and `D:src/lib/legal.ts` stay authoritative.** Level
   contributes rules, checks and tests, never a replacement method and never an
   unverified legal fact.
2. **A Level legal behaviour enters Donna only after its legal basis is verified** and
   recorded in `legal.ts` with `FACTS_CHECKED` updated.
3. **The A-01 v0.2 contracts are fixed.** Where a recommendation meets a 0.2 rule
   (audit §8), it is marked **contract decision needed**, for the contract owner.
4. **Conservative means never later.** A change that could show a homeowner a date later
   than the true one, or a verdict stronger than the evidence, needs separate evidence first.

## Decisions

| Decision | Meaning |
| --- | --- |
| REUSE | the behaviour carries over as it is, re-expressed in Donna's types |
| ADAPT | the idea carries over, changed to fit Donna's method, data or contracts |
| KEEP DONNA | Donna's existing behaviour is kept; Level's is not adopted |
| DEFER | worth doing, but not before agents ship, or not without a contract decision |
| EXCLUDE | not to be adopted |

Effort: **S** up to a day, **M** two to four days, **L** one to two weeks.

---

## Reuse decision matrix

### P0: required before reliable agent implementation

| ID | Level source | Donna equivalent | Level behaviour | Donna behaviour | Material difference | Evidence | Decision | Depends on | Effort | Task | Required validation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D-01 | `L:scripts/export-data.py#export` (`audit_queries`), `L:docs/AUDIT.md` | `D:scripts/extract.mjs#main` | records the source hash (in prose), table counts and 13 quality counts | prints counts to the console; persists nothing; no hash | Donna's payload cannot be tied to its input | audit §2.1, §2.3 | **ADAPT**: the extract writes a provenance manifest: source SHA-256, table row counts, quality counts, exclusion counts (incl. the 144 `CM` rows), filter constants, generated date | — | M | A-02 | the manifest reproduces the audit §2 figures; the extract fails when the database hash differs from the expected one unless explicitly overridden |
| D-02 | — | `D:scripts/extract.mjs#main` (`WHERE total_value > 0`) | keeps all 4,428 parcels | keeps 4,284 | 144 zero-value `CM` records | audit §2.2 | **KEEP DONNA**, and document it | D-01 | S | A-02 | the manifest states 144 excluded with the reason; a test pins the count |
| D-03 | `L:src/lib/pilot.test.ts` | `D:shared/tests/alignment.test.ts` | asserts count, per-parcel history alignment, no PII field names, no NaN | asserts id format and valuation date only | Donna has no data-integrity suite | audit §7 | **ADAPT** into a Donna data-integrity test, using Donna's figures (4,284, not 4,428) | D-01 | S | A-02 | the test fails on a doctored payload (wrong count, NaN, a name field, a mismatched FY) |
| D-04 | `L:CLAUDE.md` (privacy rule), `L:scripts/export-data.py#export` (permit fields) | `D:scripts/extract.mjs#main` (permit `x`) | no permit free text | 120 characters of free text on 3,963 permits | possible PII in free text | audit §2.4 | **ADAPT**: drop the free text, or replace it with a reviewed, structured description; record the decision in the manifest | D-01 | S | A-02 | a test asserts no free-text permit field ships, or a documented review if it is kept |
| D-05 | `L:scripts/export-data.py#export` (per-parcel `fiscalYear`) | `D:scripts/extract.mjs#main` (90% agreement) | sets a parcel's FY only when its value matches that year's history | labels every parcel with the FY if 90% agree | up to 10% could be mislabelled | audit §2.3 | **ADAPT**: check agreement per parcel; withhold or flag disagreeing parcels | D-01 | S | A-02 | 100% agreement on this database; a test with one doctored row |
| T-01 | `L:src/lib/deadlines/deadlines.ts#calculateDeadlines` (late decision) | `D:src/lib/deadline.ts#appealTimeline` | a decision after the deemed-denial date does not restart the clock | counts from the later written denial | Donna can show a later ATB date | audit §5.1, §5.2 | **ADAPT**, after legal verification; **contract decision needed** (C-1) | legal verification | M | A-03 | boundary tests on the day before, on and after the deemed-denial date |
| T-02 | `L:src/lib/deadlines/deadlines.ts#DeadlineInputs` (`decisionDate`) | `written-denial-on` in `D:shared/contracts/case.ts#HomeownerStatement` | counts from the decision (action) date | counts from the receipt date | can show a later date | audit §5.2 | **Open legal question**: verify before any change; at most a definition change (C-4) | — | S (verification) | A-03 | a written source citation in `legal.ts` |
| T-03 | `L:src/lib/deadlines/deadlines.ts#calculateDeadlines` (inconsistent and invalid input) | `D:src/lib/deadline.ts#appealTimeline` | withholds the ATB date when the decision precedes filing or an input is invalid | does not check order (the evidence schema does) | the core can compute from impossible input | audit §5.1 | **ADAPT** into the core | — | S | A-03 | tests: decision before filing → no ATB date; invalid date → no dependent dates |
| T-04 | `L:src/lib/deadlines/deadlines.ts#calculateDeadlines` (`billDueDate`) | `D:src/lib/deadline.ts#nextFilingDeadline` | uses the bill's due date; never infers one from the fiscal year | assumes February 1 | an actual bill can differ | audit §5.1 | **ADAPT**: when a `bill-due-date` statement exists, compute from it and cite it; otherwise keep February 1 with `confirm-date-on-bill` | — | M | A-03 / A-05 | tests for a statement on a weekend, mid-week, and with a different year than the FY |
| R-01 | — | `D:docs/AGENT_TOOL_MAPPING.md` adapters | — | adapters specified, not built | — | A-01 | **KEEP DONNA**: build the A-05 registry on the A-01 mappings, consuming D-01's manifest for `DatasetRef` | D-01 | L | A-05 | the A-05 plan below |

### P1: valuable enhancement

| ID | Level source | Donna equivalent | Level behaviour | Donna behaviour | Material difference | Evidence | Decision | Depends on | Effort | Task | Required validation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S-01 | `L:scripts/export-data.py#name_tokens` | `D:scripts/extract.mjs#screenSale` | flags grantor/grantee token overlap; names never shipped | no related-party signal | 125 of 2,187 arm's-length sales (10 since 2023) | audit §3.2 | **ADAPT** at extraction, as a reason; names never leave the script | D-01 | S | A-04 | no name in any payload (D-03); counts in the manifest; a false-positive sample reviewed by a person |
| S-02 | `L:src/lib/valuation/engine.ts#saleProblems` (price per sq ft) | `D:scripts/extract.mjs#screenSale` | rejects outside $100–$2,500 per current sq ft | none | 483 all-time, 9 since 2023; biased against old sales | audit §3.2 | **ADAPT**, restricted to sales inside the training window (`TUNING.trainingYears`) and measured by A-09 before it changes any verdict | A-09 harness | S | A-04 | A-09 reports the effect on ranges |
| S-03 | `L:src/lib/valuation/engine.ts#saleProblems` (> $20M) | `D:scripts/extract.mjs#screenSale` | rejects | none | 6 sales (2 since 2023) | audit §3.2 | **REUSE** | — | S | A-04 | a unit test at $20,000,000 and $20,000,001 |
| S-04 | `L:src/lib/deadlines/dates.ts#isValidIsoDate` | `D:scripts/extract.mjs#main` (date regex) | strict calendar validation | prefix only | 0 invalid dates today | audit §3.1 | **ADAPT** with Donna's `D:src/lib/deadline.ts#parseISO` | — | S | A-04 | a test with `2024-02-30` |
| S-05 | `L:src/lib/valuation/engine.ts#validSales` | `D:scripts/extract.mjs#main` (dedupe) | deterministic order | ties unordered; dedupe before screening | no loss today; order-dependent | audit §3.2 | **ADAPT**: deterministic order (e.g. `sale_id`), and prefer a passing copy | — | S | A-04 | a test where the failing copy comes first |
| T-05 | `L:src/lib/deadlines/deadlines.ts#calculateDeadlines` (`extensionAgreed`) | — | a written extension stops inferred dates | not represented | Donna could show a deemed-denial date that an extension moved | audit §5.1 | **ADAPT**, after legal verification; **contract decision needed** (C-3) | contract decision | M | A-03 | tests: with an extension, no inferred date |
| T-06 | `L:src/lib/deadlines/dates.ts#massachusettsLegalHolidays`, `L:src/lib/deadlines/dates.ts#suffolkObservances`, `L:src/lib/deadlines/dates.ts#applyBusinessDayRule` | `D:src/lib/deadline.ts#rollToBusinessDay` | rolls holidays; Suffolk warnings with a safer date | weekends only | rolling moves dates later | audit §5.2 | **ADAPT as information only**: keep the earlier date operative; add a holiday or observance warning; holiday list verified into `legal.ts`; **contract decision needed** (C-2) | legal verification | M | A-03 | holiday tests for each year shown; the operative date never later than today's rule |
| T-07 | `L:src/lib/deadlines/deadlines.ts#calculateDeadlines` (warnings) | `D:src/lib/caseTrack.ts#caseStatus` | warns of a filing date after the deadline, and a bill year that differs from the FY | neither | missed warnings | audit §5.1 | **ADAPT** | T-04 | S | A-03 | tests for both warnings |
| T-08 | `L:src/lib/deadlines/deadlines.test.ts` (ICS block) | `D:src/lib/ics.ts#buildIcs` | tests escaping, CRLF, UTF-8 folding, UID safety | untested; folds by UTF-16 units | verified defect | audit §5.3 | **ADAPT** the tests; fix `fold` to count octets without splitting a character | — | S | A-03 | Level's fold assertion, adapted, passes |
| T-09 | `L:src/lib/deadlines/deadlines.test.ts` (arithmetic) | `D:src/lib/__tests__/deadline.test.ts` | month-end clamp, leap day, invalid dates | mostly covered | a few extra cases | audit §7 | **ADAPT** the arithmetic cases only, not the legal ones | — | S | A-03 | — |
| E-01 | `L:src/lib/data.ts#normalizeAddress`, `L:src/lib/data.ts#searchIndex` | `D:src/lib/local.ts#searchLocal` | normalised suffixes; whole-token numbers | substring | "59 Brighton Avenue" finds 0 in Donna | audit §6 | **ADAPT** inside the `lookupParcel` adapter and the search console | — | S | A-05 | the audit §6 query table as tests |
| E-02 | `L:src/components/Worksheet.tsx` (complexity flags) | `D:src/lib/referral.ts#buildReferral` | flags multi-unit or complex types, limited evidence, recent remodel, comparable permits | referral text | Level escalates more cases to a person | audit §1.1 | **ADAPT** as referral prompts (UI and referral text only; no new claim type) | — | S | Mridhul / A-08 | copy review; the disclaimer and navigator path unchanged |
| V-01 | `L:src/lib/valuation/engine.ts#estimateValue`, `L:src/lib/valuation/engine.ts#rankComparables` | `D:src/lib/valuation.ts#valueBySales` | unadjusted median ppsf, ±10% minimum | regression-adjusted, interquartile range | verdicts differ on `2201050000` | audit §4.2 | **DEFER** as a **challenger baseline in A-09**; do not replace | A-09 | M | A-09 | the A-09 plan below |

### P2: optional or deferred

| ID | Level source | Donna equivalent | Level behaviour | Donna behaviour | Decision | Reason | Task |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S-06 | `L:scripts/export-data.py#export` (`multiParcel`) | — | shared deed reference flag | none | **DEFER** | inert on this database (audit §3.2); revisit if a citywide sales source arrives | A-04 (later) |
| S-07 | `L:src/lib/valuation/engine.ts#saleProblems` (all reasons) | `D:src/lib/types.ts#Sale` (`note`) | every reason kept | one note | **DEFER** | display only; not carried in `sales-valuation` (C-8) | A-04 (later) |
| S-08 | `L:src/lib/valuation/engine.ts#rankComparables` (`landUseDesc` gate) | `D:src/lib/valuation.ts#buildObservations` | same description required | same class only | **DEFER** to A-09 | only `R3` has two descriptions among residential classes | A-09 |
| V-02 | `L:src/components/Worksheet.tsx` (manual selection) | — | the homeowner chooses comps | none | **DEFER** | not representable in the tool contract (C-7); risks a result that is not the tool's | later UI task |
| V-03 | `L:src/lib/valuation/engine.ts#ratioAnalysis` | `D:src/lib/assess.ts#assess` | ratio median from ≥ 3 sales | equity comparison with stronger guards | **EXCLUDE** | supports only the high-bar ground; Donna's version is stricter | — |
| V-04 | `L:src/lib/valuation/engine.ts#estimateValue` (quality label) | `D:src/lib/confidence.ts#scoreConfidence` | Limited / Moderate / Strong | four levels with factors | **KEEP DONNA**; calibrate in A-09 | the contract pins `scoreConfidence` | A-09 |
| V-05 | `L:src/lib/valuation/permits.ts#comparablePermitFlags` | — | flags comps with recent significant permits | none | **DEFER** | no field in `sales-valuation` (C-8); useful as a UI note | later |
| E-03 | `L:src/types/data.ts#TaxBill` | `D:src/lib/types.ts#Property` (`gt`, `ex`) | bill amounts incl. residential exemption | gross tax and exemption flag | **DEFER** | no evidence type (C-8) | later |
| E-04 | `L:src/lib/data.ts#PropertySource` | A-01 tool contracts | an adapter interface | contracts plus adapters | **EXCLUDE** as code | superseded by A-01; its caching pattern informs A-05 | — |
| E-05 | `L:src/components/Preparation.tsx#CHECKLIST` | `D:src/lib/referral.ts#buildReferral` | a preparation checklist and questions for the reviewer | referral text | **DEFER** | UI copy; no contract impact | Mridhul |
| X-01 | `L:e2e/level.spec.ts` | `D:src/__tests__/accessibility.test.tsx` | Playwright workflow and axe at 4 widths | happy-dom tests | **DEFER** | adds a dependency (out of scope now); valuable before public launch | a later C-task |
| X-02 | `L:src/lib/legal/officialResources.ts#BOSTON_PUBLISHED_DEADLINES`, `L:src/lib/legal/officialResources.ts#LEGAL_RULES` | `D:src/lib/legal.ts` | published FY2027 date; payment-threshold rule | `legal.ts` facts | **EXCLUDE** | unverified historical legal facts; `legal.ts` stays authoritative | — |
| X-03 | `L:src/lib/deadlines/dates.ts#applyAtbBusinessDayRule` | `D:src/lib/deadline.ts#appealTimeline` | rolls the ATB date | not rolled (earlier) | **KEEP DONNA** | Donna's date is the earlier one; rolling needs verification and contract change C-6 | — |

---

## Components to preserve from Donna

These must survive every downstream task unchanged in behaviour:

- `D:src/lib/valuation.ts#valueBySales` and `D:src/lib/valuation.ts#fitMarketModel`: measured adjustments,
  credibility gates, the stated fallback, and "high only above the top of the range".
- `D:src/lib/assess.ts#assess`: same class, same area measurement, minimum 5, 1.1 band.
- `D:src/lib/legal.ts`: the single legal source, including `D:src/lib/legal.ts#atbEntryFee`.
- `D:src/lib/deadline.ts`: Boston time, the 5:00 pm cut-off, filing-date counting, no
  projected dates in the agent path.
- `D:src/lib/recordCheck.ts#checkRecord`, `D:src/lib/exemptions.ts#exemptionLeads`.
- The `areaSrc` separation of living and gross area, and the per-record `fy`.
- The A-01 v0.2 contracts, fixtures and conservative lookup conclusions.
- The 4,284-parcel filter (`total_value > 0`).

---

## Downstream plans

### A-02: data provenance

- **Files to modify:** `D:scripts/extract.mjs`; new `src/data/manifest.json` (or a
  `provenance` block in `parcels.json`); `D:src/data/index.ts#Vintage` to read it; a new
  test beside `D:shared/tests/alignment.test.ts` or under `src/lib/__tests__/`.
- **Level components to adapt:** the 13 `audit_queries` and the table counts from
  `L:scripts/export-data.py#export`; the data-integrity tests in `L:src/lib/pilot.test.ts`;
  the per-parcel fiscal-year check; the permit privacy rule.
- **Donna functionality to preserve:** the fiscal-year refusal, the `total_value > 0`
  filter, `areaSrc`, the payload shape and dynamic imports, no owner names.
- **Contract mapping:** `DatasetRef` (`local-extract`): `datasetVersion` carries the
  source digest, e.g. `02134.fy2026.sha256-4ec160834d41`; `generatedOn` from the
  manifest; `zips` as today. No contract change (C-9).
- **Dependencies:** none. It goes first.
- **Required tests:**
  - the manifest's counts equal a recount;
  - 4,284 parcels and 144 exclusions;
  - per-parcel FY agreement;
  - no PII field names;
  - no non-finite numbers;
  - no permit free text, or a recorded review.
- **Acceptance criteria:**
  - rebuilding from the same database is byte-identical apart from `generated`;
  - a different database is refused unless explicitly overridden;
  - the audit §2 figures are reproduced from the manifest.
- **Open questions:**
  - Where does the expected hash live?
  - Is `02134.db` ever committed? (Level forbade it.)
  - Keep or drop permit text?

### A-03: deadline hardening

- **Files to modify:** `D:src/lib/deadline.ts`, `D:src/lib/legal.ts` (verified facts
  only), `D:src/lib/caseTrack.ts`, `D:src/lib/ics.ts`, and their tests.
- **Level components to adapt:**
  - the late-decision rule (T-01);
  - input consistency checks (T-03);
  - bill-due-date input (T-04);
  - extension handling (T-05);
  - holiday and observance warnings (T-06);
  - input warnings (T-07);
  - ICS tests (T-08);
  - arithmetic tests (T-09).
- **Donna functionality to preserve:**
  - Boston time and the 5:00 pm cut-off;
  - counting from the filing date;
  - no projected dates in the agent path;
  - the earlier operative date wherever there is doubt;
  - `CalendarDay` values, never timestamps.
- **Contract mappings:**
  - T-04 fits: cite the `bill-due-date` statement in `provenance.inputs`.
  - T-01 needs **C-1**, T-05 needs **C-3**, T-06 needs **C-2**, and T-02 may need **C-4**.

  Until the contract owner decides, the agent path keeps today's behaviour, and the
  safer behaviour ships in the UI only where it does not contradict a published evidence item.
- **Dependencies:** legal verification of T-01, T-02, T-05 and T-06 by a person with a
  cited source. Contract decisions C-1 to C-4.
- **Required tests:**
  - boundaries on the deemed-denial date (before, on, after);
  - a decision before filing;
  - invalid inputs;
  - a bill-due date on a Saturday, Sunday and a verified holiday;
  - the ICS octet fold with `’`, `—` and an astral character;
  - each in UTC, New York, Los Angeles and Tokyo.
- **Acceptance criteria:**
  - no computed date is later than today's computation for the same input, unless
    backed by a verified fact in `legal.ts`;
  - every new legal figure carries its source and `FACTS_CHECKED`;
  - ICS lines are at most 75 octets.
- **Open questions:**
  - Decision date or receipt date?
  - Does the deemed-denial date move for an office closure?
  - Which holidays apply to the Boston Assessing Department?

### A-04: sale screening

- **Files to modify:** `D:scripts/extract.mjs#screenSale` and the sales loop, the
  manifest (counts per reason), extract tests. `D:src/lib/valuation.ts` is **not**
  changed.
- **Level components to adapt:**
  - the related-party flag (S-01), computed in the script;
  - price-per-sq-ft bounds within the training window (S-02);
  - the $20M ceiling (S-03);
  - strict dates (S-04);
  - deterministic, screen-aware dedupe (S-05).
- **Donna functionality to preserve:**
  - the existing reasons;
  - `rank_keep` and confidence handling;
  - excluded sales kept with their reason (so the UI can show them);
  - no sales after the valuation date.
- **Contract mapping:**
  - Screening changes which sales are eligible; `sales-valuation`'s shape is unchanged.
  - Reasons stay in the UI (`excluded`), not in agent evidence (C-8).
  - Fixtures are synthetic and unaffected.
- **Dependencies:** A-02 (manifest and integrity tests); the A-09 harness for S-02.
- **Required tests:**
  - each rule at its boundary;
  - no name in any payload;
  - a dedupe case where the failing copy comes first;
  - manifest counts per reason.
- **Acceptance criteria:**
  - every excluded sale has a reason;
  - counts match the manifest;
  - A-09 reports the effect of the new rules on ranges and verdicts before they ship;
  - no change to `valueBySales`.
- **Open questions:**
  - What is the acceptable false-positive rate for the name-token rule, and who reviews the sample?
  - Should the per-sq-ft bound use the floor area at the time of sale, which the data does not carry?

### A-05: tool registry integration

- **Files to modify:** new backend modules (location as A-05 decides). No change to
  `shared/contracts/` without the contract owner.
- **Level components to adapt:**
  - address normalisation for `lookupParcel` (E-01);
  - the load-once, in-memory map pattern of `L:src/lib/data.ts#PropertySource` (not its interface);
  - run-time payload validation in the spirit of `L:src/lib/data.ts#validateParcels`.
- **Donna functionality to preserve:**
  - the adapters exactly as in `D:docs/AGENT_TOOL_MAPPING.md`;
  - `minimumRequired = 3`;
  - never passing `fallbackFilingDate`;
  - the conservative lookup conclusions;
  - ids and provenance issued only by the registry.
- **Contract mapping:**
  - `DatasetRef` from the A-02 manifest;
  - `filing-deadline` citing a `bill-due-date` statement when present (T-04);
  - nothing from V-02, V-05 or E-03 (contract decisions needed).
- **Dependencies:** A-02 for provenance; A-03 and A-04 where they change outputs. The
  registry can be built against today's core and pick those changes up.
- **Required tests:**
  - every fixture's tool result reproduced by the adapter from synthetic input;
  - the audit §6 search queries;
  - a lookup for a `CM` main record returns an outcome, not an error.
- **Acceptance criteria:**
  - every tool output parses under 0.2;
  - the evidence `datasetVersion` names the source digest;
  - no adapter computes a figure the core does not.
- **Open questions:**
  - Should a search for a condo building (`CM`) point to its units?
  - Where does the backend run, given the `import.meta.env` shim noted in the mapping doc?

### A-09: valuation benchmark

- **Proposal:** an offline, reproducible benchmark that measures, not ranks, the
  estimators on Donna's own sales. It is not an ML replacement for `valueBySales`.
  - **Design:** rolling-origin, out-of-time evaluation. For each valuation date
    January 1 of 2020–2025, take arm's-length sales in the following 6–12 months as
    held-out targets. Value each target's parcel using only sales before that date,
    and compare against its time-adjusted sale price.
  - **Estimators:**
    1. Donna `valueBySales` as it stands;
    2. Level's method (V-01), re-implemented against Donna's types;
    3. a naive neighbourhood median price per sq ft;
    4. optionally, a gradient-boosted model, as a ceiling only.
  - **Metrics:**
    - median absolute percentage error;
    - range **coverage** (the share of targets inside the range);
    - range width;
    - the abstention rate;
    - over-assessment flag precision against the sale price;
    - results by class (CD, R1, R2, R3) and by comparable count.
  - **Experiments:**
    - Donna's interquartile range against Level's ±10% floor (audit §4.2);
    - S-02 and S-08 screening variants;
    - the window and area-band settings.
- **Files:** new `benchmarks/` or `scripts/benchmark.mjs`, outside `src/`. Reads the
  payloads read-only.
- **Contract mapping:** none; offline.
- **Dependencies:** A-02 (pinned data); A-04 (screening variants as switches).
- **Required tests:** deterministic output for a fixed seed and payload; no
  sale-after-valuation-date leakage (a test that injects one).
- **Acceptance criteria:**
  - a written report with every metric and its sample size;
  - no claim that one method is better beyond what the metrics show;
  - any change to `TUNING` or the range convention proposed separately, with the
    benchmark result attached.
- **Open questions:**
  - Is time-adjusted sale price an acceptable proxy for fair cash value?
  - What coverage should a homeowner-facing range achieve: 50% (interquartile) or more?

---

## Recommended sequence

1. **A-02** first: everything else needs pinned, audited data.
2. **A-03** and **A-04** in parallel. A-03 waits on legal verification and contract
   decisions C-1 to C-4; its non-legal items (T-03, T-08, T-09) can go first. A-04's
   S-02 waits on the A-09 harness.
3. **A-05** on the A-01 mappings, consuming the A-02 manifest, and picking up A-03 and
   A-04 outputs as they land.
4. **A-09**: the harness early (it gates S-02 and the range question); the full report
   after A-04.

## Contract decisions needed (for the contract owner, not made here)

| Ref | Question | Raised by |
| --- | --- | --- |
| C-1 | Allow `writtenDenialOn` with `atbCountedFrom: 'deemed-denial'` when the written decision came late? | T-01 |
| C-2 | Make `holidays-not-modelled` conditional once holidays are modelled? | T-06 |
| C-3 | Add an extension statement topic and a "withheld" timeline state? | T-05 |
| C-4 | Is `written-denial-on` the receipt date or the decision date? | T-02 |
| C-5 | Add a basis field (`bill` or `typical-february-1`) to `filing-deadline`? | T-04 |
| C-6 | Add a nominal ATB date beside a rolled one? | X-03 |
| C-7 | Should a homeowner's comparable selection be representable? | V-02 |
| C-8 | Carry screening reasons, permit flags or tax-bill amounts as evidence? | S-07, V-05, E-03 |

C-9 (the source digest in `datasetVersion`) needs no change.
