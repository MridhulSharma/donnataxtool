# A-08a — Trusted publication authorization

Contract version: **0.2**, unchanged. Implementation: `server/publication/`.
This module owns verification issuance and publication history only. A-07 remains
sole owner of investigation/session state, request locks, cancellation, event IDs,
sequence numbers, deadlines, correction policy and delivery.

## Public interfaces

Import from `server/publication`:

- `publicationGate: PublicationGate`: the exact approved shared interface. Pure,
  synchronous authorization **check**; it does not reserve IDs or modify history.
- `createPublicationCoordinator(options): PublicationCoordinator`: one retained
  instance per investigation. Options contain its `investigationId`, actual
  `TrustedEvidenceStore`, C-02 clock/ID options (`verifier`), C-03 `CriticOptions`
  (`critic`), and optional `mode: 'production' | 'synthetic-test'`.
  Omitted mode means production; unknown modes throw.
- `PublicationCandidate`: the shared gate's input type: verification ID and
  readonly claim/evidence arrays. There is no candidate verification result.
- `AuthorizedPublication` and `PublicationCommit`: successful commitment returns
  `{ ok: true, publication: { verification, claims, evidence } }`. Failure returns
  `{ ok: false, refusal }` using only existing `PublicationRefusal` variants.

Coordinator methods:

```ts
verify({ claims, caseState }): Promise<VerificationResult>
check(candidate): { ok: true } | { ok: false; refusal: PublicationRefusal }
commit(candidate): PublicationCommit
history(): { verificationIds: string[]; claimDigests: { claimId: string; digest: string }[] }
```

`verify` validates and snapshots the claims/current case, runs the actual C-02
verifier and actual C-03 critic, assembles and validates their final 0.2 result,
and retains it privately by verification ID. It returns a deeply frozen copy.
C-02 rejection cannot be overridden by C-03. Exceptions/invalid assembly fail
closed, with no issued approval. Unavailable/rejected results can be retained but
cannot publish. Verification IDs are reserved before asynchronous semantic review;
collisions, including concurrent issuance, throw without overwriting a result.
No method accepts a `VerificationResult` for registration.

`check` is advisory and changes nothing. `commit` repeats authorization against
current history and evidence, snapshots the authorized output, builds the complete
next history, and replaces history only after everything succeeds. It executes
synchronously, without an await or delivery callback. Concurrent promise callers
and repeated calls therefore have at most one success for a verification ID. A
reentrant commit is refused. All failed attempts leave publication history intact.
History snapshots are detached and deeply frozen; private Maps/Sets never escape.
Freezing a public Map would not protect its entries, so no such Map is exposed.

## Trusted caller boundary and authenticity

The factory and the low-level gate's `trusted` argument are **application-only
capabilities**, constructed by trusted server wiring. Never deserialize them from
a client, model tool call or event. The low-level interface deliberately accepts an
application-issued map; its type alone cannot establish that the caller populated
that map honestly. The coordinator supplies an implementation with a closed
issuance path: only results of its own approved C-02/C-03 execution enter its map.
Neither HTTP nor model-facing code receives the coordinator, its options, a map
mutation handle, or a method for registering arbitrary results.

The critic provider is trusted application wiring around untrusted model verdicts.
C-03 validates those verdicts, applies its independent prose rules, and binds exact
explanations; provider output is never treated as a verification result. A-06 must
supply its budgeted, cancellation-aware critic adapter. The configured adapter can
forward each review through A-07's current run control, retained across resumes;
late/cancelled results must not cause A-07 to publish.

A matching SHA-256 digest proves content equality, not issuer identity. A model can
fabricate a schema-valid passing result and recompute every binding. The gate
ignores such results: it resolves the ID in the trusted issued map, recomputes
claim digests with existing `contentDigest`, resolves evidence from the actual
registry store, and compares both stored and candidate evidence against the
**authentic** binding. The tests include a forged event that passes the public
schema and still fails authorization.

Do not reconstruct a store from a proposed event, use `storeOf` in application
wiring, accept model-owned evidence, or relabel a dataset to bypass production
checks. Synthetic mode is an explicit trusted test/demo choice, never a request
field. Production refuses synthetic provenance (including datasets inside lookup
source outcomes) and the `synthetic-data` limitation. It never silently strips
synthetic evidence or explanations.

## Authorization rules and refusal mapping

The gate requires an authentic overall pass, deterministic pass and complete
passing deterministic findings, exact unique claim and evidence binding sets,
matching investigation/lookup identities, exact claim content and citation sets,
and an exact passing semantic finding for every explanation. Claims without
explanations have no semantic finding; an entirely structured batch has semantic
`not-run`. Candidate evidence must ship the entire bound evidence set, match the
stored objects, and belong to the verification's investigation. All IDs and
content are checked before history is committed. Claim IDs may appear in a later
independently verified publication only if their content is identical.

