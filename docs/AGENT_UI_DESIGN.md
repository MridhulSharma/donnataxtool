# Assisted-mode interface: design

Status: B-02. The route, the view-model types, the event reducer and the wire
seam (transport) exist, with a synthetic mock backend for development. There is no
chat and no dossier yet, and `#/assist` does not call the transport: it is still a
placeholder page that says so.

## 1. Assisted mode is additive

**Manual mode is the product. Assisted mode is an optional second way through it.**

- The eight consoles on `#/` (01–08) work with no backend, no model and no network
  beyond the citywide records they already read. Nothing in them waits for, reads
  from or links into assisted mode.
- Assisted mode is reached from one link, placed after console 08 so it never
  comes between a homeowner and the consoles. It does not renumber or reorder them.
- If assisted mode is unavailable, broken or switched off, manual mode is
  unaffected. No manual step is ever gated behind it, and every assisted screen
  offers the way back to `#tool`.
- `App.tsx` imports `AssistPage` from its own file, not through
  `src/agent-ui/index.ts`, so the reducer, zod and the contracts stay out of the
  manual tool's first paint (initial chunk ≈ 382 kB, unchanged).

## 2. The flow

```
Manual mode (#/)                              Assisted mode (#/assist)
────────────────                              ────────────────────────
01 Find your property                         Homeowner gives an address or parcel id
02 What the city has on record                  └─ ClientRequest start-investigation
03 Your situation                             Backend streams AgentEvents
04 What your property is worth                  ├─ progress: tools running, evidence arriving
05 Exemptions you may be owed                   ├─ clarification-required → homeowner answers
06 Your filing deadline                         │    └─ ClientRequest answer-clarification
07 Prepare your application                     ├─ verification-started
08 Track your case                              └─ verified-result | partial-result
        ▲                                             | investigation-failed | -cancelled
        └──────── "Go to the step-by-step tool" ──────┘
```

The homeowner makes every decision in both modes. Assisted mode proposes; only the
homeowner confirms a parcel, a year or a date, and Donna files nothing.

## 3. Component boundaries

| Unit | Kind | Owns | Must not |
| --- | --- | --- | --- |
| `src/agent-ui/types.ts` | types | the view model (`InvestigationState`, `ToolStep`, `PendingQuestion`, `PublishedResult`, `Desync`) | redeclare a contract shape; every wire shape is picked out of `AgentEvent` |
| `src/agent-ui/state.ts` | pure function | `reduce(state, event)`: ordering, session close, desync | import React, fetch, time or storage |
| `src/agent-ui/index.ts` | module surface | what other code may import | — |
| `AssistPage` | page | the `#/assist` layout: one `h1`, the disclaimer, the way back | parse or interpret events |
| `src/agent-ui/transport.ts` | seam | `AgentTransport`, `TransportSession`, `TransportHandlers`, and `EventGate`: the one place a line becomes an `AgentEvent` | render, or hand an unparsed value onward |
| `src/agent-ui/httpTransport.ts` | I/O | POST a `ClientRequest`, read NDJSON, feed lines to the gate | carry any credential |
| `src/agent-ui/recordedTransport.ts` | test double | replay a script through the same gate, stepped by a tick function | fetch, or use a timer of its own |
| *Progress list* (later) | component | tool steps and verification, worded from codes | show any id |
| *Question panel* (later) | component | one `clarification-required` question and its candidates | guess an answer |
| *Evidence list* (later) | component | evidence, labelled by provenance kind | present evidence as a conclusion |
| *Result view* (later) | component | the claims in `verified-result` / `partial-result` | show an explanation without its own semantic approval |
| *Stream status* (later) | component | idle, desync, failure and cancellation messages | render `ParseResult.issues` |

Data flows one way: transport → `reduce` → state → components. Components send
requests back only through the transport.

## 4. Event-to-surface mapping

