# C-08 integration report

Runs the final suites on one candidate commit and publishes one report. The report covers:

- the test inventory
- coverage
- failures
- known defects
- expected failures and pending tests
- cost, latency and provenance
- limitations
- release blockers

It ends with a verdict for demo approval. It **fails closed**: missing, stale, malformed, contradictory or merely
declared evidence never approves.

```sh
npm run eval:report                          # the harness on the composed runtime (default)
npm run eval:report -- --harness replay      # the harness replaying recordings instead
npm run eval:report -- --skip-browser        # without Playwright (then reported as missing)
```

The report goes to `evals/reports/integration-<short sha>/`: `report.md` and `report.json`, which are the files to
commit with the candidate. Each run's raw results and logs go into a fresh `<invocation id>/` folder inside it. Those
folders are git-ignored, because they hold full local paths and console output.

Exit code: 0 approved, 1 blocked, 2 incomplete.

## Files

| File | Role |
| --- | --- |
| `runner.ts` | Runs the suites and builds the report. Every outside dependency (child processes, git, files, clock) is injected |
| `run.ts` | The command line: the real dependencies around `runner.ts` |
| `collect.ts` | Pure functions: reads and reconciles each suite's result, checks coverage and the register, decides the verdict, renders Markdown |
| `register.json` | The known defects and standing limitations |
| `collect.test.ts`, `runner.test.ts`, `testkit.ts` | 55 tests: every rule below, in JSON and Markdown, and every runner failure mode, on a fake world |

## How a result becomes evidence (runner)

1. **HEAD and working-tree cleanliness are read before anything runs, and again after.** HEAD moving, or the tree
   changing, blocks. Earlier report folders don't count as changes.
2. **Each child writes into a fresh folder named for this invocation.** A result file that existed before the child
   ran, was not written, or is older than the child (with a 2 s tolerance for coarse file clocks) is stale and not used.
3. **Each child has a deadline** and is killed with `SIGKILL` past it. A child that times out, is killed, cannot start,
   or ends with an exit code that doesn't fit its result makes the suite untrusted:
   - vitest: 0 exactly when nothing failed
   - harness: 0 all pass, 1 a blocking failure, 2 otherwise
   - Playwright: 0 exactly when nothing was unexpected
4. **Each result is bound to the invocation.** The harness report must name the candidate commit, the pinned catalogue
   digest, and a `generatedAt` after the child started. Vitest's and Playwright's own start times must also come after
   the child started.
5. **Children don't inherit the runner's `NODE_ENV`**, so vitest sets its own `test`.

## Execution provenance

How a suite ran is decided by the **runner, from the command it chose**, and never read from the suite's output.
A report's `declaredBackend: live` and Playwright `metadata.backend: live` count for nothing. Two properties are kept
apart:

| Property | Values |
| --- | --- |
| application | `none` (no agent or backend), `replay` (recorded output, not executed), `mocked-backend` (a synthetic transport stands in for the backend), `composed-runtime` (the actual merged application) |
| model transport | `none`, `offline-mock`, `live` |

- **The harness by default runs `evals/harness/integrated-agent.ts`.** That is the composed runtime with an
  `offline-mock` model transport, which is **integrated**. A report that doesn't match what the runner ran (for
  example, the runner ran the composed runtime but the report says `replay`) is a contradiction and blocks.
- **The browser suite is the mock-backed C-07 suite** (`mocked-backend`). It stays mock until an offline-runtime
  browser suite exists (B-06).

## Reconciliation (contradictions block)

- **vitest:**
  - `numTotalTests`, `numPassedTests`, `numFailedTests`, pending plus todo, and `success` must match the individual
    assertions
  - a file reported passed must have no failures
  - a file reported failed must have one
  - unknown statuses are malformed
- **Harness:**
  - totals must match the cases (passed, failed, errors, timed out, not run, blocking)
  - a passing case may have no failed check and no blocking failure
  - a failing case must have a failed check, and its blocking flag must match its checks
  - no case may be reported twice
  - counts must be non-negative integers
- **Playwright:**
  - any global error blocks
  - every non-skipped test needs attempts with known statuses
  - an `expected` test has exactly one attempt, with the expected outcome
  - `flaky` needs a failed attempt and a later pass, and counts as a failure
  - an `unexpected` test's last attempt must not have passed
  - `stats` must match the tests

## Coverage (each unmet requirement blocks)

- **Unit areas with executed tests**, not only pending ones:
  - shared contracts
  - verifiers (C-02, C-03)
  - tool registry (A-05)
  - agent runtime (A-06 to A-08)
  - golden cases
  - C-05 harness
  - C-06 adversarial
  - C-06 runtime-limit enforcement
- **Browser:** executed tests for both assisted mode and the manual tool.
- **Golden:**
  - every case of the pinned `evals/golden/cases.v0.json`, at its digest, evaluated, with none missing and none extra
  - every case passed
  - every passing case on a branch the catalogue allows
  - nothing left unassessed
- A suite with nothing executed blocks.

## The register

`register.json` must load and validate: a missing file, invalid JSON, a missing defects or limitations list, a
malformed entry or a duplicated id each block. Nothing is silently dropped. On top of that:

- An **open critical** defect blocks.
- Every expected failure must reference an **open, registered** defect id.
- A defect marked `fixed` or `accepted` that is still pinned by an expected failure is a contradiction and blocks.

## Measurements

These are kept as the harness measured them, and unknown stays unknown:

- **Cost and tokens**, with per-direction coverage.
- **Latency.** Its kind (execution, or replay playback) is reported. It is **unknown**, not 0, when nothing ran, and
  recorded execution time is kept separately.
- **Dataset identity** from the evidence.
- **Recording digests**, with declared model, prompt, fixture and dataset versions, marked unverified.

Expected failures are counted separately from passes, per suite and per area. Unassessed golden items, partial cost
coverage and replay playback are listed under "not passing, not blocking", never as passes.

## Where things stand

On a scratch merge of main with the C-05, C-06 and C-08 corrections, the report is **blocked**, truthfully:

- **Unit:** 2417 executed, 0 failed, every required area covered.
- **Harness:** integrated (composed runtime, offline-mock transport) and trusted, but 0/16 golden cases pass. The demo
  runtime holds only fictional FY2027 data, and 15 golden items need semantic assessment.
- **Browser:** the browser suite is on C-07's stacked branch and not yet in main.

The readiness criteria were not weakened to get a different result.
