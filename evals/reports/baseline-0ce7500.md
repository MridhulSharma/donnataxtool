# C-00 Baseline report

| | |
|---|---|
| Repository | MridhulSharma/donnataxtool |
| Commit | `0ce750073ebf09c30cebbc5a32d24841dc60a690` (main, matches Project Overview baseline) |
| Run date | 2026-12-02 |
| Environments | (A) macOS, Rabia's MacBook Air, npm 11.19.1, local time zone US Eastern; (B) Linux container, Node v22.23.5, npm 10.9.9, UTC |
| Method | Fresh clone, no local changes |

## Results

| Command | macOS (US Eastern) | Linux (UTC) |
|---|---|---|
| `npm ci` | exit 0 | exit 0 |
| `npm run lint` (oxlint) | exit 0 | exit 0 — 0 errors, 1 warning |
| `npm test` (vitest) | **exit 1 — 106 / 107 passed, 1 failed** | exit 0 — 107 / 107 passed |
| `npm run build` (tsc -b + vite) | exit 0 | exit 0 |

**The test suite does not pass for anyone in a US time zone.** The plan's "107 passing tests" is true only in UTC or time zones east of it.

### Failure: time-zone bug in `fiscalYearOf` (blocking)
- Test: `src/lib/__tests__/ckan.test.ts` › finding the right fiscal year table › ignores a year too far in the future to be real
- Error: `AssertionError: expected 2019 to be 2020`
- Reproduced by rerunning with `TZ=...`:

  | TZ | Result |
  |---|---|
  | UTC | pass |
  | Europe/Istanbul | pass |
  | America/New_York | **fail** |
  | America/Los_Angeles | **fail** |

- Cause: `src/lib/ckan.ts:132` does `new Date(resource.created).getFullYear()`. A date-only string such as `'2020-01-01'` is parsed as midnight UTC, which is still 31 Dec 2019 in US local time, so `getFullYear()` returns 2019. (Line 125, `now.getFullYear()`, has the same local-time dependence.)
- Impact: this is a product bug, not only a test bug. Boston users are in US Eastern, so a dataset created on 1 January can be assigned to the wrong fiscal year when the app picks which assessment table to load. Year mix-ups are exactly what the verifier is meant to stop.
- Suggested fix (owner: Taswar, `src/lib`): use `getUTCFullYear()`, or parse the year from the string directly, and run CI with a non-UTC `TZ` (e.g. `TZ=America/New_York`) so this class of bug is caught.
- Not fixed in this PR: C-00 only records the baseline.

### Lint warning
- `src/lib/useSubject.ts:86:5` — `react(set-state-in-effect)`: setState called synchronously inside an effect. Non-blocking; owner: frontend.

### Test breakdown
| File | Tests |
|---|---|
| src/lib/__tests__/valuation.test.ts | 10 |
| src/lib/__tests__/packet.test.ts | 11 |
| src/lib/__tests__/ckan.test.ts | 12 |
| src/lib/__tests__/deadline.test.ts | 14 |
| src/lib/__tests__/form128.test.ts | 5 |
| src/lib/__tests__/assess.test.ts | 10 |
| src/lib/__tests__/caseTrack.test.ts | 9 |
| src/lib/__tests__/outreach.test.ts | 8 |
| src/lib/__tests__/stats.test.ts | 7 |
| src/lib/__tests__/legal.test.ts | 5 |
| src/__tests__/app.test.tsx | 7 |
| src/__tests__/accessibility.test.tsx | 9 |
| **Total** | **107** |

### Build output (gzip)
Main bundle `index-*.js` 119.3 kB; data chunks loaded lazily: parcels 145.5 kB, details 158.4 kB, sales 48.6 kB, `es` 175.5 kB.

## Bundled data (checked against the plan)
- `src/data/parcels.json`: FY **2026**, valuation date 2025-01-01, generated 2026-11-15, **4,284 parcels**, 1 ZIP — matches the plan's figure.
- `src/data/sales.json`: FY 2026, **5,338 sales**.
- No FY2027 data present (confirms the Section 11 hard blocker for current-year analysis).

## Confirmed facts relevant to the agent work
- 107 tests exist; all pass in UTC, but 1 fails in US time zones (see above).
- `findComps` is exported from `src/lib/assess.ts`, not `valuation.ts` (matches the Project Overview note). Valuation entry point is `valueBySales` in `valuation.ts`.
- `legal.ts` records `FACTS_CHECKED = '2026-11-15'`.
- No `server/`, `evals/` or `e2e/` directories exist yet; there is no Playwright setup (only vitest + happy-dom).

## Not covered
- No browser (Playwright) or live-model tests exist at this commit.
- `npm run check:source` and `npm run data` were not run (network-dependent; Taswar's area).
