# A-04b/A-09b retrospective valuation evaluation

**Frozen conclusion: retain unchanged production methodology.** A-04b selected this before assessment. The held-out exploratory challenger cannot replace it based on these results. A-09b completed exactly once, successfully, without technical failures, reruns, production changes or parameter tuning. These results are unfavorable in several respects and are reported without post-assessment exclusions.

## Evaluation design and identity

Production evaluates comparable-sales values at January 1 of each target year, using only sales strictly preceding that cutoff. All transactions for the target parcel are excluded from training and comparable pools. Target price and transaction date are withheld from estimation. Production then uses six-year training history and its own comparable windows. This is a rolling-origin evaluation: later years may use earlier-year sales that were observable before their cutoff, including earlier assessment-period years; model-selection thresholds remain frozen. No unrestricted random splits or final-assessment tuning.

Track A uses available FY2026 characteristics retrospectively. January 1 estimates are compared with sales later in the year, rather than directly validated contemporaneous values. **Track B is unavailable** because dated historical characteristic snapshots are absent. This is empirical sensitivity evidence, not unbiased historical forecasting validation or certified appraisal/assessment accuracy.

- Evaluated clean commit: `2079d5ab10900f32da60eb7471d85fffe09db1af` (before report-only commits).
- Benchmark generation: `a09a-2-a04a-remodel`.
- Dataset: `local-extract.fy2026.r1.4645d8d14a68`; ZIP `02134` only.
- Transaction artifact SHA-256: `4645d8d14a68d2a3cad5addb44943b96c0ecc663beba274410f4c476d38cab04`.
- Artifact-set SHA-256: `34360a0e785b7145eaf024acb9ecc32c81036389e312aa5c0d1cd9b32ecd3259`.
- Code fingerprint: `19330ea039fe9396802aca1b73700dcbe75e380bfc78c7396047e3bbe13954de`.
- Dependency fingerprint: `cfae87c2422b004b71eaa6ce3b23c81e8cf1bfcdf85e5ba63fd0c8ae64dd2265`.
- Configuration fingerprint: `234404fa26bad8bb1bc0629728625d0caf64119823b7b402c3809686ec23981b`.
- Locked signature: `c64eafde4707bf24017a8b30bd1cb931710c395984be2e9f14a358383de3b899`.

Exact dataset metadata, method/dependency/configuration identities and runtime are preserved in `assessment-summary.json`. FY2026 assessment valuation date is 2025-01-01; extraction occurred 2026-12-03. Characteristic observation date is unknown. Source artifacts and original development records/lock remain unchanged. Full source coverage is all versioned/unignored project files plus literal imported dependencies; this is an operational reproducibility guard, not proof that nobody inspected assessment data.

## Predeclared development selection

Development years 2018–2021 and assessment years 2022–2024 were approved before final assessment. `../a04b/PREDECLARATION.md` was committed with adapters at `fc275c84d19b17b8fc04fc3277d82bcbc1bf61d1` before development performance was read. Candidates had to retain >=95% of baseline estimates and >=30 common parcels; improve paired MAE >=5% without worsening paired MAPE; have a negative upper paired-MAE bootstrap endpoint; improve in >=3 adequately supported years without >10% annual deterioration; respect bias/range gates; and preserve the advantage under remodel masking if they survived earlier gates. None survived.

All methods used the same 486 development targets (132/97/105/152 by year). These are own-estimated-population metrics, not paired evidence of improvement:

| Development method | Estimates | MAE $ | MAPE | RMSE $ | Bias $ |
|---|---:|---:|---:|---:|---:|
| production-auto | 349 | 158,188 | 26.98% | 272,339 | 6,765 |
| window-12 | 289 | 138,570 | 22.98% | 251,412 | 9,598 |
| window-24 | 328 | 151,155 | 26.13% | 264,961 | 7,456 |
| selected-grid-min5 | 241 | 115,924 | 21.45% | 203,544 | 15,600 |
| area-pool-20pct | 336 | 158,057 | 27.03% | 268,437 | -1,703 |
| radius-pool-half-mile | 330 | 163,607 | 28.52% | 293,660 | 10,354 |

