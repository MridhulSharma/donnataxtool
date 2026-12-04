# Browser regression tests (C-07)

Playwright tests for Donna in a real browser, adapted from Level's e2e suite. They cover assisted mode (against the
synthetic mock backend from B-02) and the step-by-step tool. Every page state that is checked also runs through axe
(WCAG 2.0/2.1 A and AA).

```sh
npx playwright install chromium   # once, or use an installed Chrome: PW_CHANNEL=chrome
npm run test:e2e                  # starts the mock backend (5174) and Vite (5173) itself, or reuses running ones
```

Results go to `test-results/e2e-results.json` (raw output, not committed). The recorded run is in `RESULTS.md`.

## What is covered

| File | Area | What it checks |
| --- | --- | --- |
| `assist.spec.ts` | Intake | Labelled form; an incomplete or malformed request (no year, bad parcel id, message over 2,000 characters) is refused on the page and nothing is sent; the whole check can be run from the keyboard |
| | Conversation | Working → finished; evidence labelled by provenance; sample data marked; polite live status and log; a clarification moves focus to the question and is answered from the keyboard; cancelling tells the backend |
| | Nothing unverified shown | When the verifier withholds claims, none of their values appear on the page |
| | Error recovery | Tool failure, server error, malformed event, version mismatch, sequence gap, oversized event, unreachable backend, silent backend (inactivity timeout); each stops with a plain message and a new check can start |
| | Navigation and accessibility | Route to and from the manual tool, heading order, skip link, axe on idle, finished and question states |
| `manual.spec.ts` | Keyboard path | Skip link; search typed and chosen by keyboard, focus moves to the record; no-match message |
| | Calendar export | `.ics` before filing (one event, February 1) and after filing (three events counted from the filing date), with a pinned clock |
| | Privacy and clearing a case | Nothing stored and no third-party request on load or calendar export; a filed case is kept only as `donna.case.v1`, and "Forget this case" clears it |
| | Failures | Local records unavailable (explained, no crash); malformed record file (no crash) |
| | Layout and accessibility | No horizontal scrolling and axe at 375, 768, 1024 and 1440 px |

The tests are hermetic. Assisted mode uses the mock backend, choosing a scenario per test with `?scenario=`. The city's
live search (data.boston.gov) is stubbed, and the clock is pinned to 4 December 2026. The suite runs with
`prefers-reduced-motion: reduce`, because the page panels float on an endless animation that keeps elements from ever
being "stable" for a click; the app itself turns that animation off under reduced motion.

## Known defects found by this suite

Each one is pinned by a test, so it is visible in every run. The test turns red once the defect is fixed, and the
allowance or `test.fail` marker is removed then.

| Id | Severity | Where | Defect | Pinned by |
| --- | --- | --- | --- | --- |
| D-07-1 | Serious (axe `listitem`) | `src/agent-ui` transcript (B-03) | `<ol role="log">` replaces the list role, so its `<li>` items are list items outside a list. Fix: keep the `<ol>` as a list inside a `role="log"` wrapper | axe allowance in `assist.spec.ts` |
| D-07-2 | Moderate | `App.tsx` and `lib/router.ts` (on main) | The skip link's `#main` is read by the hash router as an unknown route, so on Assisted mode, About and Review it opens the step-by-step tool instead of skipping to the content | `test.fail` in `assist.spec.ts` |
| D-07-3 | Moderate | `consoles/FindProperty.tsx` | When the bundled records fail to load, a search never finishes ("Still searching." forever): the local lookup runs before the `try`. The page tells the user that searching still works | `test.fail` in `manual.spec.ts` |
| D-07-4 | Serious (axe `definition-list`) | `consoles/Assessment.tsx`, `consoles/Estimate.tsx` | A Fact hint is a `<p>` inside a `<dl>` group, where only `<dt>` and `<dd>` are allowed. Fix: render the hint as a second `<dd>` | axe allowance in `manual.spec.ts` |

Observation, not pinned: when the local records fail to load, console 01 still says the page "opened on a real
property", although no property is shown.

## Not covered yet

These are `test.fixme`, so they are reported as skipped:

- **B-06:** the same assisted flows against the live backend (A-06/A-07) instead of the mock. The specs are written
  against the transport seam, so this should mostly mean pointing `VITE_AGENT_API_URL` at the real server.
- **Dossier, consent, clearing an assisted session:** these screens are not built yet in assisted mode. Clearing a
  case in the manual tool is covered.
- **Print and PDF packet**, as in Level: Donna's packet is a generated download, which is covered by unit tests, not
  print CSS.
