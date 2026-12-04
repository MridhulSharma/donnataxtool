# A-04b predeclared development experiment

Authorization: user's A-04b instruction approves 2018–2021 development and reserves
2022–2024 assessment. This declaration and the adapters are committed BEFORE reading
any real-data valuation performance. Baseline code: e64556a26ce279d9398b9e783746e2727f45ff7e.
No assessment performance will be calculated by this assignment.

Use the accepted A-09a runner, verified committed artifacts, identical target cohort,
strict pre-January-1 transactions and whole-target-parcel exclusion. Preserve all
six-year training history available before the cutoff. No random split, historical
snapshot invention, price-based target tuning, or production threshold changes.

## Six methods (baseline plus five alternatives)

- production-auto: unchanged production TUNING and automatic regression/time/raw fallback.
- window-12: abstain if production needed a window beyond 12 months.
- window-24: abstain if production needed a window beyond 24 months.
- selected-grid-min5: abstain if the production selected grid contains fewer than five.
- area-pool-20pct: narrow input pool to +/-20% subject area before calling production.
- radius-pool-half-mile: narrow input pool to 0.5 mile; preserve missing-location behavior.

Time/count guards do not refit/reselect comparables or widen until five are found.
They test conservative refusal policies, NOT fully retuned minimum/window algorithms.
Pool restrictions apply to BOTH training and comparables and can change regression
or fallback behavior; do not attribute them solely to comparable screening.
Production hardcodes 1-mile, +/-25% area, +/-15-year bands, windows 12/24/36/48,
minimum 3, maximum 8, six-year training, >=30 regression and >=15 trend observations.
The public interface cannot independently widen geographic/area bands, lower the
minimum, or force fallback without modifying/recreating production code. Such changes
are outside this efficient interface-limited experiment. No global TUNING mutation.

Motivation: shorter windows reduce older-sale reliance; five selected parcels tests
thin-grid abstention; tighter physical/geographic pools test similarity/locality
against lost coverage and model support. This is a small one-factor policy set,
not exhaustive search. Classes/years/target eligibility stay fixed across methods.

## Predeclared selection rule

Retain production unless a candidate meets ALL conditions:
1. At least 95% of baseline's number of estimates and >=30 common estimated parcels.
2. >=5% lower paired MAE; no increase in paired MAPE; paired MAE percentile-bootstrap
   upper endpoint below zero (exploratory, not confirmatory statistical evidence).
3. Paired MAE improves in >=3 development years, each with >=20 common targets;
   no assessed year worsens by >10%. Sparse/unsupported year evidence fails this gate.
4. Absolute paired bias worsens by no more than 10% of baseline paired MAE; range
   coverage does not fall >5 percentage points, and average range width grows <=10%.
5. Any survivor must retain its paired MAE advantage under the existing remodel
   masking sensitivity on both target and pool. If none survives gates 1–4, run the
   baseline available/masked comparison only; do not spend time testing rejected
   alternatives' sensitivity or claim those results exist.

If several survive, prefer greatest paired MAE improvement; ties favor coverage,
then unchanged production when evidence remains weak. Own-population errors are
reported, never used alone to reward abstention. All method/year/class counts,
coverage, bias, ranges and common-target bootstrap results remain visible.

For the A-09b handoff, retain the selected methodology plus baseline and the strongest
coverage-retaining challenger (>=95% baseline estimates, >=30 common parcels; lowest
paired MAE, ties higher coverage). If no challenger qualifies, retain baseline plus
the highest-coverage challenger, labelled exploratory. Remodel variants are required.
This rule is fixed now, before the development metrics, not chosen using assessment.

Bootstrap: fixed seed 90210, 500 parcel-cluster resamples; computationally modest,
exploratory percentile intervals with Monte Carlo uncertainty. Small cells, multiple
candidate comparisons, snapshot leakage and correlated market shocks limit certainty.
Masking does not restore historical area/condition; missing remodel is not no remodel.
Track B remains unavailable. No appraisal/legal certification or accuracy guarantee.

Raw development JSON/rows stay in ignored results directories. Commit only aggregates
without target IDs, addresses, transaction-level prices, or raw property records.
After selection/report commits, create a NEW compatible lock on the final clean
candidate using DEVELOPMENT only; assessment remains unexecuted and journaled later.
