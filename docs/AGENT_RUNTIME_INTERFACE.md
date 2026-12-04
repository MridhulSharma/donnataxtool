# A-06 / A-07 coordination boundary

`server/agent/interfaces.ts` is the common internal seam. It imports actual A-05,
C-02 and C-03 types; it does not change shared wire contract **0.2**. Import it
with `import type` except for `RUNTIME_DEFAULTS`. Both agents start from this
commit. Changes to this seam require coordination, not unilateral edits.

## Ownership and composition

| Owner | Exclusive files |
| --- | --- |
| Common prerequisite | `server/agent/interfaces.ts`, this document |
| A-06 (Claude) | `server/provider/**`, `server/http/**`, `docs/AGENT_PROVIDER.md`; necessary package/config changes |
| A-07 (Codex) | `server/investigation/**`, `docs/AGENT_INVESTIGATION.md` |
| Later integration | `server/bootstrap.ts` and combined integration tests |

A-06 exposes an HTTP handler factory accepting `InvestigationHandler`; it must
not import a concrete investigation implementation. A-07 exposes
`createInvestigationHandler(deps: InvestigationDependencies): InvestigationHandler`.
A-08b injects a publication-coordinator factory, pinned to the investigation and
actual registry store. The coordinator exclusively runs C-02/C-03 and owns issuance
and publication history. A-07 supplies current critic options on each verification.
`server/bootstrap.ts` supplies concrete modules for the explicit local demo.
Clock, identity generation and session expiration are A-07 implementation
concerns; document their test injection points in its own factory options.

## Provider normalization and money

A-06 normalizes SDK output into `ModelDecision`, validates the shape and bounds,
and retains SDK objects, prompts, credentials and raw errors privately. A-07
still validates every proposed tool argument and claim against contract 0.2.
Tool names/argument unions are derived from `ToolCallRequest`, not maintained as
another allowlist. `callRef` is a bounded, nonempty, response-unique transcript
reference. A-07 maps it to a fresh authoritative tool-call ID; only A-07 supplies
session, investigation, version and claim identities. Clarification suggestions
cannot create confirmations or arbitrary homeowner statements.

A-07 opens one session account with trusted server-configured budget authorization,
retains its `SessionProvider`, and obtains investigation-scoped adapters from it.
A-06 exclusively owns accounting for generation **and** semantic review across
all investigations and clarification resumes in that session. Reopening a session
cannot reset its spend or enlarge its authorization. Expired sessions cannot be
resumed as fresh accounts under the same identity. A-07 chooses expiry policy.
A-06 atomically reserves a conservative maximum charge before dispatch, refuses
calls it cannot bound/afford, and reconciles actual usage afterward. Aborted,
malformed or failed calls still count; unknown usage retains a conservative charge
and marks `usageIncomplete`. Outstanding reservations count toward the ceiling.
All costs are safe-integer USD microdollars; token counts are safe integers and
cached tokens must not be double charged. A-06 supplies versioned server-side
pricing. No hidden retries, fallback models or independent A-07 cost estimates.
Exact model, token caps and monetary ceiling are trusted deployment configuration,
not client request fields; missing configuration refuses provider use.

Initial assisted mode is **synthetic-demo-only**. Real homeowner data must not be
sent to an external provider. Provider and handler mocks need no API key, network
or actual paid call. TypeScript literals are not enforcement: A-06 must validate
mode and refuse non-synthetic data at the provider boundary, and A-07 must not
silently relabel local/CKAN data as synthetic to satisfy that check.

## State, limits, cancellation and verification

A-07 owns authoritative case state, sessions, request correlation, question
correlation, confirmations, event IDs and sequence numbers. It obtains evidence
only through the actual registry and uses its per-investigation trusted store.
Model/homeowner free text cannot modify application authority. Provider input
snapshots are not mutable access to authoritative state.

Defaults: 12 attempted tools, 12 model decision turns, and at most 2 correction
attempts after the first rejected draft, per investigation. Tool execution is
sequential. Counters survive clarification resumes. The registry's independent
60-call ceiling remains unchanged. Every corrected draft is parsed and reverified;
verifier unavailability never means approval. C-03 cannot override C-02 rejection.
The retained A-08 coordinator owns authentic verifier results; A-07 uses its
returned results for correction policy without maintaining another issued map.

