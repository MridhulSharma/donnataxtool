# Assisted-mode interface: design

Status: B-03. The route, the view-model types, the event reducer, the wire seam
(transport) and the intake surface exist, with a synthetic mock backend for
development. `#/assist` calls the transport: the homeowner enters a parcel id and a
fiscal year, Donna streams its progress into a transcript, and any question it
asks is answered in a form on the page. There is no chat and no dossier yet, and
the confirmed statements themselves are not yet shown (only their count).

When no backend is configured (a static build without `VITE_AGENT_API_URL`), the
page says assisted mode is not available instead of offering a form that cannot
work. The dev server always has one: it proxies to the synthetic mock.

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
01 Find your property                         IntakeForm: parcel id, fiscal year, optional message
02 What the city has on record                  └─ useInvestigation.start → transport.start
03 Your situation                                    (ClientRequest start-investigation)
04 What your property is worth                Transport streams AgentEvents → EventGate → reduce
05 Exemptions you may be owed                   ├─ investigation-started: year + mode (§4.1)
06 Your filing deadline                         ├─ progress: tools running, evidence arriving
07 Prepare your application                     ├─ clarification-required → QuestionPanel
08 Track your case                              │    └─ session.answer (answer-clarification)
        ▲                                       ├─ verification-started
        │                                       └─ verified-result | partial-result
        │                                            | investigation-failed | -cancelled
        └──────── "Go to the step-by-step tool" ──────┘   (Cancel → cancel-investigation)
```

The fiscal-year choices in the form are the year the next filing deadline belongs
to and the one before it, from `nextFilingDeadline` in `src/lib/deadline.ts`. The
homeowner picks the one printed on their bill.

The homeowner makes every decision in both modes. Assisted mode proposes; only the
homeowner confirms a parcel, a year or a date, and Donna files nothing.

## 3. Component boundaries

| Unit | Kind | Owns | Must not |
| --- | --- | --- | --- |
| `src/agent-ui/types.ts` | types | the view model (`InvestigationState`, `ToolStep`, `PendingQuestion`, `PublishedResult`, `Desync`) | redeclare a contract shape; every wire shape is picked out of `AgentEvent` |
| `src/agent-ui/state.ts` | pure function | `reduce(state, event)`: ordering, session close, desync | import React, fetch, time or storage |
| `src/agent-ui/index.ts` | module surface | what other code may import | — |
| `AssistPage` | page (light shell) | the `#/assist` layout: one `h1`, the disclaimer, the way back, the review path; lazy-loads `AssistBody` only when a backend is configured | parse or interpret events |
| `AssistBody` | page body (lazy) | picks the transport, the fiscal-year choices, the status line (`role="status"`), Cancel, the sample-data banner | word an event itself |
| `src/agent-ui/useInvestigation.ts` | hook | binds `reduce` to a transport: start, answer, cancel; the transcript; ignores callbacks from a stale session or after unmount | open a session from an effect |
| `src/agent-ui/words.ts` | words | every sentence said about an event, a code or an error, as `Record`s over the contract's vocabulary | write a legal figure; the one date it states comes from `src/lib/deadline.ts` |
| `components/IntakeForm.tsx` | component | parcel id, fiscal year, optional message, and their validation words | show the contract's own issues |
| `components/QuestionPanel.tsx` | component | one `clarification-required` question and its candidates, as a native form | guess an answer, or show an id |
| `components/Transcript.tsx` | component | one entry per event or answer, in a polite `role="log"`; evidence labelled by provenance | set HTML, show any id, or present evidence as a conclusion |
| `src/agent-ui/transport.ts` | seam | `AgentTransport`, `TransportSession`, `TransportHandlers`, and `EventGate`: the one place a line becomes an `AgentEvent` | render, or hand an unparsed value onward |
| `src/agent-ui/httpTransport.ts` | I/O | POST a `ClientRequest`, read NDJSON, feed lines to the gate | carry any credential |
| `src/agent-ui/recordedTransport.ts` | test double | replay a script through the same gate, stepped by a tick function | fetch, or use a timer of its own |
| *Result view* (later) | component | the claims in `verified-result` / `partial-result` | show an explanation without its own semantic approval |

