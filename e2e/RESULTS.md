# Recorded browser results (C-07, B-05, B-06)

**Two suites, kept apart.** The main suite (`npm run test:e2e`) runs assisted mode against the synthetic B-02 mock
backend. The B-06 suite (`npm run test:e2e:runtime`) runs it against the actual agent runtime with its offline model
transport. Neither is a live-provider result.

| | |
| --- | --- |
| Upstream base | `b43e9f92815a1e80fadbb3a1460bf344544b7178` (B-05 #39, docs #34) |
| B-06 | Original `0da89eebaf125df0601c99850c8ea85892af5ee9`, cherry-picked with Mridhul's authorship preserved |
| Date | 4 December 2026 |
| Browser | Playwright 1.65.2 bundled Chromium, headless, 1280×720 unless stated, reduced motion |
| Time zone | `America/New_York` |
| Commands | `npm run test:e2e`; `npm run test:e2e:runtime` |

## Totals

| Suite | Ordinary passes | Unexpected failures | Flaky | Skipped (fixme) | Duration |
| --- | --- | --- | --- | --- | --- |
| Mock (`test:e2e`) | 37 | 0 | 0 | 1 | about 1.7 min |
| Actual runtime, offline model transport (`test:e2e:runtime`) | 4 | 0 | 0 | 0 | about 7 s, plus server start-up |

All passes are ordinary executable tests, with zero retries, zero expected failures and no axe allowances. The one
remaining fixme (detailed dossier browser coverage) is not counted as a pass. B-06 changed two messages the mock suite
checks: a check whose every statement was withheld now ends "Donna could not confirm any of its N statements against
the evidence, so none is shown.", and a server error now adds its own reason before "You can try again."

## By area: mock suite

| Spec | Area | Tests | Result |
| --- | --- | --- | --- |
| assist | Intake | 2 | pass; explicit consent, parcel/year validation, no free-text box, keyboard consent/start |
| assist | A complete check | 2 | pass; exact start payload includes message:null and sessionId:null |
| assist | Nothing unverified shown | 2 | pass; withheld values absent (B-06 wording: "could not confirm any of its N statements"), confirmed statements visible |
| assist | Clarification | 2 | pass; keyboard answers and axe without allowances |
| assist | Cancellation | 1 | pass; cancellation sent to backend |
| assist | Error recovery | 8 | pass; includes actual 30-second inactivity timeout; a server error is worded from its own reason (B-06) |
| assist | Navigation and structure | 5 | pass; skip link, heading structure, idle/finished axe |
| assist | Consent and session privacy | 2 | pass; declining sends zero agent requests, agreement alone sends nothing; clear aborts active answer and rejects delayed delivery |
| assist | Waiting for features | 1 | skipped fixme: detailed dossier browser coverage (the B-06 fixme is replaced by the actual-runtime suite) |
| manual | Keyboard path | 3 | pass |
| manual | Calendar export | 2 | pass |
| manual | Privacy and clearing a case | 1 | pass |
| manual | Failures | 3 | pass |
| manual | Layout and accessibility | 4 | pass at 375/768/1024/1440 px, no axe allowance |

## Actual runtime (B-06)

| Test | Result |
| --- | --- |
| above-range, 9900010101, FY2027 | pass: parcel and fiscal-year confirmations, `verified-result`, dossier lists exactly its claims, axe clean, storage empty |
| within-range, 9900010102, FY2027 | pass: as above |
| insufficient-sales, 9900020101, FY2027 | pass: as above |
| clearing while a question waits | pass: `cancel-investigation` answered 204, consent, form and dossier forgotten, storage empty |

Negative control: with the mock already listening on 5174, `npm run test:e2e:runtime` refuses to start ("is already
used"), so a mock cannot stand in for the runtime. Withheld claims are not exercised here: the demo runtime withholds
nothing.

## Clearing control

The browser first receives a clarification and displays its investigation transcript.
Its answer request is intercepted, fetched from the mock, and the completed response
is held. Clearing occurs while the browser is still waiting for that response. The
test observes a real request abort, verifies a cancellation with the old session and
investigation IDs, then deliberately attempts delivery of the held response. No
investigation, transcript, question, progress, result, retry control or consent can
reappear. Fresh consent opens an empty parcel/year form and sends no new request.
This is client lifecycle coverage, not a server deletion/retention guarantee.

## Other validation

- Frontend unit tests: `NODE_OPTIONS=--no-experimental-webstorage npx vitest run src/agent-ui src/__tests__`:
  18 files, 200 passed. The Node flag lets happy-dom supply browser storage under Node 25+; CI uses Node 22.
- `npx tsc -b` and `npx tsc -p tsconfig.e2e.json --noEmit`: passed.
- `git diff --check`: passed.
- No paid model calls. No full application suite was rerun for this change.

The B-05 record (37 passes and two fixmes on `65d192c`, artifacts under `/private/tmp/b05-browser-final/`) is
superseded by the runs above.