A-07 tracks 120 seconds of cumulative active processing per investigation, using
monotonic elapsed time; human clarification waiting is excluded. It supplies the
remaining time and run signal in `CallControl`. A-06 enforces the shorter of that
allowance and 20 seconds per provider call, including semantic calls. The critic
adapter combines the run signal with C-03's review signal and returns supported
same-realm native Promises under C-03's existing constructor/species rules. Late
completion cannot become approval. Provider cancellation propagates to network
work where supported; cancellation is not a refund.

Explicit cancellation bypasses the active investigation lock, aborts its controller,
and prevents new work. Registry cancellation is currently logical:
`execute(request, caseState)` has no signal argument. Ignore late responses after
cancellation/deadline; private ledger issuance may finish, but cannot trigger more
model calls or publication. No registry or shared-contract redesign is authorized.

## POST /api/agent streaming

A-06 bounds and parses the request with `parseContractJson('ClientRequest', ...)`,
then calls the injected handler. A-07 validates session/request ownership before
returning a stream. Transport authorization beyond session handling is not supplied
by merely knowing an investigation ID.

- `error`: before streaming, return the existing `ApiErrorResponse` as JSON with
  an appropriate non-2xx HTTP status. Do not expose exceptions/provider output.
- `stream`: return HTTP 200 `application/x-ndjson`, then invoke `run` exactly once.
  Each awaited `sink.emit` validates and serializes one `AgentEvent` plus newline,
  with backpressure and contract byte bounds. A-06 never generates/reorders events
  or rewrites sequence numbers. Disconnect aborts the supplied signal; sink
  failures stop delivery and active work, not retry it.
- `cancel-ack`: HTTP 204 with no body, after A-07 has accepted cancellation for the
  authorized investigation. Its active stream emits the single cancellation event
  if still connected; the acknowledgement has no second sequence or invented ID.
  Repeated cancellation is idempotent; unauthorized requests return `error`.
- `run` completion closes the body (EOF), with no custom JSON completion envelope.
  `clarification` means waiting for the homeowner, **not** terminal success;
  `terminal` follows a contract terminal event; `disconnected` makes no claim that
  delivery succeeded. HTTP must not append `ApiErrorResponse` to an event stream.
  A-07 emits an existing failure event on operational failure while delivery is
  possible. Unexpected post-header exceptions abort the response; EOF without the
  expected clarification/terminal event is incomplete, not successful.

Sequence starts at zero on investigation-started and continues gaplessly across
clarification streams. Cancelling while paused may yield no cancellation event on
that closed response; the 204 acknowledges cancellation, and A-07 prevents resume.
No events follow a terminal event. Request serialization prevents concurrent
resumes, while cancellation must remain immediate.

## Publication and acceptance

A-08 alone authorizes publication. `InvestigationDependencies.publication` is now
an application-only coordinator factory, called once per investigation with its
actual registry store. The coordinator is retained across resumes. A-07 prevalidates
the full event/byte bound, checks cancellation/deadline, commits synchronously, and
uses only the committed immutable content. It has no second history or arbitrary
verification registration path. Missing factory fails closed. Unit-test wrappers
may inject failures; deployment uses the actual coordinator. The earlier pure-gate
dependency is superseded, with no change to contract 0.2.

A-06 tests use a scripted investigation handler and mocked provider transport.
A-07 tests use a scripted `ProviderFactory`, actual A-05/C-02/C-03 and application coordinators (with explicit test-only failure
injection where needed). Independently test malformed outputs, budgets shared across
investigations/resumes, timeouts, cancellation, correlation, confirmation, correction
exhaustion and absent-gate refusal. Combined tests later exercise both factories,
NDJSON incremental delivery, clarification sequence continuation and shared semantic
accounting without a live provider. Preserve existing permanent tests. Each agent
independently reviews the other's implementation before combined acceptance.
