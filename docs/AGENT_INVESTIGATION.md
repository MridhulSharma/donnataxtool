# A-07 investigation handler

`server/investigation/index.ts` exports:

```ts
createInvestigationHandler(
  dependencies: InvestigationDependencies,
  options?: InvestigationOptions,
): InvestigationHandler
```

The dependency types come from `server/agent/interfaces.ts`. Inject the actual
A-05 `ToolRegistry`, A-06 `ProviderFactory`, and application-only publication
coordinator factory. The latter receives the investigation ID and actual trusted
evidence store, and owns all C-02/C-03 verification and publication history. A-07
passes the current budgeted critic adapter, signal and remaining timeout on each
verification; it parses the returned result and owns correction policy. No external SDK or HTTP server is imported here.

The handler accepts an already parsed `ClientRequest` and a disconnect signal;
it also validates input defensively. Its return is the agreed pre-stream error,
bodyless cancellation acknowledgement, or single-use incremental stream. The HTTP
adapter must consume `run(sink)` exactly once and await it. Do not buffer the
investigation to produce a substitute final event. Each emitted event is validated,
UTF-8 bounded, immutable, and assigned its ID/sequence by A-07. Sink errors or an
unresponsive sink stop the run; delivery is not retried. A disconnected stream is
not resumable, because its last delivered sequence cannot be known reliably.

## Application authority and intake

A factory instance owns its in-memory sessions and investigations. Default session
lifetime is an absolute 30 minutes, with at most 1,000 retained sessions and 20
investigations per session. Expired sessions are removed on intake and active work
also has an expiry watchdog. A supplied unknown/expired session ID never opens a
new provider account. Restarting the process loses session state; clients must start
a new session. Persistent sessions and multi-process coordination are not implemented.

Options provide trusted test/application injections for `now(): Date`,
`monotonicNow(): number`, `newId(kind): string`, `sessionTtlMs`, `maxSessions`, and
`maxInvestigationsPerSession`. Defaults use cryptographic random IDs, the server
wall clock and Node's monotonic clock. All generated IDs are checked at their
contract boundary; reuse is refused. Never expose these options as request fields.
Verification IDs remain the verifier's responsibility.

Intake performs a real registry lookup in collecting state. A single result becomes
a proposed parcel; candidates must first be selected from the returned candidate
set. Both paths require explicit parcel confirmation, then a separate fiscal-year
confirmation. Replayed/wrong question IDs, unrelated parcel choices and unrelated
year answers are refused without consuming the outstanding question. Changing the
requested year requires a new investigation. Declining a question cancels it.

Boston `asOf` and analysis mode use the existing `todayInBoston` and calendar-based
`nextFilingDeadline` implementation. Requested years beyond that function's next
fiscal year are refused. This does not change A-03 legal policy or add a new cutoff
calculation. The case date is fixed: continuation on a different Boston day is
refused so old evidence is not silently interpreted under a new date.

Homeowner free text is discarded; it is never retained in provider messages or
instructions and cannot confirm anything or create statements. The approved
ClientRequest fields and structured case context provide the initial intent. Question answers can create only structured, unverified
occupancy, filing, written-denial receipt, or bill-due-date statements, with fresh
application IDs. Filing/denial dates cannot be future dates; denial cannot precede
the reported filing. Missing filing information is requested before denial receipt.
Other statement topics (including purchases) cannot currently be collected through
the closed ClientRequest answer union; they are not extracted from free text.

## Loop, budgets and cancellation

A-07 reserves the investigation before returning its stream; concurrent resumes
are refused. Cancellation bypasses that reservation and immediately aborts active
work. Waiting investigations cancel with an acknowledgement and cannot resume;
no event is appended to an already closed clarification response. Active cancellation
emits the existing cancellation event if delivery remains possible. Cancellation
before an unconsumed start stream still preserves investigation-started at sequence
zero when that stream is consumed.

Limits persist across clarification resumes: 12 attempted tools **including intake
lookups**, 12 model turns, and two correction attempts after the initial rejected
draft. Tools execute sequentially with application-generated envelopes; response-local
call references correlate each assistant tool selection with its exact result.
A refused registry operation is reported as tool-completed/invalid-input (the closed
event union has no separate refusal variant), while the model receives the actual
`RegistryOutcome` including refusal code. No success or evidence is invented.

