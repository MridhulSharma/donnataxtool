# A-09b validation

- Preflight PASS on clean `2079d5ab10900f32da60eb7471d85fffe09db1af`:
  frozen committed development selection and criteria agree; actual dataset,
  method descriptors, configuration, complete source/dependency/runtime identity
  and original assessment lock match. No previous assessment output/journal existed.
- Exactly **one real held-out assessment invocation**, **one completion**,
  **zero technical failures**, **zero reruns**. Journal events: started,
  configuration, prepared, report-written, completed. Invocation ID:
  `ee24b2f3-e9f8-48ea-89af-95ce5a0aba51`.
- Runner exited 0: 335 targets, 320 distinct parcels, identical eligible IDs across
  three locked methods, zero method errors. Target years are exactly 2022–2024.
- Assessment signature and all identity fields match preflight and original lock.
  Original lock, development selection record and predeclaration content unchanged.
- `npm test -- evals/valuation --reporter=json --outputFile=/private/tmp/a09b-assessment/focused-tests.json`:
  **54 passed, 0 failed, 0 pending** (50 benchmark + 4 study tests).
  Synthetic test assessment invocations use a separate default journal; they are not
  real held-out valuation assessment repetitions.
- Aggregate export validated: no raw rows, parcel/target identifiers, individual
  prices, transaction dates or comparable-sale records; class-year counts reconcile
  to 335; tiny nonempty outcome cells suppressed to null. Unavailable metrics stay null.
- SHA-256 checks confirm the preserved raw JSON/Markdown report, original lock and
  dedicated assessment journal match the hashes in `assessment-summary.json`.
- `git diff --check` and staged/final branch diff checks passed.
- Only `evals/valuation/studies/a09b/` was added relative to the evaluated commit.
  Production valuation, tuning, data, contracts, dependencies, application code and
  original A-04b records/configuration remain unchanged.
- No full-suite rerun, lint or build: application code was unchanged; A-04b already
  passed 136 focused tests, lint and build. No paid calls, database copying,
  fetching, rebasing, pushing, merging or other-worktree modifications.

Preserved evidence: ignored `evals/valuation/results/a09b-assessment/`, dedicated
`evals/valuation/results/a09b-assessment-invocations.jsonl`, original ignored
`evals/valuation/results/a04b-handoff/` and temporary local preflight/test evidence
under `/private/tmp/a09b-assessment/`.

Report-only commits change the project-wide reproducibility fingerprint. The
original unchanged lock and assessment evidence identify the clean evaluated
commit above; the lock was not regenerated for the report commits. Any future
reproduction requires separate authorization and the exact original evaluated
source/runtime/dataset/configuration, preserving this run rather than overwriting it.