| Refusal | Meaning |
| --- | --- |
| `unknown-verification` | No authentic result exists for the candidate ID. |
| `binding-mismatch` | Rejected/unavailable approval, incomplete approval, changed content/citations, duplicate/conflicting identities, missing/extra batch items, or investigation/identity mismatch. |
| `evidence-not-in-store` | An authentic binding names evidence the trusted store does not hold. |
| `verification-already-published` | This verification ID has already committed. |
| `claim-id-reused` | Previously published claim ID now has different content. |
| `synthetic-data-in-production` | Production would publish synthetic evidence. |
| `schema-invalid` | Malformed content/result, unsafe non-data candidate, or a failing infrastructure read. |

Existing variants have no dedicated rejected/unavailable code; those cannot
establish a passing authorization and use `binding-mismatch`. Candidate copying
is bounded and refuses getters, proxies, cycles, sparse arrays and non-JSON data.
Public contract parsing also enforces Unicode/content validity. Neither checking
nor refusal returns raw errors, provider output or source data.

## A-07 integration requirements

The existing `InvestigationDependencies.publication` seam exposes only the pure
`PublicationGate`. This change does **not** silently turn that function into a
commit, change the seam, or install another investigation-state owner. Coordinate
the final adapter and composition in A-08b. Preferred integration:

1. Create one coordinator for each investigation with
   `store: deps.registry.store(investigationId)`. Retain it across clarification
   resumes; never create a new instance for each request/authorization attempt.
   Pass trusted clock/ID generation and the investigation provider's C-03 adapter.
   The coordinator runs the real approved verifier implementations; reconcile
   A-07's existing injected deterministic-verifier test seam during integration.
2. Call `verify` on the complete proposed batch and the authoritative current case
   snapshot. Retain the returned authentic result for the verification event and
   use its ID for the candidate. A-07 must never retain a model/client result as
   issued, merge model findings into one, or overwrite a verification ID.
3. Construct the candidate from that exact batch and the bound evidence obtained
   from the actual registry store. `check` may be used for diagnostics, but success
   is not publication permission that can be saved for later without rechecking.
4. Under A-07's existing investigation serialization and cancellation/deadline
   policy, call `commit` exactly at the final publication decision. Before doing
   so, finish event-envelope/schema validation and ensure delivery is still
   allowed. There must be no asynchronous gap between the final cancellation
   check and commit. Never roll history back or recreate the coordinator after a
   disconnect. Two checks are not a substitute for a single atomic commit.
5. Build `verified-result` or `partial-result` only from the successful commit's
   frozen `publication` object. A-07 supplies its own envelope, matching
   investigation, fresh event ID, next sequence, and an `emittedAt` no earlier
   than `verification.checkedAt`; validate the complete AgentEvent. Do not append
   claims, rewrite prose or take verification/evidence from a candidate event.
6. Await the existing event sink once. Commitment grants **at-most-once publication
   authorization**, not guaranteed or exactly-once network delivery. On sink
   failure, stop work; do not authorize again, refund history, retry the event or
   claim delivery succeeded. Durable replay/outbox delivery is outside A-08a.
7. Missing authorization, refusals and exceptions fail closed: emit an existing
   truthful failure outcome while transport permits (internal-error when no more
   specific code applies); emit no result event. A reduced/partial batch needs its
   **own** verification and authorization. Never publish a supported subset of a
   rejected, unavailable or differently bound batch.

If integration retains A-07's direct verifier execution instead, A-07 must privately
retain only application-issued final C-02/C-03 results, pass those plus the actual
store and private history to `publicationGate`, and perform validation plus history
commitment in one synchronous serialized critical section. It must provide the
same immutability/collision guarantees. Choose one history owner; do not maintain
independent competing histories. The supplied coordinator already implements that
critical section and is the preferred reuse path.

The pure gate has no expected investigation argument beyond its trusted result
and scoped evidence; the coordinator pins the investigation explicitly. When using
the pure gate directly, A-07 must additionally compare the resolved result's
investigation ID with its authoritative active investigation before authorization.

## Validation and remaining A-08b work

Permanent executable tests live in `server/publication/publication.test.ts`, with
actual registry evidence, C-02, C-03 and an offline critic provider. Synthetic tests
issue fixture content through the actual evidence ledger. Handoff scenarios **14**
(production synthetic refusal) and **17** (content binding mismatch) execute here.
The existing `server/verification/handoff.test.ts` todos are intentionally untouched.

A-08b must coordinate the A-07 adapter and lifetime, compose A-06/A-07/A-08 in the
later bootstrap, resolve those handoff todos, and run combined event-stream tests
for cancellation, delivery failure, resume/replay, synthetic mode and fail-closed
publication. No provider, HTTP, investigation-loop, bootstrap or frontend code is
implemented by A-08a. Histories and issued verifications here are process-local;
A-07 must not resurrect a process-lost investigation with an empty publication
history. Persistent/restart-safe authorization would need transactional storage.

Validation on the A-08a implementation:

- `npm test -- server/publication`: **25 passed**.
- `npm test -- server/verification shared/tests`: **851 passed, 2 existing todos**
  (the two deferred A-08 integration handoff scenarios).
- `npm run build`: passed, including all referenced TypeScript projects.
- `npm run lint`: exit 0; existing `src/lib/useSubject.ts:86` warning only.
- `git diff --check`: passed.
