# Browser regression tests (C-07)

Playwright tests for Donna in a real browser, adapted from Level's e2e suite. They cover assisted mode (against the
synthetic mock backend from B-02) and the step-by-step tool. A separate smoke suite runs assisted mode against the
actual agent runtime with its offline model transport (see "Actual runtime (B-06)" below). Key idle, finished, clarification and responsive manual states also run through axe
(WCAG 2.0/2.1 A and AA).

```sh
npx playwright install chromium   # once, or use an installed Chrome: PW_CHANNEL=chrome
npm run test:e2e                  # starts the mock backend (5174) and Vite (5173) itself, or reuses running ones
npm run test:e2e:runtime          # the actual runtime instead of the mock; stop other servers on 5173/5174 first
```

Results go to `test-results/e2e-results.json` (raw output, not committed). The recorded run is in `RESULTS.md`.

## What is covered

| File | Area | What it checks |
| --- | --- | --- |
| `assist.spec.ts` | Intake | Explicit consent before intake; labelled parcel/year form; an incomplete or malformed request (no year, bad parcel id) is refused locally; no free-text box and message:null on the wire; the whole check, including consent, can start from the keyboard |
| | Consent and assisted clearing | Declining consent sends zero agent requests; agreeing alone sends nothing; clearing an active answer aborts its request, sends a scoped cancellation, clears investigation/transcript/question/result/consent, rejects a delayed reply and reopens an empty form only after fresh consent |
| | Conversation | Working → finished; evidence labelled by provenance; sample data marked; polite live status and log; a clarification moves focus to the question and is answered from the keyboard; cancelling tells the backend |
| | Nothing unverified shown | When the verifier withholds claims, none of their values appear on the page; a complete check lists only the confirmed statements, under "What Donna found" |
| | Error recovery | Tool failure, server error, malformed event, version mismatch, sequence gap, oversized event, unreachable backend, silent backend (inactivity timeout); each stops with a plain message and a new check can start |
| | Navigation and accessibility | Route to and from the manual tool, heading order, skip link, axe on idle, finished and question states |
| `manual.spec.ts` | Keyboard path | Skip link; search typed and chosen by keyboard, focus moves to the record; no-match message |
| | Calendar export | `.ics` before filing (one event, February 1) and after filing (three events counted from the filing date), with a pinned clock |
| | Privacy and clearing a case | Nothing stored initially; load/calendar-export requests limited to the configured application origin and Google Fonts; a filed case is kept only as `donna.case.v2`, and "Forget this case" leaves that store empty (`{version: 2, cases: []}`), so an older v1 record cannot come back |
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

The first item is the remaining `test.fixme` scenario, reported as skipped. The others are documented coverage limits,
not additional skipped tests:

- **Dossier in detail:** the dossier is now rendered (#32), and the browser suite checks that a complete check lists
  only confirmed statements under "What Donna found" and that withheld values never appear. Each statement's wording,
  its citations and the evidence panel are covered by unit tests (`src/agent-ui/__tests__/dossier.test.tsx`), not yet
  in the browser.
- **Print and PDF packet**, as in Level: Donna's packet is a generated download, which is covered by unit tests, not
  print CSS.
- **A live model provider:** the actual-runtime suite uses the offline model transport, never a live provider.
- **Withheld claims against the actual runtime:** the demo runtime withholds nothing, so withheld values are covered by
  the mock suite's rejection scenario and unit tests only.

## Actual runtime (B-06)

`e2e/runtime/runtime.spec.ts`, run by `playwright.runtime.config.ts` (`npm run test:e2e:runtime`), replaces the B-06
fixme. It starts `npm run dev:agent:demo`: the actual registry, investigation handler, deterministic verifier and
publication coordinator, with the offline model transport (no network, no key, no paid call). It never reuses a
running server, so a mock already on port 5174 makes the run fail rather than stand in for the runtime. The main
config ignores `e2e/runtime/`.

| Test | What it checks |
| --- | --- |
| above-range, within-range, insufficient-sales (demo parcels 9900010101, 9900010102, 9900020101, FY2027) | consent; the runtime's own parcel and fiscal-year confirmations; exactly three requests with no free text; one session and investigation; contiguous event sequence; a `verified-result` whose claims are exactly the statements listed under "What Donna found"; axe WCAG 2.1 AA; nothing in browser storage; no page errors |
| clearing while a question waits | the runtime receives `cancel-investigation` and answers 204; consent, form and dossier are forgotten; nothing in browser storage |


## B-05 compatibility

`openAssist` only navigates; it never grants consent. `grantConsent` explicitly clicks the agreement button, and
`startCheck` grants consent before filling the first check's parcel/year fields. Tests that inspect the pre-consent
page remain able to verify that no intake or request exists. Keyboard intake activates consent with the keyboard.
The former consent and assisted-clear-session fixmes are now ordinary executable tests. The B-06 fixme is replaced by
the actual-runtime suite above; detailed dossier browser coverage remains fixme. The mock run alone does not establish
runtime compatibility.

The clear-session browser control holds a completed mock answer response, clears while the browser request is active,
observes its abort and scoped cancellation, then deliberately attempts late delivery and confirms the investigation
cannot reappear. Chromium/Playwright may reject fulfillment of an aborted request; the test permits that only after an
actual request failure, and checks the page remains cleared. This covers client invalidation, not server deletion or
retention guarantees. Manual case storage/forgetting tests remain unchanged.


## B-07 final integration

The manual privacy test now derives its application origin from configured baseURL, so isolated-port application assets are correctly recognized while unexpected outbound requests remain failures. The accepted B-07 patch restores lost focus to the progress heading after a
clarification panel disappears, without stealing meaningful focus or moving it on
result publication. Assisted input borders use the stronger muted token. The
separate mock (37 executable tests plus one dossier fixme) and actual offline-runtime
(four tests) suites remain unchanged; both were rerun with fresh isolated servers.
The 61 relevant accessibility tests also passed. Exact final counts, commands,
artifact locations and remaining limitations are in `RESULTS.md`.
