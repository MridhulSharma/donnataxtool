# Recorded browser results (C-07, B-05, B-06, B-07)

**Two suites, kept apart.** The main suite (`npm run test:e2e`) runs assisted mode against the synthetic B-02 mock
backend. The B-06 suite (`npm run test:e2e:runtime`) runs it against the actual agent runtime with its offline model
transport. Neither is a live-provider result.

| | |
| --- | --- |
| Upstream base | `08f5d23e430968d75efdd8f2f5c86c2a11c799be` (including merged B-06 #40) |
| B-06 | Already merged; separate runtime suite and `test:e2e:runtime` command preserved |
| B-07 | Accepted `dc1f46ff3d87fa25afb54a8968246156ec6bcd86`, cherry-picked alone as `f560b06` with Mridhul's authorship preserved |
| Tested source | `f560b06` plus the test-only configured-origin correction below; no additional production edits |
| Date | 4 December 2026 |
| Browser | Playwright 1.65.2 bundled Chromium, headless, 1280×720 unless stated, reduced motion |
| Time zone | `America/New_York` |
| Commands | Both existing npm commands with external fresh-port configs; exact commands below |

## Totals

| Suite | Ordinary passes | Unexpected failures | Flaky | Skipped (fixme) | Duration |
| --- | --- | --- | --- | --- | --- |
| Mock (`test:e2e`) | 37 | 0 | 0 | 1 | 106.68 s including startup |
| Actual runtime, offline model transport (`test:e2e:runtime`) | 4 | 0 | 0 | 0 | 7.77 s including startup |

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

Historical B-06 negative control (not repeated for this integration): with the mock already listening on 5174, `npm run test:e2e:runtime` refuses to start ("is already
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

## B-07 validation and reproducibility

- Relevant accessibility tests: **61 passed, zero failed**. The prior independent B-07
  review was not repeated; this is an integration regression run of its relevant tests.
- Command: `NODE_OPTIONS=--no-experimental-webstorage npm test -- src/agent-ui/__tests__/a11y-assist.test.tsx src/agent-ui/__tests__/a11y-assist-off.test.tsx src/agent-ui/__tests__/a11y.test.tsx src/__tests__/accessibility.test.tsx`.
  The Node flag allows happy-dom to supply browser storage under Node 25+.
- `npm exec tsc -- -b --pretty false`: passed.
- `git diff --check`: passed. The application/evaluation/provider/dependency changes
  are exactly the accepted B-07 patch; the only further code change is the browser-test origin correction below. Evaluation, provider and dependency files remain unchanged.
- The previously prepared one-line C-07 patch was not applied: merged B-06 already
  uses the supported withheld-status wording and retains both withheld-value checks.
- Fresh servers only: mock frontend/backend ports 5573/5574, actual-runtime
  frontend/backend ports 5673/5674. All four ports were checked free; both configs
  set reuseExistingServer:false. No other agents' servers were stopped or reused.
- The temporary runtime launcher is server/main.ts with absolute import paths and
  app.start(5674). It uses the unchanged actual bootstrap/registry/verifier/publication
  and offline model transport; only the listening port changes. The mock uses the
  unchanged development mock with AGENT_MOCK_PORT=5574.
- No paid API calls, real-data valuation experiments, full application suite or
  repeated comprehensive accessibility audit. Contrast measurements in
  docs/ACCESSIBILITY_CHECKS.md remain the previously documented accepted measurements.

Exact fresh-server run commands:

```sh
npm run test:e2e -- --config /private/tmp/b07-final-integration/mock.config.mjs
npm run test:e2e:runtime -- --config /private/tmp/b07-final-integration/runtime.config.mjs
```

The shipped suite/configuration and default commands remain unchanged. For default
ports, start with 5173/5174 free, run npm run test:e2e and npm run test:e2e:runtime
sequentially; do not terminate unrelated servers. The temporary overrides used here
are preserved beside the raw reports and alter ports, paths and output locations,
not test assertions, retry policy or scenarios.

Raw mock/runtime JSON, logs, frontend JSON, TypeScript log and port-only launchers
are preserved under `/private/tmp/b07-final-integration/`. Initial setup stopped
before test discovery because sandboxed port probing was denied; the corrected
setup produced the results above. The first complete mock run had 36 passes, one failure and one skip: the manual privacy test hard-coded port 5173 and counted fresh-port application assets as external. The test now compares against its configured baseURL origin, retaining the Google Fonts exception and the zero-unexpected-request assertion. The complete corrected run is recorded above; original failed-run JSON/logs are retained as mock-first-results.json and mock-first.log. No assertion was skipped or loosened.

Artifact SHA-256:

- `mock-results.json`: `cab39ed34a68c2287e5c1076e1789a29d26fa683adeee532ba29bc1947667442`
- `runtime-results.json`: `efb71eee1b75bcd499ff088c780a56f871f8a4e36d18e69f914c65a275b08111`
- `accessibility.json`: `ab70fa0b90531402dcb23a16d9c91eb61fcf6dcea4045e3d090b3f075ec20218`

Only detailed dossier browser coverage remains fixme. Screen-reader usability,
forced-color testing and live LLM execution remain outside this validation. All
previous consent/clear-session, verified-only, withheld-value, accessibility and
manual tests were preserved. The old B-06 200-test frontend record is historical;
this final integration ran the 61 relevant accessibility tests recorded above.
