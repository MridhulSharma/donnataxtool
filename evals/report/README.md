# C-08 integration report

Runs the final suites on one candidate commit and publishes one report: test inventory, failures, known defects,
pending tests, cost and latency, limitations and release blockers, with a verdict for demo approval.

```sh
npm run eval:report                                  # every suite present on this commit
npm run eval:report -- --skip-browser                 # without Playwright (then reported as missing)
npm run eval:report -- --harness-agent <module>       # the C-05 harness with a real agent (A-07) instead of recordings
```

Output goes to `evals/reports/integration-<short sha>/`:

- `report.md`: the human-readable report
- `report.json`: the same data, for tools
- `agent-harness/`: the C-05 harness's own report
- `logs/`: each suite's raw output

Commit that folder with the candidate, as `baseline-0ce7500` was for C-00. Exit code: 0 approved, 1 blocked,
2 incomplete.

## How results are collected

| Suite | Runs if the commit has | Read from | Mode |
| --- | --- | --- | --- |
| Unit, contract, verifier, golden, C-05 self-tests, C-06 adversarial | always | vitest `--reporter=json` | offline |
| C-05 agent harness | `evals/harness/run.ts` | its `report.json` | **integrated** only if the agent declares backend `live`; otherwise mock |
| C-07 browser regression | `playwright.config.ts` | Playwright `--reporter=json` | **integrated** only if the run's metadata says `backend: live`; otherwise mock |

**Mock versus integrated.** A suite is integrated only when its own output says so. Nothing is inferred and nothing is
assumed: a suite that does not say is mock. For the harness, the A-07 adapter must set `declaredBackend: 'live'`. For
the browser suite, the live-backend configuration (B-06) must set `metadata: { backend: 'live' }` in Playwright's
config.

**Traceability.** Before anything runs, the commit and whether the working tree is clean are read. Every result records
the commit it ran on, and a result for another commit is a blocker. Earlier report folders don't count as changes.

## The verdict

**Blocked** by any of these:

- an unknown candidate commit, or uncommitted changes
- results for another commit
- a failing test, including a flaky one
- a blocking harness failure
- an open critical defect in `register.json`
- harness or browser results that are only mock: demo approval needs integrated results

**Incomplete** by any of these:

- a required suite missing
- a suite that doesn't record its commit
- a suite with no tests
- golden cases not run
- an invalid register entry
- an unknown working-tree state

**Approved** only with neither.

Tests that pin a known defect and fail as expected are listed under the defect. They don't block on their own; the
defect's severity decides that. todo, fixme and skipped tests are listed as pending and never counted as passing.

## The register

`register.json` holds the known defects (id, severity, status, area, owner, summary, the test that pins it) and the
standing limitations. Update it when a defect is fixed or found. Only `open` + `critical` blocks.

## Where things stand

Run on a scratch merge of main with C-05, C-06 and C-07, the report is **blocked**, as expected, and only because the
harness and browser results are mock: A-07 and B-06 don't exist yet.

| Suite | Tests | Failed | Pending | Expected failures |
| --- | --- | --- | --- | --- |
| Unit and evaluation tests | 1846 | 0 | 8 (4 A-07 todos, 2 need the source DB, 2 A-08) | 0 |
| C-05 harness | 16 golden cases | 0 | 16 (not run: no recordings) | 0 |
| C-07 browser | 39 | 0 | 4 | 2 (D-07-2, D-07-3) |

Merging C-05 and C-07 conflicts only in `.gitignore` and `package.json`, where both add lines in the same places. Keep
both sides.