Short-window/count guards abstained more, leaving common-target errors unchanged. Area-pool narrowing retained 336/349 baseline estimates but worsened paired MAE $217 (percentile interval −$10,141 to +$10,225); annual improvements were unstable. It was retained only as the predeclared strongest coverage-retaining exploratory challenger. No challenger masking was added after the failed selection gates. Development production remodel masking raised MAE $579 with unchanged 349 estimates (interval −$2,868 to +$3,827). Detailed gates, annual pairs, class counts and range metrics remain in the original development summary.

Frozen production parameters: 1-mile geography, ±25% area, ±15-year age band; 12/24/36/48-month windows; minimum 3/maximum 8 comparable sales; six-year training; >=30 observations for regression, >=15 for trend; minimum R² 0.35; area elasticity 0.2–1.3; annual trend −0.15 to +0.25. Actual production automatic regression/time/unadjusted fallback remains unchanged. The challenger narrows both comparable and regression-training pools to ±20% area; it is not an isolated comparable-only experiment. The public interface does not expose independently widened geography/class, forced fallback or fully retuned minimum-count reselection, so these were not approximated.

## Held-out population and exclusions

335 eligible targets across 2022–2024, involving 320 distinct parcels. All three methods retain the identical eligible target cohort and explicit abstentions. Ordered selection of the complete 5,338-transaction extract excluded 3,151 source-screened/non-arms-length records, 379 ineligible-characteristic/class records and 1,473 outside the assessment phase. These scan-wide counters are not counts of rejected assessment-year transactions alone. No invalid target prices survived eligibility; no post-assessment low-price or high-error trimming was performed. Accepted strict-date, positive-price, deduplication/conflict and source-exclusion policies were preserved.

| Year | CD | R1 | R2 | R3 | Eligible | Production estimates | Area estimates | Masked estimates |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2022 | 82 | 11 | 14 | 8 | 115 | 110 | 108 | 110 |
| 2023 | 97 | 12 | 6 | 7 | 122 | 110 | 107 | 110 |
| 2024 | 74 | 5 | 12 | 7 | 98 | 93 | 90 | 93 |

Class totals: 253 CD, 28 R1, 32 R2 and 22 R3. Class-year eligible/estimated counts and method coverage are preserved in the JSON; small cells do not support firm class-specific conclusions.

## Main assessment results

Coverage denominators include all 335 eligible targets; accuracy is conditional on each method’s estimated targets. Signed bias is estimate minus observed sale price. MedAPE is median absolute percentage error.

| Method | Estimates | Abstentions | Coverage | MAE $ | Median AE $ | MAPE | MedAPE | RMSE $ | Bias $ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Production (selected) | 313 | 22 | 93.43% | 153,663 | 65,712 | 49.68% | 10.80% | 267,730 | -15,054 |
| Area pool 20% (exploratory) | 305 | 30 | 91.04% | 154,062 | 68,336 | 52.23% | 12.16% | 262,089 | -9,954 |
| Production, remodel masked | 313 | 22 | 93.43% | 155,082 | 69,644 | 49.80% | 11.49% | 267,586 | -22,804 |

All abstentions are insufficient-sales outcomes. Production annual MAE/MAPE: 2022 $113,700 / 104.26%; 2023 $194,829 / 22.47%; 2024 $152,241 / 17.30%. The large mean–median percentage-error gap must remain visible: mean percentage errors are sensitive to positive but small target-price denominators. No records were removed to improve these results, and the benchmark does not independently establish that all source-classified market transactions are economically representative.

### Common-target comparisons

Paired differences are right minus production on the common estimated population, not differences between overall errors on different populations. Percentile intervals use 500 fixed-seed (90210) parcel-cluster resamples, carrying all common transactions of a sampled parcel together. They are exploratory, without adjustment for model selection, multiple comparisons, market dependence or retrospective bias.

