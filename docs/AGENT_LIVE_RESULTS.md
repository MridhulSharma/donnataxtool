# Synthetic live-model evaluation — 2026-12-04

The user explicitly approved a $5 total batch, with at most $1 per investigation,
including failures. OpenRouter's Anthropic-compatible Messages API was used with
`anthropic/claude-sonnet-5.5` for generation AND semantic review, pinned to the
Anthropic provider, no provider/model fallback and no automatic SDK retries.
All inputs were the fictional FY2027 demonstration dataset. No real homeowner
records, raw homeowner prose, paid deadline experiments or held-out valuations were sent.

## Results, including every failed investigation

| Attempt / parcel | Outcome | Input tokens | Output tokens | Actual reported USD | Seconds |
|---|---|---:|---:|---:|---:|
| Initial / 9900010101 | Failed closed: invalid-schema during correction | 45,434 | 745 | 0.098318 | 11.83 |
| Correction / 9900010101 | Failed closed: verification-unavailable after semantic rejection | 45,370 | 523 | 0.095970 | 8.51 |
| Final / 9900010101 | Above-range; verified publication | 28,423 | 392 | 0.060766 | 6.25 |
| Final / 9900010102 | Within-range; verified publication | 28,291 | 400 | 0.060582 | 5.78 |
| Final / 9900020101 | Insufficient sales; verified abstention | 25,565 | 385 | 0.054980 | 6.97 |
| **Total** | **17 paid requests** | **173,083** | **2,445** | **0.370616** | |

The final three investigations each completed explicit parcel AND fiscal-year
confirmation, real registry execution, C-02 pass, C-03 pass and actual coordinator
publication authorization. Each made two generation calls and one critic call.
Published claim types: assessment-position plus assessed-value for the first two;
insufficient-evidence plus assessed-value for the third. No invented sales estimate
was published in the abstention case. Failed attempts published nothing.

The model was initially asked to add synthetic attribution to explanations. That
wording conflicts with the unchanged conservative C-03 vocabulary guard. Correction
instructions also needed to distinguish application-issued feedback IDs from fresh
model proposals. The live task now requests a narrow typed year/assessed-value
sentence on one claim; provenance remains in authoritative evidence limitations and
UI disclosure. No verifier, prose guard, privacy rule or publication control was
weakened, and no analytical answer was injected into the model prompt. An offline
regression demonstrates the guard distinction. Its initial short fake IDs were
corrected without changing assertions.

## Reconciled actual spending

- Key usage before batch: $0.1982868.
- Key usage after reconciliation: $0.5689028.
- Exact key delta AND sum of all 17 `usage.cost` receipts: **$0.370616**.
- Key limit remains **$50**; remaining allowance **$49.4310972**.
- No key limit or LiveTracker configuration was changed.
- Application microdollar rounding conservatively accounts for $0.370617; the
  one-microdollar difference is rounding, not additional reported vendor cost.

The key metadata endpoint lagged behind request-level receipts. Original attempt
reports retain those historical snapshots; they were NOT overwritten to manufacture
reconciliation. The final free metadata GET agrees with all per-call receipts.
The runner now records receipt totals, observed key delta and metadata-pending state
separately, and enforces the larger known charge while metadata catches up. An
offline regression covers stale key metadata reporting zero incremental spend.

## Validation and preservation

- Final focused suite: **141 passed**, five files (OpenRouter/provider boundaries,
  original provider tests, actual composed runtime, explicit batch/cost persistence).
- `npm run lint`: passed, retaining the existing `useSubject.ts` React warning.
- `npm run build`: passed, including TypeScript checking.
- `git diff --check`: passed.
- The final one-command OpenRouter launcher bound 127.0.0.1:5174 successfully, then
  was stopped without another inference request. All our temporary listeners closed.
- No full backend suite or exhaustive audit repeated. Direct Anthropic support and
  offline startup remain; the live batch did NOT switch providers automatically.
- C-02/C-03 implementations, shared contract 0.2, synthetic/real datasets, provenance,
  analytical functions, legal calculations and frontend were not changed by the provider work.

`AGENT_LIVE_RESULTS.json` contains sanitized per-investigation metrics, actual model
IDs, original evaluated commit identities, artifact hashes and reconciled allowance.
Private local accounting evidence remains at `/private/tmp/donna-openrouter-live-batch/`:
original authorization baseline, append-only call records, all three invocation
reports (five investigations) and reconciliation. No key, headers, prompts, model
reasoning or raw model prose is committed. Original failed attempts remain visible.

## Start the demonstration

See AGENT_LIVE.md. From this worktree:

```sh
DONNA_OPENROUTER_ENV_FILE="$HOME/live-tracker/.env" npm run dev:agent:openrouter
# Another terminal:
npm run dev
```

Open http://127.0.0.1:5173/donnataxtool/#/assist, accept consent, select FY2027 and
one sample parcel. This is local, synthetic, and paid when using the live command.
The static public deployment remains unavailable for assisted mode without an API
configuration. Production live-demo startup is refused. Public hosting is out of scope.

A successful small batch is not a reliability guarantee. Model replies remain
stochastic; malformed, unsupported, timed-out or rejected drafts fail closed.
Calls retain the 20-second timeout and investigation/correction/tool limits. No new
legal capability or real-homeowner transmission is approved by these smoke results.
