# A-04b development decision

**Retain unchanged production-auto. No production screening thresholds changed.** None of the five predeclared challengers passed the selection gates. No 2022–2024 assessment performance was calculated.

## Design and provenance

The user approved development 2018–2021 and held-out assessment 2022–2024. The six methods, adapters, seed and selection rules were committed at `fc275c84d19b17b8fc04fc3277d82bcbc1bf61d1` before reading valuation performance. Baseline production ancestor: `e64556a26ce279d9398b9e783746e2727f45ff7e`. Baseline sensitivity ran at `18645c64cbf476cbdd3add3bb87003cd61299ebe`; both worktrees were clean. Exact code/configuration/dependency/dataset/method hashes, timing, parameters and aggregate metrics are in `development-summary.json`. Final handoff generation is a separate development-only reproducibility run on the final clean commit; its ignored report records that commit and fresh identities. Earlier development locks are superseded.

Dataset: `local-extract.fy2026.r1.4645d8d14a68`; transaction artifact SHA-256 `4645d8d14a68d2a3cad5addb44943b96c0ecc663beba274410f4c476d38cab04`. Artifact-set SHA-256 `34360a0e785b7145eaf024acb9ecc32c81036389e312aa5c0d1cd9b32ecd3259`. FY2026 assessment valuation date 2025-01-01 is not a dated historical characteristic observation. Extraction 2026-12-03; ZIP 02134 only; characteristic observation date unknown. No source database was copied or modified.

Each target year uses January 1 as its valuation cutoff. The target sale occurs later in that year: errors compare a January 1 analytical value against a later observed transaction, not a contemporaneous estimate. Transactions used for fitting or comparables must precede January 1; all target-parcel transactions and target outcomes are withheld from the estimator. Production further applies its six-year training and 12/24/36/48-month comparable windows. Current snapshot characteristics may still leak retrospective information. Track B is unavailable.

## Cohort and exclusions

All six methods use the same 486 targets (132/97/105/152 by year). The loader/selection scan accounts for 5,338 source transactions: 3,151 source-screened/non-arms-length, 379 ineligible characteristics/class, 1,322 outside development, 486 retained. These are ordered scan exclusions across the whole extract, not counts of rejected development transactions alone. Integrity validation, deterministic deduplication and conservative conflicts are inherited unchanged from accepted A-04a/A-09a.

| Year | CD | R1 | R2 | R3 | Total | Baseline estimates |
|---|---:|---:|---:|---:|---:|---:|
| 2018 | 97 | 8 | 20 | 7 | 132 | 29 |
| 2019 | 58 | 17 | 13 | 9 | 97 | 85 |
| 2020 | 80 | 9 | 9 | 7 | 105 | 96 |
| 2021 | 114 | 8 | 17 | 13 | 152 | 139 |

## Accuracy, coverage and selection

Errors below use each method’s own estimated targets; every coverage denominator is 486. Paired deltas compare the baseline and candidate on common estimated targets. Bias is estimate minus observed price. Range coverage is conditional on estimated targets with ranges; these ranges are uncalibrated, not confidence intervals.

| Method | Estimates | Coverage | MAE $ | Median AE $ | MAPE % | RMSE $ | Bias $ | Paired MAE delta $ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| production-auto | 349 | 71.8% | 158,188 | 64,485 | 26.98 | 272,339 | +6,765 | — |
| window-12 | 289 | 59.5% | 138,570 | 53,539 | 22.98 | 251,412 | +9,598 | +0 |
| window-24 | 328 | 67.5% | 151,155 | 59,776 | 26.13 | 264,961 | +7,456 | +0 |
| selected-grid-min5 | 241 | 49.6% | 115,924 | 51,423 | 21.45 | 203,544 | +15,600 | +0 |
| area-pool-20pct | 336 | 69.1% | 158,057 | 59,921 | 27.03 | 268,437 | -1,703 | +217 |
| radius-pool-half-mile | 330 | 67.9% | 163,607 | 58,944 | 28.52 | 293,660 | +10,354 | +4,318 |

