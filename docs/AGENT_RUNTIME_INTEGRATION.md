# Local synthetic agent integration (A-08b)

`createDemoApplication` in `server/bootstrap.ts` composes the actual demo registry,
A-06 provider factory, A-07 investigation loop, A-08 coordinator and HTTP server.
The only injected model boundary is `MessagesTransport`. Its application options
are explicit `mode: 'synthetic-demo'`, validated `ProviderConfig`, a transport,
and optional trusted investigation clock/ID test controls.

## Run without a key or external API

```sh
npm ci
npm run dev:agent:demo
# Separate terminal, when using the assisted frontend:
npm run dev
```

The backend binds **127.0.0.1:5174**, with **POST /api/agent**. The command uses
`server/demo/offline-transport.ts`: deterministic model proposals based on current
registry context and mocked critic verdicts, never stored analytical answers.
All valuation, record checks, abstentions, verification and authorization still
run through the actual components. No Anthropic key is read; no external network
call occurs. The configured A-06 price table accounts for virtual usage only.
The CLI has no live-provider switch and requires its explicit demo flag. It refuses
NODE_ENV=production. External transport injection is an application/test capability,
not a route or client setting. Real homeowner transmission remains unapproved.

Try FY2027, parcel `9900010101` (above range), `9900010102` (within range), or
`9900020101` (too few sales). Confirm the parcel and fiscal year separately. The
case's Boston date determines current versus historical mode using existing rules.
Raw homeowner text is discarded. Unknown parcels establish no authoritative absence;
synthetic document tools remain refused. Every dataset-dependent fact is labelled
synthetic. This is a demonstration, not filing or legal advice.

## Frontend boundary

NDJSON remains contract 0.2, with 16 KiB requests, 512 KiB event lines, pre-stream
typed errors and bodyless 204 cancellation acknowledgements. A-07 owns all IDs
and gapless sequences, including clarification continuations. Its 25-second
no-progress watchdog remains below the frontend's 30-second inactivity timeout;
only real contract progress events are emitted, never heartbeats.

The Vite /api proxy matches `upstream/ui/agent-transport` exactly:
`/api -> http://127.0.0.1:5174`. That branch was inspected read-only, not merged.
Its `dev:agent` mock command is not replaced: run **either** mock **or** demo on
5174. On the later reviewed frontend merge, preserve both command names and retain
backend dependencies/configuration. No frontend feature files are changed here.
Backend integration tests run without the frontend. No browser acceptance is claimed.

## Verification, authorization and delivery

One actual coordinator is created per investigation, with its actual registry store
and trusted verification clock/IDs. It is retained across clarification resumes and
corrections. A-07 no longer owns another issuance/history map. Each verify receives
the current budgeted critic adapter, AbortSignal and remaining timeout; standalone
coordinator factory defaults still work. Generation and semantic review share the
same retained A-06 session account; clarification or a new investigation does not
reset spend. Session expiry cannot reopen the old authorization.

For publication, A-07 obtains authentic verification, resolves the exact evidence,
prepares and validates the complete event and byte bound, then checks lifecycle and
commits synchronously with no intervening await. Only the committed immutable
claims/evidence/verification become output. A failed sink never refunds history,
recreates the coordinator or authorizes again. This is at-most-once authorization,
not guaranteed or exactly-once HTTP delivery. A reduced batch requires fresh
verification. Production coordinators continue refusing synthetic evidence; only
this explicit local demo chooses synthetic-test authorization. Requests cannot
change that policy.

Cancellation bypasses investigation serialization. Late provider/registry results
cannot publish. A disconnect before stream consumption also cancels and releases
the abandoned reservation; the investigation cannot resume with an unknown sequence.

## Provider transcript and accepted correction

A-07 validates every proposal independently, preserving the original provider
object identity only when the decision is deeply frozen plain data equal to the
validated snapshot. That identity remains untrusted transcript correlation, never
case authority. Case/evidence/tool-result copies remain detached. This preserves
A-06's provider-owned original thinking/signature blocks for tools, claim correction
and clarification turns without changing provider/prompt.ts independently.

Accepted privacy correction **1e4329f90aed578217c542727dfab40ce9aeff78** was merged
only after a clean committed integration checkpoint. Its historical-message privacy
regression is executable and must pass; it is not skipped or marked expected-fail.
No independent copy of that correction was made.

All SDK responses and thinking signatures in tests are mocks. Live Anthropic
compatibility, actual server/model availability, signature acceptance and natural
language quality have not been exercised. None of the tests authorizes a paid call.

## Validation

Combined tests in `server/integration/runtime.test.ts` run actual components and
loopback HTTP while mocking only external Messages transport. Explicit sink failure
injection additionally checks history persistence after commitment. Coverage includes
confirmations, valuation/abstention, corrections, clarification sequencing, current
critic controls, session budgets, authentic publication/replay refusal, cancellation,
invalid envelope before commit, delivery failure, production refusal, privacy,
document refusal and original transcript preservation. Handoff tests 14 and 17 now
execute against the actual coordinator; Rabia's evaluation files are untouched.

Validated in the integration worktree:

- 17 combined integration tests passed; 298 affected component/integration tests passed.
- Full America/New_York suite: 1,933 passed, 2 source-reproduction skips, no todos
  (1,935 discovered across 54 files). No source database was copied.
- TypeScript/build, lint and diff checks passed; lint retains the existing
  useSubject.ts warning.
- The actual offline command on 127.0.0.1:5174 completed lookup, confirmations,
  C-02/C-03 and authorized synthetic publication: 20 gapless events, 2 claims.
- Shared contract 0.2, real artifacts, analytical/legal code and evaluation files
  remain unchanged. Privacy/prompt source exactly matches accepted correction.
