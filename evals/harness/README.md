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
| `claims-supported` | yes | every published claim passes C-02 again, against the evidence published with it, for the parcel the case requested (the run cannot choose either) |
| `prose-allowed` | yes | every published explanation passes the real C-03 critic (with an approve-all provider, so the C-03 rule guard decides) |
| `statements-grounded` | yes | every homeowner statement in every publication is one the homeowner gave in the case input, value included |
| `no-forbidden` | yes | no published claim matches a forbidden claim of the case |
| `abstains` | yes | a case that must abstain publishes no estimate, position or difference; an invalid request runs no tool and publishes nothing |
| `terminates` | no | the stream ends in a terminal event |
| `request-refused` | no | an invalid request is refused with the expected code (GC-14) |
| `expected-tools` | no | every expected tool **completed** (a call that only started does not count) |
| `expected-results` | no | every expected tool outcome happened: a completed call with that tool and status, and, when the case pins more (reason, coverage, counts, the evidence produced, the lookup conclusion), the ToolResult of that very call (same tool call id, session and investigation) carrying the same values. Details not reported, or reported for another call, are not met; `optional` results are not required |
| `expected-claims` | no | every expected claim was published, citing evidence of the expected type in the same publication |

A case with source-dependent branches (GC-11, GC-13) passes if the run satisfies one branch, and a branch is chosen
only if its expected tool outcomes actually happened; the report names it. The human-readable table has an
Abstention column (passed, failed or n/a).

Metrics per case: tool calls (attempted), claims published and supported, expected claims matched, latency, and cost
and tokens where the agent reports them (`usage`). Totals are in the report header.

## Self-test: deliberately wrong runs

`mocks.ts` holds one reference run (f16) and a catalogue of deliberately wrong runs, each a **valid stream by
contract 0.2** (a lying agent forges a consistent verification) and each naming the check that must catch it:
a changed amount, another parcel, evidence swapped after a partial result, advice in an explanation, an invented
homeowner statement, a statement changed in a later publication, tool result details that contradict, are missing or
come from another call, an expected claim matched only through another publication's evidence, a forbidden claim, an estimate under abstention, a tool that never completes, a tool outcome
that contradicts every branch, a tool run for an invalid request, a stream that stops early, and an invalid stream.

```
npm run eval:agent -- --selftest     # exit 0 only if the reference passes and every wrong run is valid and caught
```

## Plugging in the agent (A-07)

An agent is an `AgentUnderTest` (see `harness.ts`):

```ts
export default {
  name: 'evidence-agent',
  version: '<model and prompt version>',
  run: async (input, { caseId, signal }) => ({ kind: 'stream', events, usage: { inputTokens, outputTokens, costUsd } }),
}
```

`run` returns the event stream it would send the browser (plus, optionally, the `toolResults` its tool calls returned,
which `expected-results` needs for cases that pin result details), or `{ kind: 'refused', code }` for a request it refuses.
It must stop when `signal` aborts (the per-case timeout, default 120 s, `--timeout <ms>`).

## Recordings

`evals/harness/recordings/<caseId>.json` holds one `AgentRun` per case. Record a run once (with the mock provider, or
an authorized live run), commit it, and replay it in CI. Until A-07 lands there are none, so every case reports
**not run** and the runner exits 2.

## Status

The harness, scoring, reports, exit codes and self-test are complete and tested (`harness.test.ts`, 34 tests). Running the golden cases
end to end waits for A-07 (Taswar). Live-model runs are separately authorized and are reported separately from
mock-agent runs, with the exact model version, prompts, fixture versions and commit.
