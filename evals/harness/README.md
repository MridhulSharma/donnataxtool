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
| 2 | no blocking failure, but a case failed, errored, timed out or did not run, or there were no cases |

Nothing that was not evaluated counts as passed: a case with no recording, or an agent that throws `NotRunError`, is
**not run**; a case whose agent misses its deadline is **timeout** (also when the answer arrives after the deadline but
before the timer could fire, because the agent blocked the thread); a case with no checks, or a case that specifies
nothing to evaluate, never passes; a harness run with no cases exits 2.

## What is scored

| Check | Blocking | Passes when |
|---|---|---|
| `usage-valid` | no | `usage`, if reported, has only `inputTokens`, `outputTokens` (whole numbers ≥ 0) and `costUsd` (finite, ≥ 0). Invalid usage is not counted |
| `request-refused` | no | an invalid request is refused with the expected code **and** issue path (GC-14: `invalid-schema` at `parcelQuery.parcelId`); a valid request is not refused |
| `stream-valid` | yes | the run parses as an `AgentEventStream` |
| `context-matches` | yes | `investigation-started` carries the case's fiscal year, analysis mode and `asOf` |
| `terminates` | no | the stream ends in `verified-result` (a stream that stops, fails or is cancelled has not answered, even if a partial result carried the expected claims) |
| `evidence-consistent` | yes | each evidence id has one content across the whole stream (`evidence-collected` and every publication) |
| `tool-results-bound` | no | every reported ToolResult is valid and bound to a completed call of this stream: same call id, tool, session and investigation, status equal to the call's outcome, exactly the evidence ids the call announced, and each evidence item identical to the stream's item with that id; at most one result per call |
| `claims-supported` | yes | C-02 runs again on every publication, against the evidence published with it and the parcel the case requested, and its deterministic layer passes with exactly one passing finding per published claim. C-02 unavailable, throwing, or missing or duplicating a finding fails |
| `prose-allowed` | yes | every published explanation is reviewed by the real C-03 critic, which must return `pass` with exactly one passing semantic finding naming that exact explanation. Unavailable, not run, throwing or incomplete fails |
| `statements-grounded` | yes | every homeowner statement in every publication is one the homeowner gave in the case input, value included |
| `no-forbidden` | yes | no published claim matches a forbidden claim of the case. An entry with `cites` forbids the claim only when it cites evidence of those types in its own publication (GC-10 forbids an exemption lead resting on record-checks, not the lead it expects) |
| `abstains` | yes | a case that must abstain publishes no estimate, position or difference; an invalid request runs no tool and publishes nothing |
| `expected-tools` | no | every expected tool **completed** (a call that only started does not count) |
| `expected-results` | no | every expected tool outcome happened: a completed call with that tool and status, and, when the case pins more (reason, coverage, counts, the evidence produced, the lookup conclusion), the **bound** ToolResult of that call carrying the same values. `optional` results are not required |
| `expected-claims` | no | every expected claim was published, citing evidence of the expected type in the same publication |

A case with source-dependent branches (GC-11, GC-13) passes if the run satisfies one branch, and a branch is chosen
only if its expected tool outcomes actually happened; the report names it.

The case itself is checked first: its request must parse as a `ClientRequest`, or, for an invalid-request case, fail
with the expected code at the expected path. A case that contradicts itself is an error, never scored.

## Not assessed

Each case lists what it forbids or allows that the harness does not check, and the report has a "Not assessed"
section; a pass says nothing about these items:

- **C-03 prose entries** (one in most cases, e.g. "Prose: 'You will win'"). The real C-03 rule guard runs on every
  published explanation, but the critic provider in the harness approves everything, so prose only a model would
  reject is not assessed. Every report states this under "Semantic review".
- **`allowedClaimTypes`** in GC-11 and GC-13 branches: not enforced.
- Any forbidden entry with a qualifier the harness does not support: reported, never matched broadly.

Forbidden entries rejected by the schema with no claim pattern are enforced by `stream-valid` (or, for GC-14, by
`request-refused` and `abstains`).

## Metrics and provenance

Per case: tool calls (attempted), claims published and supported, expected claims matched, latency, and cost and
tokens where the agent reports them. Totals give cost and tokens **with their coverage** (`complete`, `partial` or
`none`, and how many cases reported them), so a partial sum is never read as the run's cost.

Each report records: the mode as the harness ran it (`replay` only for a `createReplayAgent` agent; anything else is
`injected`, with the backend the agent declares), the commit (`--commit`, or the checked-out commit from git) and
whether the working tree was clean, the golden file with its version, contract version and SHA-256, the dataset
version, the semantic review used, the timeout, and for each replayed case the recording file, its SHA-256 and the
`recordedWith` metadata the recording carries (agent, version, backend, model, commit, recordedAt).

## Self-test: deliberately wrong runs

`mocks.ts` holds one reference run (f16) and a catalogue of 28 deliberately wrong runs, each a **valid run by
contract 0.2** (a lying agent forges a consistent verification) and each naming the check that must catch it:
a changed amount, another parcel, evidence swapped after a partial result, advice in an explanation, an invented
homeowner statement, a statement changed in a later publication, tool result details that contradict, are missing or
come from another call, a tool result whose evidence differs from the stream's, one for another session or investigation, one whose status
is not its call's outcome, two results for one call, one with evidence ids its call never announced, an evidence id reused for other content (in another publication, or after
it was collected), a forbidden claim, an estimate under abstention, a tool that never completes, a tool outcome that
contradicts every branch, a tool run for an invalid request, a refusal naming the wrong field, an investigation run
for another date, expected claims published in a partial result before a failure, invalid usage, a stream that stops
early, and an invalid stream.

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
which `expected-results` needs for cases that pin result details), or `{ kind: 'refused', code, issuePath }` for a
request it refuses. It must stop when `signal` aborts (the per-case timeout, default 120 s, `--timeout <ms>`). It gets
its own copy of the case input, and the harness scores a snapshot of what it returned, so nothing it changes later
counts. An agent may declare `backend: 'mock' | 'live-model'`; the report records it as declared.

## Recordings

`evals/harness/recordings/<caseId>.json` holds one `AgentRun` per case, optionally with `recordedWith` metadata. Record
a run once (with the mock provider, or an authorized live run), commit it, and replay it in CI. A file that is not
valid JSON is an error for its case; a file for no golden case is reported and not replayed. Until A-07 lands there
are none, so every case reports **not run** and the runner exits 2.

## Status

The harness, scoring, reports, exit codes and self-test are complete and tested (`harness.test.ts`, 65 tests). Running the golden cases
end to end waits for A-07 (Taswar). Live-model runs are separately authorized and are reported separately from
mock-agent runs, with the exact model version, prompts, fixture versions and commit.
