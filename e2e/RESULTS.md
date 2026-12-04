# Recorded browser results (C-07, B-05 compatibility correction)

**Type: mock results.** Assisted mode used the synthetic B-02 mock backend, not the live
A-07 agent. This is browser coverage of the supported B-05 flow, not a live-backend
integration result. B-06 and detailed dossier browser scenarios remain fixme.

| | |
| --- | --- |
| Upstream base | `65d192c3c79bccfddefaab0067147954100b76e8`, including C-07 #37 and A-04b/A-09b #38 |
| B-05 | Original `8fe96971030edcd9abfde7da7dd3b72de78e1db4`, cherry-picked locally as `59e0bd44c908f329cf37fa80cdafd5fef676d029` with Mridhul's authorship preserved |
| Tested correction | Browser-only working-tree changes committed with this results record; production source remains byte-identical to accepted B-05 |
| Date | 4 December 2026 |
| Browser | Playwright 1.65.2 bundled Chromium, headless, 1280×720 unless stated, reduced motion |
| Time zone | `America/New_York`; UTC was not rerun for this correction |
| Command | `npm run test:e2e` |

## Totals

| Ordinary passes | Unexpected failures | Flaky | Skipped (fixme) | Duration |
| --- | --- | --- | --- | --- |
| 37 | 0 | 0 | 2 | 104.35 seconds |

All 37 passing tests are ordinary executable tests, with zero retries, zero expected
failures and no axe allowances. The two remaining fixmes are not counted as passes.
Consent and assisted clearing were converted from placeholders into executable tests.
The manual spec is unchanged. Existing verified-only rendering, withheld-value,
clarification, recovery and accessibility assertions remain in place.

## By area

| Spec | Area | Tests | Result |
| --- | --- | --- | --- |
| assist | Intake | 2 | pass; explicit consent, parcel/year validation, no free-text box, keyboard consent/start |
| assist | A complete check | 2 | pass; exact start payload includes message:null and sessionId:null |
| assist | Nothing unverified shown | 2 | pass; withheld values absent, confirmed statements visible |
| assist | Clarification | 2 | pass; keyboard answers and axe without allowances |
| assist | Cancellation | 1 | pass; cancellation sent to backend |
| assist | Error recovery | 8 | pass; includes actual 30-second inactivity timeout |
| assist | Navigation and structure | 5 | pass; skip link, heading structure, idle/finished axe |
| assist | Consent and session privacy | 2 | pass; declining sends zero agent requests, agreement alone sends nothing; clear aborts active answer and rejects delayed delivery |
| assist | Waiting for features | 2 | skipped fixme: B-06 live backend and detailed dossier browser coverage |
| manual | Keyboard path | 3 | pass |
| manual | Calendar export | 2 | pass |
| manual | Privacy and clearing a case | 1 | pass |
| manual | Failures | 3 | pass |
| manual | Layout and accessibility | 4 | pass at 375/768/1024/1440 px, no axe allowance |

## Clearing control

The browser first receives a clarification and displays its investigation transcript.
Its answer request is intercepted, fetched from the mock, and the completed response
is held. Clearing occurs while the browser is still waiting for that response. The
test observes a real request abort, verifies a cancellation with the old session and
investigation IDs, then deliberately attempts delivery of the held response. No
investigation, transcript, question, progress, result, retry control or consent can
reappear. Fresh consent opens an empty parcel/year form and sends no new request.
This is client lifecycle coverage, not a server deletion/retention guarantee.

## Other validation and artifacts

- Affected B-05 frontend tests: **42 passed, zero failed** (assist 10, boundaries 3,
  consent 9, privacy-copy 4, progress 16). Command:
  `NODE_OPTIONS=--no-experimental-webstorage npx vitest run src/agent-ui/__tests__/{assist,boundaries,consent,privacy-copy,progress}.test.tsx`.
  The Node flag allows happy-dom to supply browser storage; no production changes.
- `npm exec tsc -- -b tsconfig.app.json tsconfig.node.json tsconfig.e2e.json --pretty false`: passed.
- `git diff --check`: passed. Application, server, shared contracts, source datasets,
  A-series studies/benchmarks and dependencies match their accepted bases.
- Raw browser JSON: ignored `test-results/e2e-results.json`; archived independently at
  `/private/tmp/b05-browser-final/e2e-results.json`.
- Browser JSON SHA-256: `d0f22fa7ab359fb347e22891cd2a8cd8980d1472c3cbb713f24b15317427bd5c`.
- Browser log, frontend JSON, TypeScript log and previous results record are preserved
  under `/private/tmp/b05-browser-final/`.

Historical C-07 record: before B-05, main `2c7df3a` plus C-07 reported 35 passes and
four fixmes under UTC and America/New_York. Those historical totals are not reused as
new validation. This correction's complete run is the 37-pass/two-fixme New York run
above. No full application suite, paid model calls or real-data valuation experiments
were run for this browser-only change.
