# Recorded browser results (C-07)

**Type: mock results.** Assisted mode ran against the synthetic B-02 mock backend, not the live A-07 agent; nothing
here is an integrated result. Integrated runs come with B-06.

| | |
| --- | --- |
| Base | `main` at `2c7df3a` (B-01 #22, the B-02/B-03/B-04 assisted-mode layer #32, fixes #25), plus this branch's tests |
| Date | 4 December 2026 |
| Browser | Playwright 1.65.2 bundled Chromium, headless, 1280×720 unless stated, reduced motion |
| Time zones | `TZ=UTC` and `TZ=America/New_York`: identical results |
| Command | `npm run test:e2e` |

## Totals

| Expected | Unexpected | Flaky | Skipped (pending) | Duration |
| --- | --- | --- | --- | --- |
| 35 | 0 | 0 | 4 | about 1.7 min |

All 35 are ordinary passing tests: no expected failures and no axe allowances. The four defects this suite found
(D-07-1 to D-07-4) are fixed on `main`, and their tests now assert the fixed behaviour (see `README.md`). The 4 skipped
tests are `test.fixme` placeholders for what is not covered yet; none of them is counted as a pass.

## By area

| Spec | Area | Tests | Result |
| --- | --- | --- | --- |
| assist | Intake | 2 | pass |
| assist | A complete check | 2 | pass |
| assist | Nothing unverified is shown | 2 | pass (withheld values never shown; a complete check lists only confirmed statements) |
| assist | Clarification | 2 | pass (axe: no violations) |
| assist | Cancellation | 1 | pass |
| assist | Error recovery | 8 | pass (the silent-backend test waits out the 30 s inactivity timeout) |
| assist | Navigation and structure | 5 | pass (skip link stays on Assisted mode; axe: no violations) |
| assist | Waiting for features | 4 | skipped (`fixme`): B-06 live backend, dossier detail in the browser, consent, assisted clear session |
| manual | Keyboard path | 3 | pass |
| manual | Calendar export | 2 | pass |
| manual | Privacy and clearing a case | 1 | pass |
| manual | Failures | 3 | pass (a search ends with a plain message when the local records fail) |
| manual | Layout and accessibility (375 / 768 / 1024 / 1440 px) | 4 | pass (axe: no violations) |

Frontend unit tests on the same tree (`npx vitest run src/agent-ui src/__tests__`): 12 files, 135 passed.
