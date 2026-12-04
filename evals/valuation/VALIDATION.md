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
