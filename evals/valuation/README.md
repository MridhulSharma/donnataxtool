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
hashes. Months use 30.436875 days; training uses at most 72 such months. Baseline at da134d1:

| Component | Existing implementation |
| --- | --- |
| Observations | same land-use class across the full input pool (training is not restricted by the comp distance band); floor area >200; existing `armsLength`; at/before valuation date (benchmark further restricts to strictly before) |
| Regression training | six years; >=30 sales; log(price) on log(area), effective age, condition rank, negative months-before; least-squares ridge 1e-6 |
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

Select positive finite prices with strict real calendar dates, inherited arms-length
flag, configured residential classes (examples use R1/CD), floor area >200 and a
known living/gross area source. Missing year/condition/location retain production
handling; those are limitations, not silently inferred histories. Explicitly audit
exclusions by reason, including phase/year, missing property, invalid price/date,
characteristics/class and duplicate/conflicting transaction groups. Exact repeated
parcel/date/price/screen rows count once regardless of deed metadata. Conflicting
price/screen rows on a parcel/date are all excluded. Multiple distinct sale dates
of a parcel are distinct outcomes; inference resamples by parcel, not transaction.

Each adapter gets a fresh immutable input with the entire subject parcel removed
from both pool and sale index, including earlier subject sales. Only strictly
pre-cutoff valid positive transactions remain. Both regression and time-trend fitting
therefore use that same isolated data. Current assessment/tax values and address
text are stripped. Available physical characteristics remain retrospective. Target
price, target sale date and full data never enter the method interface. Evaluation
labels are joined only after prediction. Inherited non-target training duplicates
are intentionally left unchanged pending A-04a; target deduplication is evaluation
bookkeeping, not a production sales-integrity correction.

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

A development run writes `assessment-lock.json` binding config, dataset identity,
method descriptors and implementation hashes. Assessment requires that lock and
refuses changed inputs. This is an operational guard, not proof that a human never
looked at final outcomes. External method modules should be self-contained; their
own transitive helpers must be pinned/reviewed too (only the supplied external module
is automatically hashed). Prefer repo-local adapters, whose benchmark-directory .ts
sources are recursively hashed. Predeclare final methods and avoid repeated final-set
tuning; preserve the lock and development reports when handing off.

## A-09b execution requirements and coordination

1. Obtain independent acceptance of this candidate; coordinate with A-04a before any
   real empirical run. No dependency on its unfinished implementation is introduced.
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