The three guards preserve predictions on retained cases, so their common-target MAE differences are exactly zero. Their lower own-population errors come with more abstention: 197/158/245 versus baseline 137. The 24-month guard retains 328/349 baseline estimates (94.0%), below the predeclared 95% gate; no relaxation was made. Guards do not refit/reselect a grid, so they are not a full optimization of production windows or minimums.

The area pool retains 336/349 estimates (96.3%), but paired MAE worsens $217 on 336 common targets/308 parcels; its 500-resample parcel-bootstrap 95% percentile interval is [−$10,141, +$10,225]. It improves in only 2019 and 2020, with worsening in 2018 and 2021. The half-mile pool has 330 estimates and paired MAE worsens $4,318 (interval [−$8,596, +$20,018]). Neither supports a change. The area pool is the strongest coverage-retaining challenger under the predeclared rule and remains an exploratory A-09b comparison, not the selected method. Annual paired results and every gate are preserved in the JSON.

Pool restrictions affect both regression training and comparable selection. Wider geography/class/area, independently retuned minimum counts, and forced estimator regimes are not exposed by the unchanged production interface and were not approximated or tested. The automatic regression/time/raw fallback behavior remains actual production behavior. Regime-specific differences in JSON are descriptive across different cases, not causal evidence favoring one regime.

| Method | Range coverage | Mean width $ | Median width $ | Mean relative width | Widened estimates |
|---|---:|---:|---:|---:|---:|
| production-auto | 31.8% | 144,790 | 71,409 | 21.5% | 60 |
| window-12 | 34.9% | 130,248 | 65,190 | 18.8% | 0 |
| window-24 | 32.3% | 142,012 | 69,731 | 20.9% | 39 |
| selected-grid-min5 | 36.9% | 119,582 | 61,406 | 18.1% | 16 |
| area-pool-20pct | 33.0% | 137,466 | 68,137 | 20.5% | 73 |
| radius-pool-half-mile | 31.8% | 142,459 | 69,816 | 21.4% | 97 |

Baseline comparable-count distribution across all 486 targets: minimum 0, median 4, p90 8, maximum 8 (known for all targets). Widening supports 60/349 estimates (17.2%); all 137 baseline abstentions followed widening. Observed prices are below the baseline range in 39.3% and above in 28.9% of estimated cases. Low empirical range coverage is a material limitation of the existing ranges, not repaired or represented as calibrated by this screening decision.

## Remodel sensitivity

Only baseline masking was run after no challenger survived the initial gates, as predeclared. At/after-cutoff remodel years are masked on both the subject and entire comparable/training pool. This changes age-related selection/fitting inputs without inventing historical floor area, condition or renovation characteristics.

| Cohort | Targets | Estimates available / masked | MAE available / masked $ |
|---|---:|---:|---:|
| Full development | 486 | 349 / 349 | 158,188 / 158,767 |
| Recorded remodel at/after cutoff | 100 | 82 / 82 | 144,489 / 151,390 |
| Recorded remodel before cutoff | 211 | 155 / 155 | 128,954 / 127,317 |
| Unrecorded remodel | 175 | 112 / 112 | 208,675 / 207,692 |
| Conservative: before-cutoff + unrecorded | 386 | 267 / 267 | 162,395 / 161,032 |

Full paired masking comparison: 349 common targets/321 parcels; MAE delta +$579, percentile interval [−$2,868, +$3,827]; MAPE 26.98% → 27.06%; bias +$6,765 → −$3,545. Range coverage 31.81% → 29.80%, mean width $144,790 → $140,215. No confident accuracy effect is established. Unaffected target strata also change because the training/comparable inputs are masked. These runs do not separately identify target-only versus training-only effects.

The conservative cohort excludes 100 targets, changing the population. Coverage within the retained cohort is 267/386 (69.2%); estimates over the original full cohort are 267/486 (54.9%). Unknown remodel years remain explicitly unknown, not evidence of no remodel. Masking one field does not establish historical predictor availability; Track B remains unavailable.

