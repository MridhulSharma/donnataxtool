# Retrospective valuation benchmark (A-09a)

This is infrastructure for empirical sensitivity analysis, not an appraisal, legal
assessment validation, or evidence of unbiased historical forecasting. No real-data
performance results are claimed here. A-09b performs that execution after acceptance.

## Tracks and dates

**Track A** uses available property characteristics with chronological sale isolation.
For a target sold in calendar year Y, the analytical date is **January 1 Y**; all
training/comparable transactions must be strictly earlier. The outcome is its later
sale price in [January 1 Y, January 1 Y+1). Thus a December sale is an almost-year-ahead
outcome, not contemporaneous validation of January value. No adjustment fitted to
future outcomes is applied to hide that difference. Rows retain transaction date,
cutoff, year and parcel so A-09b can stratify by lag and property class.

The committed manifest describes FY2026 assessments, valuation date 2025-01-01,
ZIP 02134, extracted 2026-12-03. The committed sales artifact spans
1972-12-18 through 2026-09-04, including its screened sales; this span does not
establish complete coverage within each year or a sufficient sample in any class. Extraction date is **not** a proven characteristics
observation date (reported as unknown). The extract has area/source, year built,
recorded remodel year and condition, location, class, and some other characteristics.
These may reflect renovations after a historical sale. Missing historical condition
and renovation information, survivorship/selection into the current extract,
ZIP-limited geography and the inherited arm's-length screen limit interpretation.
The runner records the verified dataset/source-derived identity, artifact set and
manifest byte hash. It derives the transaction period from actual rows selected in
the report rather than claiming a historical data vintage from assessment year.

**Track B is not feasible with current inputs.** There are no dated historical
characteristic snapshots/availability timestamps. Assessment-value histories and
recent permit summaries do not reconstruct them. A future Track B needs independently
verified point-in-time predictors; this runner does not fabricate them.

## Exact production baseline

`methods.ts` calls `src/lib/valuation.ts:valueBySales` directly. It does not recreate
the estimator or change `TUNING`. The report captures those parameters and source
hashes. The regression time variable uses 30.436875 days/month; A-04a selection uses exact inclusive calendar-month boundaries, including the six-year training window. Parameters at da134d1 (preserved by accepted A-04a):

| Component | Existing implementation |
| --- | --- |
| Observations | same land-use class across the full input pool (training is not restricted by the comp distance band); floor area >200; existing `armsLength`; exact Gregorian day, positive safe whole-dollar price, A-04a deduplication/conflict policy; at/before valuation date (benchmark further restricts to strictly before) |
| Regression training | six inclusive calendar years; >=30 distinct eligible transactions; log(price) on log(area), effective age, condition rank, negative months-before; least-squares ridge 1e-6 |
| Regression acceptance | R² >=0.35; area elasticity [0.2,1.3]; annual trend [-0.15,0.25] |
| Time fallback | >=15 sales within six years; log(price/area) on negative months-before; same annual trend band; no R² threshold |
| Final fallback | unadjusted sale price per square foot scaled to subject area |
| Effective year | maximum of year built and a recorded remodel >1000, when present |
| Missing training characteristics | effective age defaults to zero; condition to A |
| Comparable eligibility | matching area measurement; +/-25% area; +/-15 years built when both known; <=1 mile when both located; exclude subject |
| Widening | first sufficient window in 12,24,36,48 months; at least 3 distinct parcels; most recent sale per parcel; best 8 |
| Ranking | area gap*2 + miles (missing=0.5) + monthsBefore/24*0.75 + net adjustment share |
| Adjustment | regression multipliers for time/area/effective age/condition; fallback time if available then per-sale price-per-square-foot size adjustment; production rounding retained |
| Range | median adjusted price; 25th–75th interpolated quantiles, rounded dollars; **not calibrated confidence intervals** |

`production-auto` is that actual automatic regime-selection pipeline with benchmark
isolation. `production-initial-window` calls the same pipeline but abstains when the
selected window exceeds its existing initial 12 months. It does not trim regression
training or implement a substitute estimator. The comparison measures existing
sale-window widening's coverage/accuracy tradeoff without selecting new thresholds.
Regime-specific summaries distinguish regression/time/unadjusted estimates; these
are selected subpopulations, not randomized head-to-head method comparisons.

