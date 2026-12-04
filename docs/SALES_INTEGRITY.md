# A-04a: comparable-sales integrity

A-04a corrects input integrity and selection correctness. It does not adopt new
price, price-per-square-foot, age, distance, related-party or appraisal thresholds.
Shared contracts remain at 0.2. Real artifacts, their manifest and extraction rules
are unchanged.

## Demonstrated defects and corrections

The baseline `buildObservations` accepted `2024-02-30` (JavaScript normalized it),
accepted zero prices into comparable selection, and admitted an invalid-date
observation with a NaN time difference. Repeated rows inflated model training:
40 copies of one transfer were counted as 40 training sales, although comparable
selection later counted only one parcel. Repeated pool entries had the same
training problem. Same-date selection ties depended on input order. A nominal
12-month lookback using 30.436875 days per month excluded January 1 of the previous
year across a leap year.

`src/lib/salesIntegrity.ts` now provides:

- `calendarTime(day)`: exact YYYY-MM-DD validation and UTC midnight arithmetic.
  No whitespace removal, timestamp truncation, impossible-day normalization or
  local-time conversion. Gregorian leap-year rules apply; year 0000 is refused.
- `usableSalesProperty(property)`: canonical ten-digit parcel IDs (leading zeros
  retained), known nonempty class, compatible recorded area source, finite usable
  area, safe nonnegative assessment, finite nonnegative optional annual tax, valid optional year/condition/coordinates,
  fiscal year and source kind. The existing >200 sq ft analytical floor is retained.
  Missing area remains missing; zero/negative/invalid area is not substituted.
- `screenParcelSales(sales, cutoff)`: eligible rows and row-level exclusion reasons.
  Prices must be positive safe integer dollars. Source classification remains a
  boolean; deed type and notes remain source strings or null. No values are repaired.