Only registry-issued evidence is collected; issuance is checked against the trusted
investigation store. Provider requests receive independent frozen snapshots, not
mutable state or ledger access. Every proposed claim is parsed with a new application
ID. Only actual deterministic/semantic rejection initiates correction. Invalid
schemas, unavailable verification and provider failures terminate conservatively.
Corrections are freshly parsed and fully reverified; rejected prose cannot override
deterministic rejection. Only passing claims can reach publication authorization.

One A-06 session account is opened and retained across all investigations and
clarification resumes. A-06 alone accounts for costs, including critic calls; A-07
never estimates, refunds, resets or overrides that budget. The scripted helper in
`server/investigation/scripted-provider.ts` is **test-only** fake accounting and
must not be used as a deployed provider. Generation budget refusals map to the
existing rate-limited failure; critic budget refusals become verification-unavailable
through C-03. There is no new budget wire code in contract 0.2.

Application-issued verification feedback contains only typed finding codes/IDs
and is sent in trusted instructions, never as a role:user message (A-06 refuses
all such transcript messages, including JSON). No homeowner or model prose is
promoted into instructions. `openSession` configuration errors are caught and
returned as redacted pre-stream internal-error responses.

The watchdog limits cumulative active processing to 120 seconds, including awaited
work and backpressure, excluding human waiting. Each generation/critic gets the run
signal and at most 20 seconds, further bounded by remaining active time. A-06 owns
the per-provider-call timeout and actual network abort; A-07 independently races
work against its investigation watchdog and checks elapsed time after each await.
The frontend has a 30-second inactivity timeout. Genuine tool start/completion,
evidence collection and verification-start events provide progress. A separate
25-second no-progress watchdog and reduced provider-call allowance prevent
consecutive review/correction calls from leaving a connected client idle for
30 seconds. If no truthful progress event is available, terminate with timeout;
never fabricate heartbeat events. This may conservatively stop long work before
the 120-second cumulative limit.
Late registry results may privately finish issuance (registry has no signal input),
but are discarded by the loop and cannot start another model call or publication.
No automatic retries or fallback models are introduced.

## Publication and current integration boundary

A-07 retains one actual publication coordinator per investigation, not another
issued-result map/history. The factory is optional only to permit fail-closed
operation without A-08. Missing coordinator produces internal-error; refusal or
unavailable verification produces verification-unavailable. Pure gate objects and
permissive test gates are no longer accepted by the dependency seam.

Before commitment A-07 prepares and validates the entire event, including UTF-8
size and emittedAt >= verification.checkedAt, then checks lifecycle/deadline and
calls synchronous commit with no intervening await. Only the coordinator's frozen
publication content becomes the outgoing event. Delivery failure never refunds,
recreates or reauthorizes committed history. Production versus explicit synthetic
demo authorization is application configuration, never a client field.

There is intentionally no unapproved partial-result path. At caps, source failures,
timeouts or unavailable verification, evidence already collected remains correctly
labelled evidence and the stream terminates with an existing failure event. A model
stop with no verified candidate maps to verification-unavailable: the wire contract
has no terminal no-answer event. Failure codes describe a conservative refusal,
not a claim about property nonexistence or source publication status.

Initial assisted mode remains synthetic-demo-only. Tests use scripted providers
with actual A-05 local/mock-source execution, C-02 and C-03; they do not send data
externally. A-07 never relabels local/CKAN records as synthetic. A-06 must refuse
real-data external calls under the agreed policy. The local bootstrap now supplies the actual synthetic dataset and coordinator in
explicit synthetic-test authorization mode. The CLI mocks only external Messages
transport; it never sends local homeowner data. Production session authentication
and any live-provider operation remain outside this local demonstration.

The four deferred C-06 scenarios are covered here: tool cap, correction cap,
session-wide spend refusal and investigation timeout. No changes were made to
Rabia's evaluation files or their todos. See AGENT_RUNTIME_INTEGRATION.md for combined validation and remaining live API
limitations. This is not a production assisted deployment.

## Transcript and abandoned-stream integration

All proposed arguments/claims are validated independently. A-07 retains the provider's
original decision identity only for deeply frozen plain normalized data equal to that
validation snapshot; it remains untrusted transcript data, never authoritative case
state. Provider requests copy/freeze case, evidence and tool outcomes but preserve
those immutable assistant identities. A-06 can replay its own private thinking and
signatures, including claim and clarification control turns. Mutable scripted
decisions receive frozen detached transcript snapshots instead.

If the disconnect signal aborts after handler return but before run consumption,
the pending investigation is cancelled and its busy reservation released. Later
consumption returns disconnected without events; no request can resume that abandoned
investigation. No new session architecture or automatic replay is introduced.
