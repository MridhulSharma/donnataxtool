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
| | Nothing unverified shown | When the verifier withholds claims, none of their values appear on the page; a complete check lists only the confirmed statements, under "What Donna found" |
| | Error recovery | Tool failure, server error, malformed event, version mismatch, sequence gap, oversized event, unreachable backend, silent backend (inactivity timeout); each stops with a plain message and a new check can start |
| | Navigation and accessibility | Route to and from the manual tool, heading order, skip link, axe on idle, finished and question states |
| `manual.spec.ts` | Keyboard path | Skip link; search typed and chosen by keyboard, focus moves to the record; no-match message |
| | Calendar export | `.ics` before filing (one event, February 1) and after filing (three events counted from the filing date), with a pinned clock |
| | Privacy and clearing a case | Nothing stored and no third-party request on load or calendar export; a filed case is kept only as `donna.case.v2`, and "Forget this case" leaves that store empty (`{version: 2, cases: []}`), so an older v1 record cannot come back |
| | Failures | Local records unavailable (explained, no crash); malformed record file (no crash) |
| | Layout and accessibility | No horizontal scrolling and axe at 375, 768, 1024 and 1440 px |

The tests are hermetic. Assisted mode uses the mock backend, choosing a scenario per test with `?scenario=`. The city's
live search (data.boston.gov) is stubbed, and the clock is pinned to 4 December 2026. The suite runs with
`prefers-reduced-motion: reduce`, because the page panels float on an endless animation that keeps elements from ever
being "stable" for a click; the app itself turns that animation off under reduced motion.

## Defects found by this suite (all fixed)

Each defect was first pinned by an expected failure or an axe allowance. All four are now fixed on `main`, the pins
are removed, and the tests below assert the fixed behaviour as ordinary passing tests.

| Id | Severity | Where | Defect | Fixed in | Now checked by |
| --- | --- | --- | --- | --- | --- |
| D-07-1 | Serious (axe `listitem`) | `src/agent-ui` transcript (B-03) | `<ol role="log">` replaced the list role, so its `<li>` items were list items outside a list | #32 (`423d654`) | axe with no allowance, `assist.spec.ts` |
| D-07-2 | Moderate | `App.tsx`, `lib/router.ts` | The skip link's `#main` was read by the hash router as a route, so on Assisted mode, About and Review it opened the step-by-step tool | #32 (`423d654`) | the skip-link test, `assist.spec.ts` |
| D-07-3 | Moderate | `consoles/FindProperty.tsx` | When the bundled records failed to load, a search never finished ("Still searching." forever) | #25 | the search ends with a plain message and never says "Still searching", `manual.spec.ts` |
| D-07-4 | Serious (axe `definition-list`) | `consoles/Assessment.tsx`, `consoles/Estimate.tsx` | A Fact hint was a `<p>` inside a `<dl>` group | #25 | axe with no allowance at four widths, `manual.spec.ts` |

Observation, not pinned: when the local records fail to load, console 01 still says the page "opened on a real
property", although no property is shown.

## Not covered yet

These are `test.fixme`, so they are reported as skipped:

- **B-06:** the same assisted flows against the live backend (A-06/A-07) instead of the mock. The specs are written
  against the transport seam, so this should mostly mean pointing `VITE_AGENT_API_URL` at the real server.
- **Dossier in detail:** the dossier is now rendered (#32), and the browser suite checks that a complete check lists
  only confirmed statements under "What Donna found" and that withheld values never appear. Each statement's wording,
  its citations and the evidence panel are covered by unit tests (`src/agent-ui/__tests__/dossier.test.tsx`), not yet
  in the browser.
- **Consent, clearing an assisted session:** these screens are not built yet in assisted mode. Clearing a case in the
  manual tool is covered.
- **Print and PDF packet**, as in Level: Donna's packet is a generated download, which is covered by unit tests, not
  print CSS.