- `inSaleWindow(day, cutoff, months)`: inclusive calendar-month boundaries, with
  month-end clamping (March 31 minus one month is February's last day).

The valuation path uses these checks before either regression or fallback
selection. It excludes sales after the cutoff, invalid property snapshots,
wrong-year pool records, duplicate observations and unresolved conflicts. The
exported `fitMarketModel` also removes repeated/conflicting observation identities
and refuses unusable training records. Pass its optional valuation date for exact
calendar-year training boundaries; `valueBySales` always does. Without that date,
its existing elapsed-month input convention remains available for legacy callers.

The regression time variable still uses elapsed UTC days / 30.436875. Its
coefficients, credibility checks, six-year training span, 30-sale regression and
15-sale trend minimums, 12/24/36/48-month widening sequence, three-parcel minimum,
eight-comparable cap, area/year/distance bands, ranking formula and quartile range
method are preserved. Calendar selection boundaries are corrected without retuning
those settings. Comparable ranking ties now break on parcel ID; training rows have
a stable parcel/date order. A parcel still contributes its most recent eligible
sale to the comparable grid; distinct repeat sales remain available for training.
The subject remains excluded from the comparable grid; its prior sale can still
participate in the existing training pool. A-09 must remove the evaluation target
transaction when constructing benchmark inputs. There is no new cross-class sales fallback. Existing equity fallback is unchanged.

## Transaction identity and classification

The compact payload retains parcel, calendar day, price, deed type, source-derived
arm's-length screening decision and its note. It contains no sale ID, deed book/page,
source-row ID, buyer or seller names. A date/price fingerprint is not a definitive
legal transaction identity.

Within each parcel:

1. Reject unusable rows and sales after the valuation cutoff.
2. Group by exact calendar day and price. Collapse identical copies before training.
3. Conflicting deed types or screening metadata within that fingerprint are withheld.
   An explicitly superseded copy may yield to a same-price, same-deed active copy.
   This uses the existing extraction's exact superseded-record note; it does not
   infer relationships or change a source classification.
4. Separately priced, source-excluded transfers retain their own exclusion reason.
   They do not discredit a qualifying sale on that day. In particular, a nominal
   transfer is not automatically a conflicting record of a market sale.
5. Multiple otherwise eligible prices for one parcel/day are ambiguous without
   transaction IDs. Withhold those candidates rather than arbitrarily selecting a
   price. `ambiguous-transaction` is an integrity limitation, not a declaration that
   either transaction was non-arm's-length. Different-day repeat sales are retained.
6. Duplicate property snapshots cannot multiply coverage. Conflicting snapshots
   with the same parcel ID are withheld. Input arrays and source records are not
   mutated.

`screened-out`, `invalid-record`, `after-cutoff`, `duplicate`,
`conflicting-transaction` and `ambiguous-transaction` are internal diagnostics,
not new contract limitations. The existing user-facing excluded-transfers list
contains valid, source-screened-out records only; invalid records are never shown
as established sales. The registry still issues its usual valuation or
insufficient-sales evidence. An insufficient result contains no estimate.

No buyer/seller name-based rule is introduced. An uncertain note on a source-allowed
sale does not independently change its classification. The existing nominal-price,
deed-type, confidence and superseded-record extraction rules are preserved. The
stored arm's-length flag is the result of those screening rules, not an independent
City certification of an unrelated-party transaction.

## Artifact and extraction boundary

The committed A-02 dataset remains `local-extract.fy2026.r1.4645d8d14a68`:
4,284 parcels, 5,338 transfers, 2,187 source-screened eligible transfers, 33,634
history rows and 3,963 permits. These are stored counts, not counts of eligible
comparables for every subject. Server sales payload validation additionally refuses
impossible calendar days and fractional/unsafe prices, even after artifact hashes
are resealed. The browser valuation path independently applies analytical checks.
The synthetic demo uses the same checks and retains its distinct provenance.

The inspected extractor still has the A-00 S-04/S-05 source-level limitations:
its date prefix check is permissive, and it deduplicates by parcel/raw date/price
before screening, with tied SQL rows not explicitly ordered. A-02's final integrity
validation already refuses impossible output dates, so these cannot silently publish
an invalid-day artifact through the supported extraction CLI. Runtime screening
cannot recover a passing copy discarded during an earlier extraction. No such loss
was established in this worktree's committed payload; it does contain separately
priced same-day source-excluded transfers, which must not be mistaken for conflicts.

No artifact regeneration or source database copy was performed. A future extraction
correction must use strict source-date interpretation, deterministic source row
ordering and screen-aware grouping (preserving source identifiers where available),
bump the extraction rules version, and regenerate all artifacts/manifest together
in an authorized source workspace. The manifest must record the new script digests,
implementation revision, exclusion/duplicate counts, artifact hashes and dataset
identity. Whether artifact bytes change must be measured, not assumed. This is a
separate authorization step, not a manifest-only edit in A-04a.

## A-09 handoff and A-04b

A-09 can use the existing `ValuationInput` and `valueBySales` result for valuation
errors, ranges, abstention (`found`, `needed`, `windowMonths`), widening and comparable
parcel/date identity. `buildObservations` exposes eligible distinct transactions;
`screenParcelSales` exposes per-row exclusion reasons for a given parcel and cutoff.
Retain parcel ID alongside that result when aggregating coverage and exclusions.
`fitMarketModel(observations, valuationDate)` exposes training count/method without
benchmark-specific code in the analytical engine. Duplicate diagnostics count
removed rows, not additional comparable parcels.

This does not establish historical characteristic vintage: properties still carry
the characteristics in the supplied assessment extract. Historical predictive
benchmarks need historically aligned characteristics/assessments and transaction
exclusion as specified by A-09; current-characteristic runs are retrospective
sensitivity analyses. No benchmark infrastructure or evaluation files change here.

A-04b must empirically evaluate any name-overlap exclusion, price-per-square-foot
or maximum-price thresholds and other screening policy changes. More exclusions
are not evidence of improved valuation accuracy. Compare common populations,
coverage, error, uncertainty and abstention before adopting them. Transaction IDs
or multi-parcel deed metadata require a separately proven source and provenance
extension; current fields cannot safely reconstruct them.

## Regression commands

Run from the repository root (no provider/network calls):

```sh
TZ=UTC npx vitest run src/lib/__tests__/valuation.test.ts src/lib/__tests__/salesIntegrity.test.ts server/registry server/demo server/verification server/integration
TZ=America/New_York npx vitest run src/lib/__tests__/valuation.test.ts src/lib/__tests__/salesIntegrity.test.ts server/registry server/demo server/verification server/integration
TZ=America/New_York npm test
npm run lint
npm run build
git diff --check
```

The new tests use controlled transactions and immutable synthetic registry inputs.
Existing valuation test fixtures now use ten-digit IDs; their behavioral assertions
remain intact. No golden-case expectations were changed.