Class widening in `assess.ts` and citywide cohort widening concern equity analysis;
citywide tables have no sale prices. They are not a hidden class-widened sales baseline.
The merged assisted demo (`server/demo/dataset.ts`) is fictional FY2027 data with few
sales. The benchmark uses its own independently calculable fictional fixture instead;
no merged demo records, screening, source artifacts or production defaults change.

## Targets and temporal isolation

Use the accepted A-04a `screenParcelSales` for both analytical input eligibility
and target transactions. Dates must be exact Gregorian days and prices positive
safe whole-dollar integers. Required predictor domains agree with A-04a (assessment/
tax fields are stripped), followed by configured residential classes and years.
Identical copies count once. Material same-price/day deed/classification/note
conflicts and multiple eligible same-day prices are withheld. Separately priced
source-excluded transfers do **not** discredit an eligible sale on the same day.
Legitimate different-day repeat sales remain distinct outcomes. No new thresholds
or independent buyer/seller classification is introduced.

Target IDs/cohort are selected once before all methods. Exclusions partition every
raw row: invalid-date/price, invalid-record, duplicate-target, not-arms-length,
ambiguous-parcel-date, missing-property, ineligible-characteristics-or-class and
outside-selected-phase. `screeningReasons` additionally preserves A-04a's exact
row-level diagnostic categories. The counts close: raw rows = targets + exclusions.
Method abstention cannot silently change this common target cohort.

Each adapter gets a fresh immutable input with the entire subject parcel removed
from both pool and sale index, including earlier subject sales. Only strictly
pre-cutoff valid positive transactions remain. Both regression and time-trend fitting
therefore use that same isolated data. Current assessment/tax values and address
text are stripped. Available physical characteristics remain retrospective. Target
price, target sale date and full data never enter the method interface. Evaluation
labels are joined only after prediction. A-04a screens/deduplicates production training observations. Benchmark temporal
isolation remains stricter: it excludes cutoff-day and every target-parcel sale.

Adapters are trusted local code, **not sandboxed**: they must use only their provided
context and must not read source data, future labels or network services independently.
The built-in adapters enforce isolation invariants; tests deliberately mutate the
inputs to prove that target-parcel and cutoff violations are detected.

## Metrics and fair comparison

Dollar errors are prediction minus observed price. MAE/median absolute error,
RMSE, signed mean bias and mean/median absolute percentage error use estimated
valid-price targets only. MAPE fields are percent; coverage/abstention/range rates
are fractions. Invalid target prices are excluded explicitly, not assigned zero error.
Empty/all-abstention accuracy, rates with zero denominator, missing model diagnostics
and unavailable ranges remain null/unknown. A genuine measured zero remains zero.

Coverage uses **all eligible targets**, with estimates, abstentions/reasons, errors,
comparable-count distribution and widened-window usage. Production counts are the
selected grid (capped at 8) for estimates, and found near-misses for abstentions;
the initial-window wrapper retains diagnostics of the wider result it rejected.
They are not an uncapped count of every available comparable. Inclusive range coverage,
observations below/above, average/median width and width divided by observed sale
price use targets with valid ranges; range availability is separate. Each method's
own population and both sides of common-estimated-target pairs are reported. Changes
in MAE/MAPE/bias/range width/coverage on common targets are distinct from changes in
own-population estimate coverage. No automatic winner is declared from abstention-
selected accuracy. Small samples and empty intersections support no strong conclusion.

Paired MAE/MAPE/bias deltas can have deterministic 95% percentile bootstrap intervals:
fixed-seed LCG, sample whole parcel clusters with replacement, preserve all common
transactions of that parcel, recompute transaction-weighted metrics. Fewer than two
paired parcels or zero repetitions yields unavailable intervals. Under 30 paired
parcels explicitly warns about instability. These intervals do not correct snapshot
bias, selection/tuning bias or shared market shocks. The seed/repetitions/unit are
recorded. Timing is local execution time, not inference latency or dollar spending.

## Commands and reproducibility

From the repository root (Node with the existing tsx dependency):

```sh
npm run benchmark:valuation -- --synthetic --config evals/valuation/synthetic.config.json --phase development --out /tmp/valuation-dev
npm run benchmark:valuation -- --synthetic --config evals/valuation/synthetic.config.json --phase assessment --lock /tmp/valuation-dev/assessment-lock.json --out /tmp/valuation-assessment
```

