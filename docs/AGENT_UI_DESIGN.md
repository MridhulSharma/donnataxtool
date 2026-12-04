# Assisted-mode interface: design

Status: B-01. The route, the view-model types and the event reducer exist. There is
no chat, no dossier and no network yet. `#/assist` is a placeholder page that says
so.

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
| *Transport* (B-02) | I/O | receive text, `parseContractJson('AgentEvent', …)`, send `ClientRequest` | render, or hand an unparsed value to the reducer |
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

## 6. What is not in B-01

No transport, no request building, no rendering of events, no fixtures in the
production bundle. The reducer and types are in place so B-02 onward can build
against them.