| Event | State change | Surface |
| --- | --- | --- |
| `investigation-started` | `phase: working`; `session` set (year, mode, as-of) | header: fiscal year and January 1; in `historical`, a note that the filing window for that year has closed |
| `tool-started` | new `ToolStep`, `running` | progress list item, worded from `tool` |
| `tool-completed` | step gets its `outcome` and evidence ids | progress item updated, worded from `outcome` |
| `clarification-required` | `phase: awaiting-clarification`; `question` set | question panel; parcel candidates when the question is about the parcel |
| `evidence-collected` | evidence merged, unique by id | evidence list, labelled by provenance ("public record", "Donna's calculation", "you told us", "law") |
| `verification-started` | `phase: verifying` | progress: "Checking each statement against the evidence" |
| `partial-result` | `phase: partial`; `result.kind: partial`; question kept | result view, plus "N items are still being checked" from `withheldClaimCount` |
| `verified-result` | `phase: complete`; session closed | result view, disclaimer, navigator path `#/review` |
| `investigation-failed` | `phase: failed`; `failure`; closed | plain-words message mapped from `error.code`; retry if `retryable` |
| `investigation-cancelled` | `phase: cancelled`; `cancellation`; closed | "Stopped" with who stopped it; offer to start again |
| out of order, other investigation, unmatched tool call, unknown type | `desync` set; nothing else applied | stream status: "Donna lost track of this check. Start again." Progress stops updating |

Ordering rules in the reducer:

- The first event must be `investigation-started` at sequence 0; each next event
  carries exactly `nextSequence`.
- A gap or repeat sets `desync` and applies nothing from that event. Once
  `desync` is set, every later event returns the same state object: the reducer
  never resynchronises on its own. Recovery is a fresh `initialState()`.
- A terminal event (`TERMINAL_EVENTS`) sets `closed`. Later events are ignored and
  the published result stands.
- The `switch` is exhaustive over `AgentEvent['type']`. Its `default` branch passes
  the event to a function whose parameter is `never`, so a new event type in the
  contract fails to compile until it is handled. At run time an unknown type is a
  desync, not an exception.

## 5. Accessible interaction plan

Applies the WCAG 2.1 AA rules in `CLAUDE.md`.

**Structure.** Exactly one `h1` ("Assisted mode"). Below it, `h2`s for progress,
question, evidence and result, in that order, with no level skipped. The disclaimer
`aside` stays on the page throughout.

**Focus order.** Skip link → top bar → `h1` → start form (address or parcel id,
then the optional message, then Start) → progress → question panel → evidence →
result → "Go to the step-by-step tool" → disclaimer. Focus moves on purpose only:

- On route change, to the `h1` (existing `useRouteEffects`).
- When a question arrives, to the question panel's heading, because the homeowner
  must act.
- When the result arrives, to the result heading.
- On failure, cancellation or desync, to the status message.
- Never while tools are merely progressing.

**Live regions.**

| Region | Politeness | Announces |
| --- | --- | --- |
| progress status line | `polite` | one sentence per phase change ("Looking up the property", "Checking each statement"), not one per tool event |
| question panel | none (focus moves to it) | the question, read when focused |
| result region | `polite` | "Results are ready", then the content is read on focus |
| stream status | `assertive` only for failure and desync; `polite` for cancellation | the plain-words message |

Evidence arriving is not announced item by item. No timer or elapsed-time counter is
announced; any visible counter is `aria-hidden` with a sentence beside it.

**Keyboard path.** Every control is a native button, link or labelled input.
Parcel candidates are a radio group with arrow-key movement. Enter submits the
start form and the answer. A visible Cancel button sends `cancel-investigation`;
Escape does not cancel silently. All focus rings are `:focus-visible`.

**Not by colour alone.** Every tool outcome and phase has a word and an icon.
Desync, failure and partial results are stated in text.

**Plain text only.** `UntrustedText` and explanations render as text, never as HTML
or markdown. Figures and dates come from typed fields through `src/lib/format.ts`,
in Boston time.

**Privacy.** The message box asks the homeowner not to include names, phone
numbers or account details, and is capped at 2,000 characters.

## 6. The wire seam (B-02)