Use **fresh directories**; output is never overwritten/reused. Omitting `--out` uses
gitignored `evals/valuation/results/<phase>-<timestamp>/`. JSON has all predictions,
metrics, exclusions, parameters, split definitions, source hashes, evaluated commit,
clean/dirty state, dataset identity and known limitations. Markdown is a concise
summary. Dirty runs are labelled; they are not attributable to the commit alone.
HEAD, dirty status and source hashes are rechecked after evaluation. Timing and
report generation time vary; target selection, predictions, configuration identity
and fixed-seed bootstrap are deterministic. No real data is read without `--data`.

The fictional assessment scenario has three eligible targets: R1 prices $250,000
and $400,000 plus one CD abstention. The only three R1 comps are $100k/$200k/$300k,
all same area and dated July 2023. At January 2025 the production 24-month fallback
returns $200,000, range $150k–$250k, for both. Expected MAE $125,000, MAPE 35%, bias
-$125,000, RMSE sqrt(21,250,000,000), coverage 2/3, range coverage 1/2 and width $100k.
The initial-window adapter abstains on all three; the common-estimated set is empty.
These are fixture arithmetic checks, **not empirical Donna performance findings**.

## A-04b development procedure

Keep parameter exploration in development years. Assessment years must all be later
and disjoint. Supply `--methods /absolute/path/to/adapter.ts` exporting `methods:
Method[]`, or add a clearly labelled adapter here. Each has stable `id`, description,
full plain-JSON `parameters` and `estimate(MethodContext): Prediction`. Examples of
future dimensions: sale windows, distance/class/characteristic tolerances, minimum
comps and regime selection. Return explicit abstention reasons and known diagnostics;
use null for unknown quantities. Do not mutate global `TUNING` or masquerade a cloned
algorithm as the production baseline. Broader knobs require an independently accepted
production API or explicitly labelled candidate implementation, not changes here.

A development run writes a generation-bound `assessment-lock.json` binding normalized
configuration, verified dataset/manifest identity, method descriptors, dependency
identity, runtime and the source snapshot described below. Assessment requires that lock and
refuses changed inputs. This is an operational guard, not proof that a human never
looked at final outcomes. External method modules must use literal import/export/require dependencies. The
runner recursively resolves those dependencies and hashes local modules (including
runtime JS beside declarations). Computed adapter module dependencies are refused.
Predeclare final methods and avoid repeated final-set
tuning; preserve the lock and development reports when handing off.

## A-09b execution requirements and coordination

1. Obtain independent acceptance of this candidate; reconcile this local integration with the eventual A-04a upstream ancestry
   before any real empirical run. This branch merges the exact accepted A-04a SHA.
2. Pin the final code SHA and permitted manifest/artifacts. Use `--data /path/to/data-dir`
   containing manifest.json, parcels.json, sales.json and details.json. Existing
   production integrity checks verify every artifact's size/hash, dataset identity,
   schema and coverage; the benchmark never opens/copies the source SQLite database.
3. Review actual transaction coverage before predeclaring development/assessment
   years and classes. Do not infer historical characteristics from extraction date.
   Configure all years and bootstrap settings in a preserved JSON config. The runner
   performs no automatic period selection, hyperparameter search or sample-size claim.
4. Run development only, freeze candidate adapters/configuration, preserve its lock;
   then explicitly run assessment using that lock and the same data/method/code.
5. Check errors, exclusions, counts by year/regime, paired/common-target populations,
   widening, range availability and small-sample limitations. Stratify by transaction
   lag/class before interpreting January-date errors. Do not report Track B results.
6. Archive JSON/Markdown/config/lock and code/data identities outside git by default.
   If A-04a changes valuation/screening or artifacts, rerun development and regenerate
   the lock: old and new results are separate labelled benchmark generations.

Production valuation, screening, dataset and contract files are read-only dependencies.
No changes to A-03 deadlines, A-04a integrity, Rabia's harness or frontend are needed.
Shared integration touch points are package.json (one command) and .gitignore (output
folder). Coordinate those additive lines if other assignments edit them. A-04a changes
to valuation/stats/types/loader can change the baseline and its source hash, and must
be reconciled and independently reviewed before A-09b conclusions are compared.

