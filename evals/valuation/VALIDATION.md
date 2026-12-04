# A-09a Round 2 validation

Accepted A-09a: `ab1adeb5997ad57912e7b5cfd87f8583cb632e20`.
Accepted A-04a: `cd0ebee451c57144ca7269b74e8e46b27b710abb`, integrated by
`a1c0d1b70388e55e7f70e476b94d3d0ef0dc23f0`. Subsequent changes are benchmark-only;
accepted production files are byte-identical to A-04a. No dataset, contract,
extraction, deadline, frontend or other-worktree changes were made.

## Completed validation

- All **30 original benchmark tests pass**, with canonical fixture IDs. The old
  duplicate fixture now uses exact copies; differing deed metadata is separately
  tested as an A-04a conflict, rather than weakening production validation.
- Expanded benchmark suite: **50 passed** (30 original + 20 new controls).
- UTC affected benchmark/valuation/integrity/registry/demo/verifier/integration:
  **765 passed** across 28 files. The same 765 tests passed in the full New York run.
- `TZ=America/New_York npm test`: **2,061 passed, 2 skipped, 0 failed** (2,063 total).
  Existing skips require the unavailable source database; no database was copied.
- Compatible independent controls: **19/19 passed under UTC and New York**.
- Final build: exit 0. Lint: exit 0, existing useSubject.ts:86 warning only.
- Diff whitespace checks passed. Evidence: `/private/tmp/a09a-round2/`.

## Independent controls and mutation sensitivity

Original Claude review artifacts remain untouched. Copies are separately labelled.
Canonical fixture parcel labels were substituted with ten-digit IDs. T3 masks only
quoted ten-digit PID strings before retaining its original secret-substring checks,
because the canonical IDs coincidentally contain `90000`. T7R replaces an obsolete
metadata-duplicate expectation with A-04a material-conflict expectations and adds a
separate exact-copy scenario preserving the original duplicate/accounting intent.
No isolation, metric, paired-bootstrap or lock assertion was weakened. Identifier-
only results (17/19), compatible results (19/19), originals and the exact adaptation
notes are all retained separately. The first sandbox journal-write failures were
rerun with permission; they are not reported as implementation failures.

Permanent lock mutation controls change eleven categories of copied project files,
including the sales integrity helper, valuation/tuning, contracts, loader, integrity
script, adapter, new source path, config and package lock; each invalidates the lock.
External helper changes and an ignored literal-import dependency are also covered.
Two deliberate implementation mutations in disposable copies were detected:

1. Omitting salesIntegrity.ts from identity: the selected lock-mutation test fails.
2. Masking only the target, leaving the pool unchanged: the selected masking test
   fails (recorded 2025 remains where null is required).

The unselected tests in these two filtered mutation commands are reported as skipped;
they are not skipped candidate regressions. Earlier 13/13 reviewer mutation evidence
is preserved, not represented as a newly repeated campaign.

## Synthetic CLI and empirical execution boundary

Standalone smoke uses a synthetic config with remodelSensitivity enabled, a fresh
development directory and a new-generation locked assessment directory. Expected
fixture arithmetic is unchanged: 3 targets; production-auto and its masked variant
each estimate 2 at $200,000 and abstain on 1; ranges $150,000–$250,000; MAE $125,000;
MAPE 35%; signed bias -$125,000; coverage 2/3; range coverage 1/2. Initial-window
variants abstain on all three. The fixture has no recorded remodels; separate tests
exercise masking effects on real production regression and on paired cohort metrics.
Smoke outputs and the invocation journal are preserved outside Git.

Real-data activity was descriptive coverage only: no estimator calls, error metrics,
parameter experiments or assessment. Proposed development **2018–2021** and assessment
**2022–2024** remain pending human approval; see PROTOCOL.md. Track B remains unavailable.

## Original acceptance record

# A-09a validation

Implementation baseline: `da134d1003a9482be830ce0399f778e37f9650c1`.
Only benchmark infrastructure and additive command/ignore entries change. Production
valuation, screening, datasets, agent runtime and shared contracts are unchanged.

- Focused benchmark suite: **30 passed** (synthetic inputs only).
- UTC benchmark + existing valuation/statistics tests: **47 passed**.
- New York full suite: **1,966 passed, 2 skipped, 0 failed** (1,968 total).
  The two existing skips require `02134.db` for source reproduction. No database
  was copied or created to bypass those skips.
- `npm run lint`: passed; existing `src/lib/useSubject.ts:86` warning remains.
- `npm run build` and `git diff --check`: passed.

Commands:

```sh
npm test -- evals/valuation
TZ=UTC npm test -- evals/valuation src/lib/__tests__/valuation.test.ts src/lib/__tests__/stats.test.ts
TZ=America/New_York npm test
npm run lint
npm run build
git diff --check
```

Synthetic CLI smoke uses the two development/assessment commands in README.md,
with a fresh output directory for each and the development assessment lock.
Fixture expectations: 3 assessment targets, 2 production-auto estimates, 1
abstention, $200,000 estimates, $150,000–$250,000 ranges, MAE $125,000, MAPE 35%,
bias -$125,000, RMSE approximately $145,773.797, estimate coverage 2/3 and range
coverage 1/2. Initial-window-only abstains on all three. No empirical performance
result is claimed; no real-data benchmark or paid model request was executed.

## Deliberate leakage mutation checks

The unmodified temporal suite passes all 12 tests. In two disposable copies of
`evals/valuation/`, with production dependencies read-only:

1. Change `s.date < target.cutoff` to `s.date <= target.cutoff` in `split.ts`.
   The temporal suite fails **one** test: cutoff-day $222 incorrectly joins the
   expected earlier $111 transaction.
2. Remove `pool`'s `p.pid !== target.pid` filter in `split.ts`.
   The temporal suite fails **seven** tests, including subject-parcel exclusion,
   regression/time-adjustment isolation and the defensive invariant checks.

The real implementation was never mutated. These failures demonstrate that the
suite detects deliberate transaction leakage rather than merely checking a happy
path. Equivalent guard-mutation controls are permanent in `temporal.test.ts`.
Temporary execution evidence is under `/private/tmp/a09a-validation/` on the
implementation machine; generated evidence is not committed as empirical results.
