# Recorded browser results (C-07)

**Type: mock results.** Assisted mode ran against the synthetic B-02 mock backend, not the live A-07 agent; nothing
here is an integrated result. Integrated runs come with B-06.

| | |
| --- | --- |
| Base | `ui/agent-intake` at `44b9863` (B-01 + B-02 + B-03), plus this branch's tests |
| Date | 4 December 2026 |
| Browser | Google Chrome (Playwright channel `chrome`), headless, 1280×720 unless stated, reduced motion |
| Time zones | `TZ=UTC` and `TZ=America/New_York`: identical results |
| Command | `PW_CHANNEL=chrome npm run test:e2e` |

## Totals

| Expected | Unexpected | Flaky | Skipped (pending) | Duration |
| --- | --- | --- | --- | --- |
| 35 | 0 | 0 | 4 | about 2.4 min |

"Expected" counts 33 passing tests and 2 expected failures, which pin known defects D-07-2 and D-07-3. Two axe checks
also allow one known violation each (D-07-1, D-07-4) and fail on anything else. See `README.md` for the defects.

## By area

| Spec | Area | Tests | Result |
| --- | --- | --- | --- |
| assist | Intake | 2 | pass |
| assist | A complete check | 2 | pass |
| assist | Nothing unverified is shown | 2 | pass |
| assist | Clarification | 2 | pass (axe: D-07-1 allowed) |
| assist | Cancellation | 1 | pass |
| assist | Error recovery | 8 | pass (the silent-backend test waits out the 30 s inactivity timeout) |
| assist | Navigation and structure | 5 | 4 pass, 1 expected failure (D-07-2); axe: D-07-1 allowed |
| assist | Waiting for features | 4 | pending: B-06 live backend, dossier, consent, assisted clear session |
| manual | Keyboard path | 3 | pass |
| manual | Calendar export | 2 | pass |
| manual | Privacy and clearing a case | 1 | pass |
| manual | Failures | 3 | 2 pass, 1 expected failure (D-07-3) |
| manual | Layout and accessibility (375 / 768 / 1024 / 1440 px) | 4 | pass (axe: D-07-4 allowed) |

Unit suite on the same tree (`npx vitest run`, as a non-root user): 41 files, 1504 passed, 2 skipped, 2 todo.