## Round 2 integration, identity and remodel sensitivity

Local integration preserves A-04a `cd0ebee451c57144ca7269b74e8e46b27b710abb`
byte-for-byte in production. It was merged onto accepted A-09a
`ab1adeb5997ad57912e7b5cfd87f8583cb632e20`. Later benchmark commits are separate.
The new generation is `a09a-2-a04a-remodel`. Pre-integration locks are invalid and
must be regenerated; rebased/upstream ancestry will be reconciled separately.
Fictional fixture IDs are now canonical ten-digit IDs with stable label mappings.
No source data, production parameter or shared contract changes are made here.

**Identity coverage.** `identity.ts` fingerprints every versioned or unignored
project file, excluding generated `evals/valuation/results/`. This intentionally
overcovers docs/tests/assets as well as production valuation/tuning, the new sales
integrity helper, all shared contracts, loaders/integrity scripts, configuration,
benchmark adapters, package.json and package-lock.json. New paths do not require
updating a manual dependency list. Literal imports from the runner are also followed
(to include otherwise ignored dependencies); an external method entry's literal
module closure is recursively resolved. External package installations outside the
project's locked node_modules are refused. Builtins are represented by Node/runtime
identity; intended package versions/integrities by package-lock.json. Installed
node_modules bytes are **not** independently attested; use a clean `npm ci`.

The snapshot, dependency/config/dataset/method hashes, evaluated commit, generation
and runtime are recorded. HEAD, dirty state and source snapshot are rechecked.
The lock binds sources/runtime, not the Git SHA alone; a commit whose entire covered
content is identical remains equivalent. The benchmark does not track arbitrary
network responses, environment variables, system libraries, filesystem reads or
code manufactured by a trusted adapter at runtime. Adapters remain trusted local
code, not a sandbox. A lock/journal is an operational reproducibility guard: it
cannot prove that nobody inspected assessment labels or guarantee researcher
compliance. Methodology changes require a new generation and development lock.

**Remodel sensitivity.** Set `remodelSensitivity: true` in the configuration to
include each method's `.remodel-masked` counterpart. It calls the same estimator
with `remodel: null` whenever the recorded year is at or after the January 1 cutoff
year, on **both subject and entire comparable/training pool**. The entire cutoff
year is conservatively masked because within-year remodel dates are unavailable.
All other characteristics and eligible transactions remain unchanged; this does
not reconstruct pre-remodel condition, area or any other historical characteristic.

Every report stratifies targets into at/after-cutoff, before-cutoff, unrecorded and
invalid-year remodel groups and reports paired results on common estimates. The
input audit separately counts flagged target characteristics, flagged pool parcels
and flagged parcels with pre-cutoff transactions; the latter is not claimed to be
the exact set used by a candidate regression. A conservative posthoc cohort excludes
flagged/invalid target years while explicitly retaining/counting unrecorded years.
It reports retained/removed targets, within-cohort estimate coverage and estimates
divided by the original full eligible cohort. All methods use the same cohort rule;
unknown remodel years do not prove no remodeling. Other feature leakage remains,
and Track B is still unavailable. See `PROTOCOL.md` before empirical work.

**Invocation journal.** Every requested assessment CLI invocation appends started,
configuration/prepared identity and completed/failed events under a unique ID to
`evals/valuation/results/assessment-invocations.jsonl` (or `--audit-log PATH`). Even
rejected locks are recorded; configuration parse failures retain raw arguments.
If the journal cannot be written, evaluation fails before it starts. Reports link
the invocation ID and journal path. Files are append-only through this runner,
but not independently tamper-proof. Keep the full journal, including failed and
repeated attempts; do not cherry-pick a favorable invocation.

For descriptive counts **without calling an estimator, importing a supplied method
module, producing error metrics or creating a lock**, use:

```sh
npm run benchmark:valuation -- --data /permitted/artifact-directory --config evals/valuation/proposed-periods.json --phase development --describe-coverage --out /tmp/fresh-coverage-output
```

The configured and full available class-year inventories are separate. This command
is permitted before period approval; valuation execution is not. The proposed years
in `proposed-periods.json` are a proposal, **not approval to run experiments**.
