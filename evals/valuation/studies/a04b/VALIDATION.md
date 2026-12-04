# A-04b validation

- `npm ci --ignore-scripts`: passed; dependency lock unchanged.
- Initial predeclared benchmark/valuation/integrity/stats run: **135 passed, 0 failed**.
- Final focused run after handoff adapter freeze: **136 passed, 0 failed**
  (50 accepted benchmark, 4 study, 10 valuation, 65 sales integrity, 7 statistics).
  Command: `npm test -- evals/valuation src/lib/__tests__/valuation.test.ts src/lib/__tests__/salesIntegrity.test.ts src/lib/__tests__/stats.test.ts --reporter=json --outputFile=/private/tmp/a04b-final-focused.json`.
- `npm run lint`: passed; existing `src/lib/useSubject.ts:86` React warning.
- `npm run build`: passed (`tsc -b && vite build`, 244 modules).
- Development exploration CLI: passed, 486 identical targets across six methods,
  no method errors; clean predeclared commit. Baseline remodel CLI: passed,
  486 targets across two methods, no method errors; clean commit.
- Final handoff CLI uses development only, three fixed methods, same target cohort.
  Its fresh ignored report/lock record final clean HEAD and final code/config identities.
  The final delivery checks lock/report identity, absence of method errors, unchanged
  aggregate results and development-only target years. Assessment remains unexecuted.
- `git diff --check`: required before commit and on final branch delta.
- Protected-file check: only `evals/valuation/studies/a04b/` changes relative to
  `e64556a26ce279d9398b9e783746e2727f45ff7e`; production valuation, tuning,
  data artifacts, registry/runtime, contracts, package lock and unrelated files unchanged.
- Aggregate export: no rows, parcel/target IDs, observed prices, transaction dates,
  or comparable-sale records. Class-year counts retained; outcome metrics from cells
  with 1–4 estimates suppressed. Full raw evidence stays in ignored local results.
- No full suite: production code unchanged. No real assessment, model calls,
  source database copying, pushes, merges or other-worktree edits.

Local evidence: `/private/tmp/a04b-focused.json`,
`/private/tmp/a04b-final-focused.json`, `/private/tmp/a04b-final-lint.log`,
`/private/tmp/a04b-final-build.log`; raw reports under ignored
`evals/valuation/results/a04b-{exploration,sensitivity,handoff}/`.

Regeneration commands and A-09b instructions: `REPORT.md`. Earlier exploration and
sensitivity locks are incompatible with the final handoff and must not be reused.