| Comparison against production | Common targets / parcels | Production / comparator MAE $ | Paired MAE delta $ (95% percentile interval) | Paired MAPE delta (percentage points) |
|---|---:|---:|---:|---:|
| Area pool 20% (exploratory) | 305 / 294 | 151,427 / 154,062 | 2,635 (-5,162 to 10,410) | +2.003 |
| Production, remodel masked | 313 / 301 | 153,663 / 155,082 | 1,419 (-1,662 to 4,740) | +0.124 |

The area pool loses eight estimates and has worse paired MAE. Its paired MAPE delta interval is +0.063 to +5.147 percentage points; this is descriptive exploratory evidence, not a post-assessment selection test. The production decision stays frozen. Masking has zero coverage change; its paired MAPE delta interval is −0.474 to +0.717 points. Exact bias, range-width and range-coverage deltas plus all available bootstrap intervals are in the JSON. No claim of superiority follows from own-population errors or overlapping intervals.

### Comparable availability, regimes and ranges

| Method | Comp count min / median / p90 / max (all targets) | Widened estimates / all estimates | Range coverage | Mean / median width $ | Mean / median relative width | Below / above range |
|---|---:|---:|---:|---:|---:|---:|
| Production (selected) | 0 / 6 / 8 / 8 | 88 / 313 | 30.03% | 114,524 / 67,083 | 19.22% / 11.99% | 29.39% / 40.58% |
| Area pool 20% (exploratory) | 0 / 5 / 8 / 8 | 91 / 305 | 28.52% | 113,553 / 73,583 | 19.03% / 12.00% | 29.84% / 41.64% |
| Production, remodel masked | 0 / 6 / 8 / 8 | 88 / 313 | 29.07% | 112,201 / 63,486 | 18.73% / 11.34% | 26.52% / 44.41% |

All 335 comparable-count diagnostics are known. Widening accounts for 28.1% / 29.8% / 28.1% of estimates respectively; all 22 / 30 / 22 abstentions followed widening. Production and masked production use 245 regression-adjusted and 68 time-adjusted estimates. The area pool uses 138 regression-adjusted, 159 time-adjusted and eight unadjusted estimates: joint pool narrowing changes model support and fallback behavior as well as comparable selection.

Ranges exist for every estimate and are **uncalibrated valuation ranges**, not statistical confidence intervals. Range coverage is conditional on estimated targets with a range; relative width is (high − low) / observed price. Production includes only 30.03% of observed prices, with 29.39% below and 40.58% above. These low coverages are a material limitation; the study neither repairs nor certifies the ranges.

## Remodel leakage sensitivity

Recorded remodel year at or after the January 1 cutoff year is masked to null on both target and complete comparable/training pool, without inventing pre-remodel characteristics. Strata use original recorded years. The resulting comparison measures their joint effect and cannot separately identify subject-only versus training-only effects.

| Target stratum / cohort | Eligible | Production / masked estimates | Production / masked MAE $ |
|---|---:|---:|---:|
| at-or-after-cutoff | 47 | 45 / 45 | 117,092 / 124,973 |
| before-cutoff | 152 | 143 / 143 | 121,405 / 122,626 |
| unrecorded | 136 | 125 / 125 | 203,732 / 203,051 |
| Conservative: before-cutoff + unrecorded | 288 | 268 / 268 | 159,804 / 160,137 |

47 targets are potentially affected; 152 have recorded remodel before cutoff and 136 are unrecorded. There are zero invalid-year targets. For the affected stratum, paired MAE rises $7,881 (interval −$13,362 to +$28,409; 45 common estimates). Other strata also change because the pool is masked. Full-cohort bias shifts −$15,054 to −$22,804, range coverage 30.03% to 29.07% and mean width $114,524 to $112,201. Overall paired MAE rises $1,419 with an interval spanning zero.

The conservative cohort excludes 47 targets, retaining 288/335 (86.0%). Both methods estimate 268/288 (93.1%), or 268/335 (80.0%) of the original cohort. Conservative paired MAE rises $333 (interval −$718 to +$2,072). Cohort restriction changes the population; it does not prove accuracy improved. The 136 unrecorded remodel years remain unknown rather than evidence of no remodeling. Masking one field cannot remove retrospective leakage in area, condition, class or other predictors, and Track B remains unavailable.

