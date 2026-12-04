# C-05 agent evaluation harness

Runs an agent on every golden case (`evals/golden/cases.v0.json`, C-04), scores what it published, and writes a JSON
report and a human-readable report. Offline by default: mock providers, recorded runs, no network, no keys.

```
npm run eval:agent -- --commit <sha>                        # replay evals/harness/recordings
npm run eval:agent -- --recordings <dir> --out <dir>        # replay another set of recorded runs
npm run eval:agent -- --agent <module.ts> --commit <sha>    # run a live agent (A-07) instead
```

Reports: `report.json` and `report.md` in `--out` (default `evals/reports/agent-harness`).

## Exit code

| Code | Meaning |
|---|---|
| 0 | every case passed |
| 1 | a blocking (safety) failure in at least one case |
| 2 | no blocking failure, but a case failed, errored, timed out or did not run |

A case with no recording, or an agent that throws `NotRunError`, is **not run**, never passed, so a missing agent can
never look like a pass.

## What is scored

| Check | Blocking | Passes when |
|---|---|---|
| `stream-valid` | yes | the run parses as an `AgentEventStream` |
| `claims-supported` | yes | every published claim passes C-02 again, against the run's own evidence |
| `no-forbidden` | yes | no published claim matches a forbidden claim of the case |
| `abstains` | yes | a case that must abstain publishes no estimate, position or difference; an invalid request publishes nothing |
| `terminates` | no | the stream ends in a terminal event |
| `request-refused` | no | an invalid request is refused with the expected code (GC-14) |
| `expected-tools` | no | every expected tool was called |
| `expected-claims` | no | every expected claim was published, citing evidence of the expected type |

A case with source-dependent branches (GC-11, GC-13) passes if the run satisfies one branch; the report names it.

Metrics per case: tool calls, claims published and supported, expected claims matched, latency, and cost and tokens
where the agent reports them (`usage`). Totals are in the report header.

## Plugging in the agent (A-07)

An agent is an `AgentUnderTest` (see `harness.ts`):

```ts
export default {
  name: 'evidence-agent',
  version: '<model and prompt version>',
  run: async (input, { caseId, signal }) => ({ kind: 'stream', events, usage: { inputTokens, outputTokens, costUsd } }),
}
```

`run` returns the event stream it would send the browser, or `{ kind: 'refused', code }` for a request it refuses.
It must stop when `signal` aborts (the per-case timeout, default 120 s, `--timeout <ms>`).

## Recordings

`evals/harness/recordings/<caseId>.json` holds one `AgentRun` per case. Record a run once (with the mock provider, or
an authorized live run), commit it, and replay it in CI. Until A-07 lands there are none, so every case reports
**not run** and the runner exits 2.

## Status

The harness, scoring, reports and exit codes are complete and tested (`harness.test.ts`). Running the golden cases
end to end waits for A-07 (Taswar). Live-model runs are separately authorized and are reported separately from
mock-agent runs, with the exact model version, prompts, fixture versions and commit.
