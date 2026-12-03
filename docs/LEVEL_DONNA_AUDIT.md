# Level–Donna comparative audit (A-00)

This audit compares the original **Level** property-tax tool with **Donna** as it stands
after A-01. Its purpose is to decide which Level components Donna's agentic
architecture should reuse, adapt or leave behind. The decisions themselves, with
priorities and downstream plans, are in [`LEVEL_REUSE_PLAN.md`](LEVEL_REUSE_PLAN.md).

This is analysis only. No implementation code, dataset, contract or fixture was
changed, and the Level repository was only read.

## Baselines

| | Level | Donna |
| --- | --- | --- |
| Repository | `~/codencounsel` (MridhulSharma/codencounsel) | `~/Donna-Property-Tax` (MridhulSharma/donnataxtool) |
| Branch | `feat/level-property-tax-tool` | `core/level-audit` |
| Commit | `19971ba8dad2ce258cc11beab2802a20d3b21b90` (2026-09-27) | `cd84841292e8fa2e575455db310fe88a6fc07959` (`main`: A-01 #4 and CKAN fix #3) |
| Interface baseline | none | A-01 contracts, version **0.2** (`D:shared/contracts/version.ts#CONTRACT_VERSION`) |

## How to read this document

Every finding carries one of three labels:

- **[Verified]**: checked in this audit against source, tests or data, by reading or by
  running code. Reproduction notes are given where the figure came from a query or run.
- **[Inferred]**: a reasonable reading of the code or data that this audit did not
  test directly.
- **[Recommendation]**: what this audit proposes. Decisions are collected in the reuse plan.

Source references use `L:` for Level at `19971ba` and `D:` for Donna at `cd84841`,
in the form `D:<path>#<symbol>`. Every reference in both documents was checked to exist
(see the validation note at the end).

**Data used.** The source database for both projects is the 02134 pilot SQLite file at
`~/Downloads/Copy of 02134.db`. Its SHA-256 is
`4ec160834d4145008ae5dbbfde3d926b682c589027175489b9b194c13e384b7f`, the hash Level
recorded in `L:docs/AUDIT.md`. It was opened **read-only** (`node:sqlite`,
`readOnly: true`) for the counts below. Owner, grantor and grantee names were read only
inside one counting script, to compute Level's name-overlap flag, and no name was
printed or recorded.

---

## 1. Repository inventory

### 1.1 Level at `19971ba`

**[Verified]** One feature commit on top of an initial README commit, 52 tracked files.

| Area | Level |
| --- | --- |
| Stack | Vite 8, React 19, strict TypeScript 6, Tailwind 4, Radix Dialog. Python 3 for preprocessing. Playwright + axe-core for browser tests (`L:package.json`). |
| Structure | `L:src/lib/data.ts` (source adapter), `src/lib/valuation/` (engine, stats, permits), `src/lib/deadlines/` (dates, deadlines, ICS), `src/lib/legal/officialResources.ts`, eight worksheet components, `public/data/*.json`, `L:scripts/export-data.py`, `L:e2e/level.spec.ts`. |
| Data pipeline | `L:scripts/export-data.py#export` opens the database `mode=ro` and writes `parcels`, `search`, `sales`, `history`, `permits`, `meta` and `audit` JSON into `public/data/`, served statically and fetched at run time. |
| Data model | `L:src/types/data.ts#Parcel`, `L:src/types/data.ts#Sale` (with `multiParcel`, `namesOverlap`, `nonMarketDocType`), `L:src/types/data.ts#Permit`, `L:src/types/data.ts#AssessmentHistory`, `L:src/types/data.ts#PilotData`. Missing values are omitted, never zero. |
| Source abstraction | `L:src/lib/data.ts#PropertySource` with one implementation, `StaticPilotSource`, and run-time payload validation (`L:src/lib/data.ts#validateParcels`). |
| Algorithms | Sale screening (`L:src/lib/valuation/engine.ts#saleProblems`, `L:src/lib/valuation/engine.ts#validSales`), weighted similarity (`L:src/lib/valuation/engine.ts#compareProperties`), ranking with a widening rule (`L:src/lib/valuation/engine.ts#rankComparables`), median price per square foot with a ±10% minimum range (`L:src/lib/valuation/engine.ts#estimateValue`), ratio analysis (`L:src/lib/valuation/engine.ts#ratioAnalysis`), permit flags (`L:src/lib/valuation/permits.ts#comparablePermitFlags`). |
| User flow | A four-step worksheet (`L:src/components/Worksheet.tsx`): property and evidence, deadlines, Form 128 preparation, then packet and review. The homeowner can change the selected comparables. A printable packet. Calendar export. |
| Legal and deadlines | `L:src/lib/legal/officialResources.ts#LEGAL_RULES`, `L:src/lib/legal/officialResources.ts#OFFICIAL_LINKS`, `L:src/lib/legal/officialResources.ts#BOSTON_PUBLISHED_DEADLINES` (`LAST_REVIEWED = 2026-09-27`). Deadlines come from **dates the user enters** (`L:src/lib/deadlines/deadlines.ts#calculateDeadlines`), with Massachusetts holidays and Suffolk County observances (`L:src/lib/deadlines/dates.ts#massachusettsLegalHolidays`, `L:src/lib/deadlines/dates.ts#suffolkObservances`). |
| Tests | Vitest: `engine.test.ts`, `deadlines.test.ts`, `data.test.ts`, `pilot.test.ts` (real-data integration). Playwright: `L:e2e/level.spec.ts` (full workflow, keyboard, axe at 375/768/1024/1440 px, print, storage, failure recovery). Statically counted: 77 test declarations across the four unit files plus 4 browser tests; `it.each` expands some. **Not run in this audit** (no `node_modules` in the Level checkout, and installing would modify it); the independent review ran the unit tests, 118/118, under Donna's Vitest (see *Independent review evidence*). |
| Limitations (its own README) | Allston/02134 only; no dollar adjustments for size, age, condition or time; sale screening does not establish arm's-length status; distances from polygon centres; FY2027 records absent. |
| Dependencies | 3 runtime (`react`, `react-dom`, `@radix-ui/react-dialog`), 17 dev. |

### 1.2 Donna at `cd84841`

**[Verified]**

| Area | Donna |
| --- | --- |
| Stack | Vite 8, React 19, TypeScript 6, Tailwind 3, Radix Label, `pdf-lib` (Form 128 fill), `zod` 4.6.7 pinned (contracts). Node ≥ 22.5 for `node:sqlite` (`D:package.json`). |
| Structure | `D:src/lib/` (analysis and legal core), `src/consoles/` (eight numbered consoles), `src/data/` (bundled payloads, imported dynamically), `D:scripts/extract.mjs`, `D:scripts/check-source.mjs`, `shared/contracts/` and `shared/fixtures/` (A-01), and the `docs/AGENT_*.md` contract documents. |
| Data pipeline | `D:scripts/extract.mjs#main` reads `02134.db` at the project root (read-only) and writes `parcels.json`, `sales.json` and `details.json` into `src/data/`. The citywide records come live from Analyze Boston (`D:src/lib/ckan.ts#resolveAssessmentResource`, `D:src/lib/live.ts#mapRow`), which carry no sale prices. |
| Data model | `D:src/lib/types.ts#Property` (with `fy` and `areaSrc` on every record), `D:src/lib/types.ts#Sale` (`armsLength` with one `note`), `D:src/lib/types.ts#Permit`, `D:src/lib/types.ts#CompactRow`. The dataset label is `D:src/data/index.ts#Vintage`. |
| Algorithms | Regression-measured sales comparison with credibility gates and a fallback (`D:src/lib/valuation.ts#valueBySales`, `D:src/lib/valuation.ts#fitMarketModel`, `D:src/lib/valuation.ts#TUNING`); equity comparison as supporting material (`D:src/lib/assess.ts#assess`); confidence scoring (`D:src/lib/confidence.ts#scoreConfidence`); record checks (`D:src/lib/recordCheck.ts#checkRecord`); exemption leads (`D:src/lib/exemptions.ts#exemptionLeads`); grounds triage (`D:src/lib/triage.ts#rankGrounds`). |
| User flow | Consoles 01–08 on the Tool page; a Form 128 PDF fill that leaves the signature and opinion of value blank (`D:src/lib/packet.ts#buildEvidencePacket`); a navigator referral and `#/review` path (`D:src/lib/referral.ts#buildReferral`); case tracking (`D:src/lib/caseTrack.ts#caseStatus`). |
| Legal and deadlines | `D:src/lib/legal.ts` is the single source (`D:src/lib/legal.ts#FACTS_CHECKED` = 2026-11-15, `D:src/lib/legal.ts#atbEntryFee`, `D:src/lib/legal.ts#GROUNDS`, `D:src/lib/legal.ts#DISPROPORTIONATE_WARNING`). Deadlines: `D:src/lib/deadline.ts#nextFilingDeadline` (February 1, weekend roll, 5:00 pm Boston cut-off) and `D:src/lib/deadline.ts#appealTimeline` (counted from the filing date). |
| Agent interface | A-01 v0.2: tool requests and results, thirteen evidence types with fixed provenance, claims, verification binding and events (`D:shared/contracts/index.ts#safeParseContract`). 39 synthetic fixtures. |
| Tests | 582 tests (115 app, 467 shared) passing in UTC, New York, Los Angeles and Tokyo after the A-01 integration. Component tests run in happy-dom (`D:src/__tests__/accessibility.test.tsx`). No browser (Playwright) tests. |
| Limitations (its own docs) | Local records cover ZIP 02134 only; citywide records carry no sales; holidays not modelled (`D:docs/AGENT_TOOL_MAPPING.md`). |
| Dependencies | 5 runtime, 14 dev. |

### 1.3 Architectural difference in one sentence

**[Verified]** Level is a self-contained worksheet that computes on demand from static
files and lets the homeowner steer the analysis. Donna is a deterministic analysis core
with a typed agent contract on top, built so that a future model can call tools
whose outputs are verified before anything is shown.

So Level's code can rarely be moved across as it stands. What transfers are its
**rules, checks and tests**, re-expressed against Donna's types and the A-01 contracts.

---

## 2. Data provenance (Phase 2A)

### 2.1 Sources, versions and coverage

**[Verified]**

| | Level | Donna |
| --- | --- | --- |
| Source file | `~/Downloads/Copy of 02134.db` (hash recorded in `L:docs/AUDIT.md`) | `02134.db` at the project root (`D:scripts/extract.mjs`); **no hash recorded anywhere** |
| Fiscal year | `MAX(fiscal_year)` = 2026; per-parcel `fiscalYear` set only where the parcel's value equals its FY2026 history row | `MAX(fiscal_year)` = 2026; the extract refuses to run if fewer than 90% of valued parcels agree with that year's history |
| Valuation date | derived at run time as January 1 before the fiscal year | written into the payload: `valuationDate: 2025-01-01` |
| Extraction timestamp | none in `meta.json` | `generated: 2026-11-15` in `parcels.json` |
| Source attribution | prose in `meta.json` (`source`) | `D:src/data/index.ts#Vintage` (`fy`, `valuationDate`, `generated`, `zips`); A-01 `DatasetRef` (`D:shared/contracts/case.ts#DatasetRef`) |
| Coverage | 4,428 parcels, ZIP 02134 | 4,284 parcels, ZIP 02134 |
| Assessment history | FY2012 onward, every year: 64,453 rows | the 8 most recent years per parcel: 33,634 rows (earliest shipped FY2017) |
| Permits | since 2016-01-01, all: 7,501 permits on 1,248 parcels; **no free text** | since `fy − 8` = 2018-01-01, at most 12 per parcel: 3,963 permits, **each with up to 120 characters of free text** |
| Sales | 1,428 (`rank_keep = 1`, linked, since 2019-01-01, deduplicated), flags attached | 5,338 (linked, all dates, deduplicated), 2,187 marked arm's length, each with a reason |
| Audit record | `L:docs/AUDIT.md` and `public/data/audit.json`: table row counts, 13 quality queries, export counts | console output from `npm run data` only; nothing is persisted |

The source database also carries its own `qa_counts` table (28 key/value rows, e.g.
`sales_total=11493`, `sales_kept=9799`, `sales_registry_deed=8232`). Neither project
surfaces it.

### 2.2 The parcel-count difference: 4,428 versus 4,284

**[Verified]** The 144-parcel difference is fully explained, and it is a deliberate filter,
not missing data.

1. Every one of Donna's 4,284 parcel ids is in Level's 4,428. Donna has nothing Level lacks.
2. All 144 Level-only parcels have land use **`CM`** and an assessed `total_value` of
   **0**. In the database, `parcel` has exactly 144 rows with no positive
   `total_value`, all of them `lu = 'CM'`, and there are 144 `CM` rows in total, none
   with a positive value.
3. Donna's extract selects `WHERE total_value > 0` (`D:scripts/extract.mjs#main`).
   Level's exporter selects every parcel (`L:scripts/export-data.py#export`).

**[Inferred]** `CM` in Boston's assessing data is the condominium "main" record: the
building-level parent of the individually assessed unit records (`CD`). It carries no
value of its own because the units do. Excluding it is correct for valuation, because a
zero-value record is never a subject or a comparable. It does mean a search for a condo
building's main record finds nothing in Donna, though the units are found.

**[Verified]** The shared data agree. On the 4,284 shared parcels, Donna's `tv`, `lot`
and `yr` equal Level's `totalValue`, `landSf` and `yearBuilt` with **0** disagreements.
Recomputing Donna's sale rules read-only against this database reproduces Donna's
shipped payload exactly: 5,338 sales, 2,187 arm's length. So Donna's shipped data was
built from a database with this content, although no record proves it was this file.

**[Recommendation]** The larger dataset is not the better one here. Keep Donna's filter,
and record the 144 excluded rows and the reason in a provenance manifest (A-02).

### 2.3 Reproducibility and quality indicators

**[Verified]**

- Both pipelines open the database read-only and are deterministic, apart from Donna's
  `generated` date and the order of SQLite rows that tie on `sale_date` (§3.2).
- **Neither** pipeline pins its input in a machine-checkable form. Level records the
  hash in prose; Donna records nothing, so a rebuild against a different `02134.db`
  would produce a differently labelled payload with no warning.
- Level's 13 quality queries (`L:scripts/export-data.py#export`, `audit_queries`) are
  reproducible against this database. Donna computes none and persists none.
- Donna's fiscal-year check is aggregate (90% agreement). On this database agreement is
  100%: Level's `pilot.test.ts` asserts it parcel by parcel, and Level's audit records
  0 mismatches. Under Donna's rule, up to 10% of parcels could be labelled FY2026
  without their value being FY2026's.

### 2.4 Privacy

**[Verified]**

- Neither project ships owner names, mailing addresses, or grantor and grantee names.
- **Permit text differs.** Level deliberately exports no permit narrative
  (`L:CLAUDE.md`: "never export … free-text permit narratives"). Donna ships the
  first 120 characters of `description`, or else `permittypedescr`, for every permit
  (3,963 texts). A pattern scan found no email-like or phone-like strings, but a
  regular expression cannot rule out personal names in free text.
- The A-01 contracts already treat permit text as untrusted (`permit-text-untrusted` in
  `D:shared/contracts/evidence.ts#Limitation`), but that is about prompt injection, not PII.

**[Recommendation]** A-02 should either drop permit free text or review it for names
before publication. See the reuse plan, item D-04.

---

## 3. Comparable sales (Phase 2B)

### 3.1 Screening rules side by side

**[Verified]** Level screens in two places: flags written by the exporter, then
`L:src/lib/valuation/engine.ts#saleProblems` at run time. Donna screens once, in
`D:scripts/extract.mjs#screenSale`.

| Rule | Level | Donna |
| --- | --- | --- |
| Missing price | rejected | the row is not selected (`sale_price IS NOT NULL`) |
| Nominal price | `< $10,000` rejected | `≤ $10,000` marked not arm's length |
| Extreme price | `> $20,000,000` rejected | none |
| Price per sq ft | outside **$100–$2,500** per *current* living area rejected | none |
| Foreclosure, confirmatory, master deed | rejected | marked not arm's length |
| Low-confidence linkage | rejected | marked not arm's length |
| `rank_keep = 0` | excluded at export | marked not arm's length |
| Related parties | **name-token overlap** between grantor and grantee, computed at export; names never shipped (`L:scripts/export-data.py#name_tokens`) | none |
| Multi-parcel deed | shared `book_page` across parcels (`multiParcel`) | none |
| Invalid date | strict calendar check (`L:src/lib/deadlines/dates.ts#isValidIsoDate`) | `YYYY-MM-DD` prefix only |
| Missing floor area | rejected (living area only) | kept; gross area used where living area is missing, and never mixed (`areaSrc`) |
| Duplicates | `(pid, date, price)`: at export after the `rank_keep = 1` filter, and again at run time in sale-id order | `(pid, date, price)`, ordered by `sale_date DESC` with ties unordered, **before** screening |
| Reasons | every applicable reason kept | one `note` |
| After the valuation date | excluded | excluded (`D:src/lib/valuation.ts#buildObservations`) |

### 3.2 What Level's extra screens would change in Donna

**[Verified]** Applying Level's extra rules to Donna's 2,187 arm's-length sales:

| Level rule | Donna sales it would also flag, all dates | Sales 2023-01-01 onward |
| --- | ---: | ---: |
| Name-token overlap | 125 | 10 |
| Price per sq ft outside $100–$2,500 | 483 | 9 |
| Over $20,000,000 | 6 | 2 |
| No living area | 21 | 1 |
| Multi-parcel deed | 0 | 0 |
| **Any of these** | **581** | **20 of 307** |

How to read this:

- **Price per square foot uses today's floor area.** Most of the 483 are old sales,
  priced in an earlier market against a floor area recorded later. Applied to all
  dates, this rule rejects history rather than errors. Near the valuation date it
  flags 9.
- **The multi-parcel rule finds almost nothing on this database.** 114 references are
  shared across parcels:
  - 87 come from the low-confidence `property_lookup` source, which Donna already excludes;
  - 26 are PDF file names (Level ignores these);
  - 1 is a registry deed reference (`NNNNN/NNN`), out of 8,232.

  Level's own 1,428 exported sales carry 0 multi-parcel flags, and none of Donna's
  arm's-length sales would be flagged.
- **Name-token overlap is a heuristic.** Level labels it "not proof". Common surname
  tokens produce false positives, and an unrelated buyer who uses a nominee trust is
  missed. It is a signal for review, not proof that a sale was not at arm's length.
  It is still the only related-party signal either project has.
- **What the counts show.** They measure how many observations each rule would touch.
  They do **not** show that excluding those sales improves valuation accuracy. That
  needs evaluation (reuse plan, A-04 part 2 and A-09 Track A).
- **Duplicate order.** In this database, none of the 1,052 duplicate groups has a kept
  row that fails the screen while a duplicate passes, so Donna loses no sale today. The
  rule still depends on SQLite's row order for ties, so a rebuilt database could change
  which copy is kept.

### 3.3 Selection, ranking and minimums

**[Verified]**

| | Level | Donna |
| --- | --- | --- |
| Class | same `lu` **and** same `lu_desc` | same `lu`, same `areaSrc` |
| Size band | ±30% (12 months), widened to ±50% (24 months) if fewer than 3 | ±25% at every window |
| Age | similarity term only (scale 100 years) | ±15 years, when both are known |
| Distance | similarity term; excluded beyond 2 miles | excluded beyond 1 mile |
| Window | 12 months, else 24 | 12, 24, 36, then 48 months, widening until 3 parcels qualify |
| One sale per parcel | latest eligible | most recent eligible |
| Ranking | weighted similarity over 9 dimensions, missing ones dropped from the denominator | `similarity()`: area gap, distance, recency and net adjustment |
| Minimum | 3 to estimate; "Strong" needs 5 | 3 (`TUNING.minComps`, pinned as `SALES_MINIMUM_COMPARABLES`) |
| Maximum | 5 suggested, 15 alternatives | 8 in the grid |
| Manual selection | yes: tick boxes, up to 5 (`L:src/components/Worksheet.tsx`) | no |

**[Verified]** In the supported residential classes, only `R3` has more than one
`lu_desc` in this database (2). Level's description gate matters mainly for
non-residential classes, which neither tool values.

---

## 4. Valuation (Phase 2C)

### 4.1 Method

**[Verified]**

| | Level `estimateValue` | Donna `valueBySales` |
| --- | --- | --- |
| Unit of comparison | price per sq ft of each comp, unadjusted | each sale adjusted to the subject and to January 1 |
| Adjustments | none ("no dollar adjustments", `L:README.md`) | time, floor-area elasticity, age and condition, **measured** by log-linear regression (`D:src/lib/valuation.ts#fitMarketModel`) |
| Credibility gate | none needed | ≥ 30 training sales, R² ≥ 0.35, elasticity 0.2–1.3, annual trend −15% to +25% |
| Fallback | none | two-parameter time trend plus price per sq ft (≥ 15 sales), else unadjusted; the reason is stated (`model.note`) |
| Central figure | median ppsf × subject area, rounded to $1,000 | median adjusted price |
| Range | `min(P25, 0.9·median)` to `max(P75, 1.1·median)` × area: **at least ±10%** | P25 to P75 of adjusted prices: **no minimum width** |
| Verdict | text; the range is called "informational" | `overAssessed` only when the assessment is above the top of the range |
| Evidence quality | Limited / Moderate / Strong from CV, comp age, missing dimensions, mean similarity | `scoreConfidence`: none / weak / moderate / strong from count, dispersion, distance, recency, modelled |
| Insufficient data | `undefined`, with the widening disclosed | `insufficient-sales` with `found`, `needed` and near misses |

### 4.2 The same parcels through both engines

**[Verified]** Both engines were run **unmodified**, each on its own shipped data
(bundled with esbuild into a scratch directory; neither repository was written to):

| Parcel | Class | Assessed (FY2026) | Level range (central) | Level basis | Donna range (indicated) | Donna basis |
| --- | --- | ---: | --- | --- | --- | --- |
| `2100566042` (Level's demo) | CD | $494,400 | $521,000–$637,000 ($579,000) | 5 comps, 12 months, "Strong" | $600,989–$681,067 ($617,190) | 8 comps, 12 months, regression-adjusted |
| `2201050000` (Donna's example) | R1 | $902,600 | $810,000–$1,073,000 ($901,000) | 3 comps, 12 months, "Moderate" | $840,358–$886,531 ($879,448) | 3 comps, **36 months**, time-adjusted only |

- On `2100566042` both put the assessment below the range, though Donna's range sits
  about $60,000–$80,000 higher.
- On `2201050000` the **verdicts differ**. Donna reports the assessment **above** its
  range, by $16,069. Level's range contains it.

The difference comes from range width (Level's ±10% floor against Donna's interquartile
range on 3 values), from the window (12 against 36 months) and from the comparables chosen.

**This does not show either method is more accurate.** Two parcels are not a sample,
and there is no ground truth here. It does show that the range convention alone can
decide whether a homeowner is told their assessment is high. That is the central
question for A-09.

**[Verified]** Neither range is a calibrated predictive interval. Donna's is the
interquartile spread of adjusted comparable prices; Level's is that spread widened to at
least ±10%. How often either contains the value is unmeasured.

### 4.3 Existing validation

**[Verified]**

- Level's tests check ranking monotonicity, screening, the minimum, the ±10% floor, the
  quality labels and one real-data demo range (`L:src/lib/pilot.test.ts`: $521,000–$637,000).
- Donna's tests check screening, class, time trend recovery, refusal on thin data,
  recovery of a known value from synthetic sales, the above-range rule and one sale per
  parcel (`D:src/lib/__tests__/valuation.test.ts`).
- **Neither** measures predictive accuracy against held-out sales, or how often the true
  value falls inside the range.

### 4.4 What the data can and cannot support for evaluation

**[Verified]** `assessment_history` has four columns: `pid`, `fiscal_year`,
`assessed_value` and `land_use`. Floor area, condition, remodel year, rooms and
coordinates exist **only as of the current extract**. 170 parcels in the classes valued
(CD 115, R1 16, R2 23, R3 16) record a remodel year after 2020.

Holding out sales by date therefore does not reproduce what was knowable at the time:
an older sale would be valued with characteristics recorded later. With this data:

- a **retrospective sensitivity comparison** is possible, which compares how methods,
  screens and range conventions behave under current characteristics;
- a **historical predictive benchmark** is not, because it needs dated characteristic
  snapshots that the source does not hold.

The reuse plan's A-09 section defines both tracks and their requirements.

---

## 5. Deadlines and legal information (Phase 2D)

### 5.1 Behaviour

**[Verified]**

| Question | Level | Donna |
| --- | --- | --- |
| Filing deadline source | the **first actual bill's due date, entered by the user**; nothing is inferred from the fiscal year (`L:src/lib/deadlines/deadlines.ts#calculateDeadlines`, test "does not guess from fiscal year") | assumed **February 1**, weekend-rolled (`D:src/lib/deadline.ts#nextFilingDeadline`); the copy says to confirm the bill |
| Clock time | none | 5:00 pm Boston (`D:src/lib/legal.ts#FILING_CUTOFF_HOUR_ET`), rendered in Boston time |
| Weekends | rolled forward under G.L. c. 59 § 59 | rolled forward (`D:src/lib/deadline.ts#rollToBusinessDay`) |
| Holidays | Massachusetts legal holidays computed, with Sunday observance | not modelled; `holidays-not-modelled` is a mandatory limitation |
| Suffolk observances (17 March, 17 June) | a warning and a "safer" earlier date | none |
| Assessors' period | filing + 3 calendar months, clamped | the same (`D:src/lib/deadline.ts#appealTimeline`, `D:src/lib/deadline.ts#addMonths`) |
| Written extension | stops inferred dates | not represented |
| Decision date | the assessors' **decision (action) date** | the day a written denial was **received** (`D:shared/contracts/case.ts#HomeownerStatement`, `written-denial-on`) |
| Decision after the deemed-denial date | ignored: counted from the earlier deemed denial, with a warning | **counted from the later written denial** |
| Decision before filing | withholds the ATB date | not checked in `appealTimeline`; refused by the A-01 evidence schema |
| Invalid input | withholds dependent dates, with a warning | `parseISO` rejects; nothing falls back silently |
| ATB date | +3 months, rolled under ATB Rule 1.36 | +3 months, **not rolled** |
| Late-notice extension (§ 65C) | not represented | a constant, explicitly never relied on (`D:src/lib/legal.ts#ATB_LATE_NOTICE_EXTENSION_MONTHS`) |
| Filing after the deadline | a warning | not checked (`caseStatus` reports only a closed ATB window) |
| Bill year differs from the fiscal year | a warning | none |
| Calendar export | `L:src/lib/deadlines/ics.ts#buildIcs`, with tests | `D:src/lib/ics.ts#buildIcs`, **untested** |
| ATB fee | not computed; links the schedule | `D:src/lib/legal.ts#atbEntryFee`, tested |
| Form 128 | a link to the DOR PDF, and a worksheet | a bundled PDF filled with `pdf-lib`, signature and opinion of value left blank |

### 5.2 Which behaviours are conservative

**[Recommendation, legal verification required]** "Conservative" here means
*never shows the homeowner a date later than the true one*.

- **Conservative in Level; Donna lacks it:**
  - not counting from a late decision;
  - withholding dates on inconsistent input;
  - stopping inferred dates when an extension was agreed;
  - flagging a bill year that differs from the fiscal year;
  - using the date printed on the bill rather than an assumed February 1.
- **Less conservative in Level:** rolling holidays and Rule 1.36 weekends moves dates
  **later**. Donna's unrolled ATB date is the earlier, safer date. If rolling is
  adopted, it should be shown as information beside the earlier date, not in its place.
- **A semantic question that changes dates.** Level counts the ATB period from the
  decision date; Donna counts from the day a denial was received. If the statute runs
  from the decision date, counting from receipt shows a **later** date than the true
  one. This audit does not decide the law. It flags the point for verification before
  A-03 changes anything.

No Level legal fact or date should be copied into Donna. That includes the holiday
list, Juneteenth, the Suffolk observances, Rule 1.36, the published FY2027 deadline, and
Level's statement that payment is required when the tax exceeds $5,000. Each needs
verifying against its source first, and only then belongs in `D:src/lib/legal.ts`
with `FACTS_CHECKED` updated.

### 5.3 A verified defect in Donna's calendar export

**[Verified]** `D:src/lib/ics.ts` says lines are folded at 75 octets, but `fold()`
counts UTF-16 code units.

Run from a scratch script with text containing `’` and `—` (both appear in Donna's
copy) plus emoji:
- 6 of 21 lines exceeded 75 octets, the longest at 148;
- 2 folds split a surrogate pair.

Level's test "folds UTF-8 lines at 75 bytes" (`L:src/lib/deadlines/deadlines.test.ts`)
would catch this. RFC 5545 says lines SHOULD NOT exceed 75 octets, and most calendar
clients tolerate longer ones, so the severity is low. Splitting a surrogate pair
corrupts text, but only with astral characters, which Donna's copy does not use today.

---

## 6. Property evidence (Phase 2E)

**[Verified]** The mapping to the A-01 interfaces, by evidence type in
`D:shared/contracts/evidence.ts`:

| Evidence | Level | Donna | A-01 mapping |
| --- | --- | --- | --- |
| Assessment history | FY2012+, table and chart | 8 years; the jump check uses the last two | `assessment-history`: Donna's maps directly; Level's longer history fits the same shape (`fiscalYear`, value) |
| Record discrepancies | a generic "Does this information look correct?" prompt plus complexity flags | `checkRecord`: area outlier, condition, remodel, permit and remodel, jump, missing residential exemption | `record-checks` (structured `RecordCheckId`); Level adds nothing the schema lacks |
| Permits | structured fields, significance rule (work type or ≥ $25,000), comparable permit window | free text plus work type, value and square feet; used for the remodel check | `permits` (with `permit-text-untrusted`); Level's comparable-permit flag has **no field** in `sales-valuation` |
| Exemptions | a link only; tax bill with residential exemption amount (`TaxBill.residentialExemption`) | `exemptionLeads`, record and statement based | `exemption-leads`; Level's tax-bill amounts have **no evidence type** |
| Comparable sales | selected comps with similarity reasons and missing dimensions | adjusted comps with the adjustment grid | `sales-valuation` carries comps (pid, date, price, adjusted price, months, miles); similarity reasons and screening reasons are not carried |
| Ratio analysis | `ratioAnalysis` (≥ 3 same-year ratios) | `assess` (≥ 5, class, area and distance bounds, 1.1 noise band) | `equity-comparison`; Level's ratio has no counterpart and would support only the high-bar ground |
| Unavailable data | "not recorded"; FY2027 not present; never presents FY2026 as FY2027 | `parcel-lookup-outcome` with per-source status and conservative conclusions | A-01 is stricter than Level here |
| Lookup and search | normalised addresses, whole-token numbers, 12 results (`L:src/lib/data.ts#normalizeAddress`, `L:src/lib/data.ts#searchIndex`) | substring match (`D:src/lib/local.ts#searchLocal`) plus live CKAN | inside the `lookupParcel` adapter; no contract change |

**[Verified] Search.** On Donna's own parcel list:

| Query | Donna substring matches | Level-normalised matches |
| --- | ---: | ---: |
| `59 Brighton Avenue` | 0 | 8 |
| `59 brighton avenue unit 59-3` | 0 | 1 |
| `3 westford street` | 0 | 2 |
| `3 westford st` | 3 (including `13 …`) | 2 |

A homeowner who types a street suffix in full finds nothing in Donna's local records.

---

## 7. Testing (Phase 2F)

**[Verified]**

| Kind | Level | Donna |
| --- | --- | --- |
| Unit | engine, dates, deadlines, ICS, search | valuation, assess, stats, deadline, legal fees, packet, Form 128, CKAN, case tracking, outreach |
| Data integrity | `L:src/lib/pilot.test.ts`: parcel count, per-parcel history alignment, no PII field names, no non-finite numbers, demo range | `D:shared/tests/alignment.test.ts`: parcel ids valid, no fixture id is real, valuation date on January 1; **no count, PII or history checks** |
| Numerical regression | the demo range pinned at $521,000–$637,000 | the synthetic recovery test; no real-parcel pin (the C-04 golden cases are Rabia's, outside this branch) |
| Deadline boundaries | weekend, holiday, Sunday observance, month-end clamp, leap day, extension, late decision, decision before filing, invalid input | weekend roll, month-end clamp, leap day, year rollover, Boston cut-off at 4 pm and 6 pm, filing-date counting, all in three time zones |
| ICS | escaping, CRLF, UTF-8 folding, UID injection | none |
| Browser | Playwright: full workflow, keyboard, axe at 4 widths, print, storage, recovery | happy-dom component and accessibility tests; no real browser |
| Contracts | none | 467 shared tests, two independent audit suites |

**Tests that must not be copied as they are:**

- `L:src/lib/deadlines/deadlines.test.ts` cases asserting holiday dates, Rule 1.36 or the
  published FY2027 date (unverified legal facts).
- `L:src/lib/pilot.test.ts`'s parcel count of 4,428 (Donna's correct count is 4,284).
- `L:src/lib/valuation/engine.test.ts` cases asserting the ±10% floor or the quality
  labels (an incompatible valuation method).
- Any e2e assertion against Level's UI text.

---

## 8. Contract compatibility (A-01 v0.2)

**[Verified]** These are the points where adopting a Level behaviour would hit a 0.2
rule. None is changed here. Each is for the contract owner to decide.

| # | Level behaviour | 0.2 rule it meets | Effect |
| --- | --- | --- | --- |
| C-1 | Do not count from a written decision that came after the deemed-denial date | `AppealTimelineEvidence`: "Counted from the written denial exactly when there is one" (`D:shared/contracts/evidence.ts#AppealTimelineEvidence`) | The conservative date **cannot be represented**. A record with `writtenDenialOn` set and `atbCountedFrom: 'deemed-denial'` is refused. |
| C-2 | Model holidays | `FilingDeadlineEvidence` requires `holidays-not-modelled` (`D:shared/contracts/evidence.ts#FilingDeadlineEvidence`) | Once holidays are modelled, the mandatory limitation would be false. |
| C-3 | A written extension stops inferred dates | `HomeownerStatement` has no extension topic; `TimelineComputed` has no "withheld" state | It cannot be recorded or represented. |
| C-4 | Count from the decision (action) date | `written-denial-on` is defined as the day a denial was **received** | The semantics differ (§5.2); a definition change at most, after legal review. |
| C-5 | Deadline from the bill's due date | `bill-due-date` exists as a statement; `filing-deadline` can cite it in `provenance.inputs`, but `data` has no field saying whether the date came from the bill or from the February 1 rule | It works, but the basis is visible only by inspecting inputs. |
| C-6 | ATB date rolled by Rule 1.36 | `TimelineComputed` has `atbPetitionBy` only, with no nominal or rolled pair | A rolled date would replace the earlier one. |
| C-7 | Manual comparable selection | `valueBySales` takes `{ parcelId, fiscalYear }` only | A homeowner's selection cannot reach the tool; the result would not be the tool's. |
| C-8 | Screening reasons, similarity reasons, comparable permit flags, tax-bill amounts | no fields in `sales-valuation`; no tax-bill evidence type | Shown in the UI only, not as agent evidence. |
| C-9 | A provenance record for the dataset | `DatasetRef.datasetVersion` allows `[a-z0-9._:-]{3,128}` | **Compatible**. A source digest alone does not identify the dataset, because different extraction rules give different artifacts from one source. `datasetVersion` should therefore name the **extracted artifact**, backed by a manifest recording source digest, extraction revision, rules version and output digests. A version such as `local-extract.fy2026.r1.<artifact digest prefix>` fits, with no contract change. |

---

## 9. Remaining uncertainties

- This audit did not run Level's tests: the Level checkout has no `node_modules`, and
  installing would modify it. The independent review recorded below ran its unit tests
  in a separate workspace. Level's native build and its Playwright browser tests have
  not been run by either.
- The A-09 historical predictive benchmark (Track B) is not feasible with the current
  data (§4.4).
- The `CM` meaning in §2.2 is inferred from the data pattern, not from a City data
  dictionary.
- Donna's `02134.db` is not present in the checkout. That Donna's payload was built
  from **this** file is inferred from an exact reproduction of its counts and fields,
  not proven.
- The legal points in §5.2 (decision date semantics, holidays, Rule 1.36, the payment
  threshold) are **unverified** by this audit.
- The valuation comparison in §4.2 covers two parcels. It shows disagreement, not accuracy.
- Permit free text was scanned for email and phone patterns only; names cannot be
  excluded by pattern.

## Independent review evidence

An independent Codex review of commit `0aac646` reported:

- It independently reproduced the key data findings: the parcel-count explanation, the
  payload reproduction, and the screening counts.
- It ran Level's unit tests, **118 of 118 passing**, in a temporary workspace. Those tests
  ran under **Donna's Vitest 3.2.7**, not the Vitest 5 stack Level's `L:package.json`
  declares, so the result shows the tests pass under that runner, not under Level's own
  toolchain.
- Level's native build and its browser (Playwright) tests were **not** executed.

It also raised four corrections, made in this revision:

1. the A-09 evaluation design (§4.4 and the reuse plan);
2. Donna's cross-class equity fallback;
3. consistent evaluation of screening choices;
4. dataset identity beyond the source digest.

## Validation note

Every `L:` and `D:` reference in this document and in `LEVEL_REUSE_PLAN.md` was checked by
a script: each path exists at the stated commit, and each `#symbol` appears in that file.
Figures were reproduced as described in each section.
