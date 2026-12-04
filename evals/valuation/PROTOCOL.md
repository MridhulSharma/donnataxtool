# A-04b / A-09b protocol proposal — approval required

Status: **proposed; no real-data development or assessment authorized or performed**.
The independently accepted A-04a logic is locally integrated exactly. Its eventual
upstream ancestry must be reconciled before execution. Latest known upstream main
`d7875bda1c2247af610a244581b4ae62d28db099` was not merged here; no A-03 work changed.

## Proposed periods and rationale

- Development outcomes: **2018–2021**, assessed at each year's January 1 cutoff.
- Reserved final assessment outcomes: **2022–2024**.
- Preserve every eligible earlier transaction for training, subject to the actual
  production six-calendar-year training window, strict benchmark cutoff and entire
  target-parcel exclusion. A 2018 target can train on eligible 2012–2017 sales;
  thin class histories may still force fallback or abstention. Do not replace this
  with a random split or trim earlier training years to the outcome period.
- Exclude 2025 and partial 2026 from the primary assessment proposal because their
  descriptive counts/observation coverage are much smaller, not because of errors.
  Any later supplementary cohort requires a separately predeclared protocol.

`proposed-periods.json` records this proposal, residential classes R1/R2/R3/CD,
seed/repetitions and remodel-sensitivity reporting. It selects no new screening
thresholds. **A human must approve the periods, classes, comparisons and candidate
selection rule before any real-data valuation experiment.** No automatic approval
is inferred from the presence of this JSON or a reproducibility lock.

Descriptive coverage command (no estimator calls), current pinned extract
`local-extract.fy2026.r1.4645d8d14a68`, A-04a-aligned eligibility:

| Year | Eligible outcome transactions |
| --- | ---: |
| 2018 | 132 |
| 2019 | 97 |
| 2020 | 105 |
| 2021 | 152 |
| 2022 | 115 |
| 2023 | 122 |
| 2024 | 98 |
| 2025 | 25 |
| 2026 | 23 |

Development proposal totals 486, assessment proposal 335, **before method
abstentions**. These are descriptive transaction counts, not independent parcel
counts, statistical power calculations or valuation-performance findings. Full
class-year counts and flagged/unrecorded remodel counts are generated separately
in coverage.json; no class-year cell is guaranteed sufficient for a method.
The source ends at 2026-09-04, and a date span does not establish complete reporting.

Reviewers previously reported 515 of 1,808 eligible sales on parcels with remodel
years in/after the sale year and 27 same-day groups containing retained market sales
that the old benchmark policy excluded. Those were descriptive review counts, not
valuation results. The new target policy reuses A-04a, and the new sensitivity
infrastructure makes the remodel issue visible without pretending to repair history.

## Selection and assessment sequence

1. Independently accept this integration delta, reconcile accepted A-04a with its
   upstream merge/rebase, install clean locked dependencies, pin code/data identity,
   then regenerate coverage only. Source/data changes require fresh evidence.
2. Get human approval of the proposed periods/classes and planned comparisons.
   Define A-04b candidate screening configurations without reading assessment
   errors. Predeclare a development-only selection criterion balancing paired
   accuracy/bias, own-population coverage/abstentions, ranges and sample size;
   do not let a high-abstention candidate win solely on its easy subset.
3. A-04b may run approved development outcomes only. Report all considered methods,
   parameters, errors, cohort sizes and common-target results. Avoid tuning screening
   cutoffs on the assessment period or selecting final years from their errors.
4. Freeze selected methods, configuration, sensitivity/cohort rules, source/dependency
   snapshot and dataset identity. Run the final development configuration to create
   a new-generation assessment lock. Preserve prior exploratory development runs;
   a final lock cannot demonstrate that nobody inspected held-out labels earlier.
5. Only after approval, A-09b runs assessment using that exact lock and explicit
   `--phase assessment`. Record every invocation, including rejected/repeated ones,
   in the default journal or a preserved `--audit-log`. Failed journal writes prevent
   execution. Do not delete failed attempts, select a favorable seed, or silently
   retune after assessment. Any corrected/new method starts a separately labelled
   benchmark generation and protocol, not an overwritten final report.
6. Report class-year targets, distinct paired parcels, estimates/abstentions and
   errors before interpreting point metrics. Both own-population metrics and paired
   common-target deltas are mandatory. Keep the entire fixed eligible cohort across
   methods. Parcel-cluster intervals are exploratory; sparse classes/years and
   remodel strata can be too small for useful conclusions. No power claim follows
   from the aggregate counts above; future consultation may be needed.
7. Preserve JSON/Markdown, exact config, development lock, all journals, source/data/
   dependency hashes and evaluated SHAs. Generated artifacts stay outside Git by
   default. Do not label mock/synthetic fixture arithmetic as empirical performance.

## Remodel comparisons and limitations

A. Available-characteristics production baseline.
B. Same actual estimator with recorded remodel year at/after cutoff year masked to
null on **target and all comparable/training property inputs**.
C. Per-target remodel strata plus a conservative posthoc cohort omitting flagged
and invalid target years. Unknown years remain explicitly counted, not certified
unremodeled. No method gets a different target-selection denominator.

Reports give target flags separately from flagged pool/pre-cutoff-transaction
parcels, paired results within strata, retained/removed cohort sizes, within-cohort
coverage and estimated count divided by the full original eligible population.
An unknown year does not establish that remodeling never occurred. A year-only
field cannot locate remodeling before/after January 1 within that year, so masking
is conservative. Masking does not recover earlier area/condition/age, does not
remove all target/comparable/training leakage, and may remove useful information.
Changes in coverage or accuracy require interpretation, not automatic preference.

The adapter tags copied features with the analytical fiscal-year context required
by the production API; this is **not** evidence that those characteristics were
observed in that historical year. The report retains the actual source assessment
vintage and unknown characteristic observation date separately. All input data
remain unchanged. Track B remains unavailable without genuine dated snapshots.

## Reproducibility guard boundaries

New generation: `a09a-2-a04a-remodel`. Old locks are rejected. All versioned/unignored
project files plus literal runner dependencies and the external adapter's static
module closure are hashed, along with normalized config, dataset/manifest identity,
method parameters, package-lock identity and runtime. This is conservative: even
unrelated covered documentation/test changes invalidate a lock. Installed package
bytes, arbitrary environment/network/filesystem reads, runtime-generated code and
researcher behavior are not independently attested. External adapters are trusted
local code and require literal module dependencies; use clean `npm ci` and preserve
the execution environment. Journal files are append-only through the runner but
not tamper-proof. Neither locks nor journals independently enforce scientific conduct.