## Reproducibility, journal and artifacts

Before execution, the original clean candidate, committed frozen selection/predeclaration, actual dataset, static method descriptors, configuration, code/dependency/runtime identities and existing development lock were verified to agree. Existing assessment output/journal paths were absent. The runner then verified the lock before evaluation and source stability before writing results. Exactly one invocation completed; zero technical failures or reruns. Invocation ID: `ee24b2f3-e9f8-48ea-89af-95ce5a0aba51`. Benchmark execution time: 37.40 seconds (local analytical execution, not provider latency).

Preserved ignored local artifacts:

- `evals/valuation/results/a09b-assessment/report.json` — raw report, source hashes and property-level rows.
- `evals/valuation/results/a09b-assessment/report.md` — runner report.
- `evals/valuation/results/a09b-assessment-invocations.jsonl` — append-only journal.
- `evals/valuation/results/a04b-handoff/assessment-lock.json` — original unchanged lock.
- `evals/valuation/results/a04b-handoff/report.json` — original final development generation.
- `assessment-summary.json` — committed aggregate assessment metrics, exact identities, journal counts and raw-artifact SHA-256 hashes.
- `../a04b/development-summary.json`, `PREDECLARATION.md` and `REPORT.md` — unchanged development evidence and criteria.

The exact executed command was:

```sh
cd /Users/taswarmahbub/Donna-A04b
npm run benchmark:valuation -- --data "$PWD/src/data" --config evals/valuation/studies/a04b/assessment.config.json --methods "$PWD/evals/valuation/studies/a04b/assessment-methods.ts" --phase assessment --lock "$PWD/evals/valuation/results/a04b-handoff/assessment-lock.json" --audit-log "$PWD/evals/valuation/results/a09b-assessment-invocations.jsonl" --out "$PWD/evals/valuation/results/a09b-assessment"
```

**This command records the completed run; do not rerun or overwrite the outputs.** Review the archived evidence first. The original lock is bound to clean evaluated commit `2079d5ab10900f32da60eb7471d85fffe09db1af` and its recorded project/dependency/runtime contents. New report-only commits change the broad project fingerprint; they do not invalidate the historical evidence, but the original lock must not be treated as compatible with a changed checkout. Any independently authorized reproduction must use the original exact clean source/runtime/dataset/configuration, preserve this lock, use a fresh output/journal and disclose itself as a reproduction. Do not regenerate a lock or change methodology to make a different checkout pass.

Only aggregate reports are committed; no parcel/target IDs, individual sale prices or property records. Outcome cells containing 1–4 estimates are suppressed to null; counts remain. Unavailable metrics remain null. No providers or paid model calls were used. Source data, production logic, contracts and dependencies are unchanged. Focused test and integrity-check results are in `VALIDATION.md`.

## Limitations and future work

- One ZIP and a condo-heavy observed-sale cohort limit geographic and property-class generalization. Small class-year cohorts cannot establish class-specific reliability, and unsold properties are not evaluated.
- Retrospective characteristic leakage and missing historical condition/renovation data persist. Historical snapshots are required for Track B; remodel masking alone cannot provide them.
- January 1 values are compared with later-year transactions; market movement and transaction circumstances contribute to error. Source classifications and positive prices do not certify transaction representativeness.
- Coverage is conditional on eligible targets and training/comparable availability. Own-population accuracy and different estimator-regime populations cannot establish causal superiority.
- High mean percentage error, substantial dollar errors and low empirical range coverage limit practical conclusions. Ranges are not calibrated statistical intervals.
- Bootstrap uncertainty is exploratory with 500 resamples, temporal/geographic correlation and no multiple-selection correction. No significance or appraisal-certification claim is made.
- Future improvements require dated characteristics, broader independently audited data and prospective/fresh held-out validation. Any range calibration or additional screening research needs a new development protocol and untouched assessment data; these assessment outcomes must not become a new tuning set under the same validation claim.