Data flows one way: transport → `reduce` → state → components. Components send
requests back only through the transport.

## 4. Event-to-surface mapping

| Event | State change | Surface |
| --- | --- | --- |
| `investigation-started` | `phase: working`; `session` set (year, mode, as-of) | transcript: the mode in words ("Historical review" / "Current-year check"), the fiscal year and its January 1; the deadline sentences in §4.1 |
| `tool-started` | new `ToolStep`, `running` | transcript entry, worded from `tool` |
| `tool-completed` | step gets its `outcome` and evidence ids | transcript entry, worded from `outcome` |
| `clarification-required` | `phase: awaiting-clarification`; `question` set | `QuestionPanel`; parcel candidates when the question is about the parcel; transcript: "Donna asked: …"; status: "Waiting for you" |
| `evidence-collected` | evidence merged, unique by id | transcript entry listing the evidence, labelled by provenance ("public record", "Donna's calculation", "you told us", "law"), with "This is evidence, not a conclusion" |
| `verification-started` | `phase: verifying` | transcript: "Checking N statements against the evidence"; status line |
| `partial-result` | `phase: partial`; `result.kind: partial`; question kept | transcript and status: how many are confirmed and how many withheld (`withheldClaimCount`) |
| `verified-result` | `phase: complete`; session closed | transcript and status: how many statements were confirmed; the statements themselves are not shown yet |
| `investigation-failed` | `phase: failed`; `failure`; closed | transcript: plain-words message mapped from `error.code`, "You can try again" if `retryable` |
| `investigation-cancelled` | `phase: cancelled`; `cancellation`; closed | transcript: "Stopped" with who stopped it; the form is open again |
| out of order, other investigation, unmatched tool call, unknown type | `desync` set; nothing else applied | status: "Donna lost track of the replies, so it stopped rather than show them out of order." Nothing more is shown |
| an answer the homeowner sends | — (sent through the transport) | transcript: "You answered: …" |

### 4.1 Analysis mode and the filing deadline

`investigation-started` always shows the requested fiscal year and the analysis
mode, in words. Every date comes from `src/lib/deadline.ts` (which reads
`src/lib/legal.ts`) and is formatted by `longDate` in `src/lib/format.ts`. None is
written in `src/agent-ui`, and none is read from the browser clock: the next
deadline is reckoned from the event's `asOf`.

- **`current-year`.** The filing deadline for that year (`filingDeadlineFor(fy)` in
  `words.ts`, the deadline the helper reckons next on January 1 of that year), and
  "Confirm the date on your bill". Nothing about a closed window.
- **`historical`.** "The window to file an abatement for FY*n* closed on *date*",
  with the date from `filingDeadlineFor(fy)`, and that this is a review of a year
  that can no longer be appealed: Donna can explain the figures, but nothing here
  can start an appeal for that year. It is not an error and is not blocked; the
  check runs as usual.
- **The next deadline, in historical mode only.** `nextFilingDeadline(asOf)` on a
  December date returns the *following* fiscal year's deadline (on 2026-12-02,
  2027-02-01 for FY2027). It is shown in its own sentence that names its fiscal
  year, calls it a different fiscal year, says to confirm the date on the bill, and
  offers the current-year path: start a new check and choose that year. It is never
  placed in the sentence about the requested year, and is omitted if it would name
  the same year.
- **Forbidden in either mode:** any sentence of the form "You can still file an
  abatement for FY*n*". `src/agent-ui/__tests__/started.test.tsx` guards all of
  the above.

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

No chat, no dossier, and no result view: the confirmed statements in
`verified-result` and `partial-result` are counted but not yet shown.
