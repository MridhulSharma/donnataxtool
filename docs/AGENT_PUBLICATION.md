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
verify({ claims, caseState }, currentCritic?: CriticOptions): Promise<VerificationResult>
check(candidate): { ok: true } | { ok: false; refusal: PublicationRefusal }
commit(candidate): PublicationCommit
history(): { verificationIds: string[]; claimDigests: { claimId: string; digest: string }[] }
```

`verify` validates and snapshots the claims/current case, runs the actual C-02
verifier and actual C-03 critic, assembles and validates their final 0.2 result,
and retains it privately by verification ID. It returns a deeply frozen copy.
An optional per-verification CriticOptions override supplies current budgeted
provider/signal/timeout controls; omission preserves the factory-configured default.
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

A-08b changes the internal `InvestigationDependencies.publication` seam to an
application coordinator factory, pinned to the investigation ID and actual store.
A-07 retains one instance across resumes/corrections. It no longer maintains
competing issued-verification or publication-history Maps/Sets.

Each verify receives current CriticOptions from the investigation's budgeted A-06
provider and current run controls. No adapter tied to a previous HTTP request is
retained. Default standalone coordinator options remain supported.

A-07 validates the full event envelope and byte cap before commit, then checks
cancellation and deadline immediately before synchronous commitment, without an
await in between. It builds output only from the committed immutable publication.
Failed delivery does not roll back history or permit authorization replay. Reduced
batches need a new verify and commit. The local bootstrap explicitly chooses
synthetic-test mode and refuses startup in NODE_ENV=production.

## Validation and integration

Permanent executable tests live in `server/publication/publication.test.ts`, with
actual registry evidence, C-02, C-03 and an offline critic provider. Synthetic tests
issue fixture content through the actual evidence ledger. Handoff scenarios **14**
(production synthetic refusal) and **17** (content binding mismatch) execute here.
The A-08b changes replace the existing handoff todos with executable controls.

A-08b now composes the components, executes handoff 14/17 and adds combined HTTP
and lifecycle tests. See AGENT_RUNTIME_INTEGRATION.md. These integration changes
are separate from the independently accepted A-08a authorization implementation. Histories and issued verifications here are process-local;
A-07 must not resurrect a process-lost investigation with an empty publication
history. Persistent/restart-safe authorization would need transactional storage.

Validation on the A-08a implementation:

- `npm test -- server/publication`: **25 passed**.
- `npm test -- server/verification shared/tests`: **851 passed, 2 existing todos**
  (the two deferred A-08 integration handoff scenarios).
- `npm run build`: passed, including all referenced TypeScript projects.
- `npm run lint`: exit 0; existing `src/lib/useSubject.ts:86` warning only.
- `git diff --check`: passed.