```
backend ──NDJSON──▶ httpTransport ──line──▶ EventGate ──AgentEvent──▶ handlers.onEvent ──▶ reduce
                    recordedTransport ─┘        │
                                                ├─▶ handlers.onProtocolError(code)   (then onClose)
                                                └─▶ handlers.onClose()               (exactly once)
```

`EventGate` enforces, for every transport:

- Every line goes through `parseContractJson('AgentEvent', line)`. A failure reports
  only the code (`invalid-json`, `invalid-schema`, `unsupported-contract-version`,
  `payload-too-large`) and ends the session. `issues` never reaches a handler.
- A sequence that is not exactly the next one ends the session as
  `desynchronised`. It does not resynchronise. (The reducer applies the same rule
  independently.)
- `cancel()` aborts the session's `AbortController`; no handler other than the
  single `onClose` runs afterwards. Over HTTP it also sends
  `cancel-investigation`, best effort, once the ids are known.
- An inactivity timeout (default 30 s) runs only while a reply is expected. It
  stops while a question waits on the homeowner.
- Over HTTP a response body ending without a terminal event ends the session,
  unless the last event was `clarification-required`; the answer is then POSTed and
  its response continues the same sequence.
- Other codes: `connection-failed` (no response, or the body broke off) and
  `server-error` (a non-2xx status; the `ApiErrorResponse` body's `code` and
  `retryable` are passed along when the body parses, nothing else).

**No credentials in the browser.** `httpTransport` sends `credentials: 'omit'` and
no auth header. The only build variable it reads is `VITE_AGENT_API_URL` (default
`/api/agent`), which is a URL. Anything in a `VITE_` variable ends up in the bundle,
so no key ever goes in one.

### Developing against the mock: two terminals

```
# terminal 1: synthetic backend on 127.0.0.1:5174
npm run dev:agent

# terminal 2: the app on 127.0.0.1:5173; Vite proxies /api to terminal 1
npm run dev
```

The mock (`scripts/dev-agent-mock.mjs`) reads `shared/fixtures/*.json` with
`node:fs` and prints a banner saying it serves synthetic data only. Pick a scenario
with `?scenario=` on the URL, e.g. `VITE_AGENT_API_URL=/api/agent?scenario=hang`:

| Scenario | What arrives | What the client should do |
| --- | --- | --- |
| `above-range` (default) | f16, 9 events | complete, verified |
| `tool-failure` | f15 | `investigation-failed`, retryable |
| `clarification` | started, tool-started, f13; after `answer-clarification`, f14 | ask, then complete |
| `not-found` / `insufficient-sales` / `unresolved-year` | started, verification-started, then f17a / f18 / f19c | complete, verified |
| `rejection` | f16 up to evidence, verification-started, a `partial-result` withholding all four f12b claims; then the body ends | partial, nothing published |
| `malformed` | a broken JSON line at sequence 3 | `invalid-json` |
| `version-mismatch` | sequence 1 carries `contractVersion: "0.1"` | `unsupported-contract-version` |
| `sequence-gap` | sequence 2 missing | `desynchronised` |
| `oversized` | a line over 512 KiB | `payload-too-large` |
| `hang` | headers, then nothing | `inactivity-timeout` |
| `server-error` | 500 with an `ApiErrorResponse` | `server-error` (`internal-error`, retryable) |

A body that fails the structural check gets a 400 `ApiErrorResponse`;
`cancel-investigation` gets 204.

Composed streams change only `sequence` (and, for `rejection`, add two events with
new ids); every other field is the fixture's own, so each still passes the contract.

**Contract gap, reported rather than patched.** When the verifier rejects every
claim, no event carries the rejection and no terminal event says "nothing could be
published". The mock ends `rejection` with a `partial-result` and closes the body.
Whether this should be a terminal event belongs to the contract owners.

**Fixtures stay out of the app.** Nothing under `src/` imports `shared/fixtures`;
tests build their events in `src/agent-ui/__tests__/support/events.ts` and parse
them against the contract. The production bundle contains no fixture ids and no
`synthetic-fixture`.

## 7. Not built yet

No chat, no rendering of events on `#/assist`, no request building from a form.