## Reproduction, validation and A-09b

Run commands from this worktree. Raw reports and locks are ignored because they contain property-level evidence. Committed JSON contains aggregates only; outcome cells with 1–4 estimates are suppressed to null. No assessment performance is committed or calculated here. Fixed seed 90210, 500 parcel-cluster resamples, 2.5/97.5 percentile endpoints. These exploratory intervals do not account for multiple selection, retrospective bias or cross-parcel market dependence.

```sh
cd /Users/taswarmahbub/Donna-A04b
npm run benchmark:valuation -- --data "$PWD/src/data" --config evals/valuation/studies/a04b/development.config.json --methods "$PWD/evals/valuation/studies/a04b/candidates.ts" --phase development --out "$PWD/evals/valuation/results/a04b-exploration-rerun"
npm run benchmark:valuation -- --data "$PWD/src/data" --config evals/valuation/studies/a04b/sensitivity.config.json --methods "$PWD/evals/valuation/studies/a04b/sensitivity-methods.ts" --phase development --out "$PWD/evals/valuation/results/a04b-sensitivity-rerun"
```

After independent acceptance, A-09b uses the final clean candidate and the fresh `evals/valuation/results/a04b-handoff/assessment-lock.json`. Final generation uses `assessment.config.json` plus `assessment-methods.ts`: unchanged production-auto (selected), area-pool-20pct (exploratory), and production-auto.remodel-masked (selected-method sensitivity). The handoff config disables automatic masking because the baseline masked adapter is explicit; rejected challengers are not additionally masked. This preserves the baseline-only sensitivity stopping rule.

Lock-generation command (development only; already run for the delivered candidate):

```sh
npm run benchmark:valuation -- --data "$PWD/src/data" --config evals/valuation/studies/a04b/assessment.config.json --methods "$PWD/evals/valuation/studies/a04b/assessment-methods.ts" --phase development --out "$PWD/evals/valuation/results/a04b-handoff"
```

**A-09b only — do not execute during A-04b:**

```sh
npm run benchmark:valuation -- --data "$PWD/src/data" --config evals/valuation/studies/a04b/assessment.config.json --methods "$PWD/evals/valuation/studies/a04b/assessment-methods.ts" --phase assessment --lock "$PWD/evals/valuation/results/a04b-handoff/assessment-lock.json" --audit-log "$PWD/evals/valuation/results/a09b-assessment-invocations.jsonl" --out "$PWD/evals/valuation/results/a09b-assessment"
```

A-09b must verify clean HEAD, dataset/config/code/method identities and that the fresh development report has no method errors. Keep selected and exploratory findings distinct; do not retune after seeing assessment. Archive the append-only invocation journal and raw reports securely; publish aggregates only. Every invocation, including failures, is recorded. Never reuse exploration/sensitivity locks. If source, dependencies, runtime, methodology or dataset changes, regenerate a development lock in a fresh output directory before assessment and disclose why. A lock is an operational identity guard, not proof of researcher compliance or that assessment outcomes were never inspected.

Focused tests, lint, build and protected-file checks are recorded in `VALIDATION.md`. No production files, source data, shared contracts or other worktrees were modified. Full-suite execution is unnecessary because production code is unchanged.

## Remaining limits

ZIP-specific and condo-heavy targets; small R1/R2/R3 class-year cells; only 29/132 targets estimated in 2018 versus 85/97, 96/105 and 139/152 later. Sparse historical training limits early-year coverage. Results are conditional on observed eligible transactions and cannot establish accuracy for unsold properties or legal assessment fairness. Retrospective characteristics, January-to-sale-date differences, uncertain source coverage and uncalibrated ranges remain. Retaining baseline is a conservative development decision, not a claim that its 26.98% MAPE or 31.81% range coverage is adequate for every use. No final assessment conclusions are available.
