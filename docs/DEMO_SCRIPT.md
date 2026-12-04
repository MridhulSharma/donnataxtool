# Demo rehearsal script

A run-through of Donna: the step-by-step tool, then assisted mode against the **real
offline agent runtime**. Rehearsed end to end in headless Chrome on 2026-12-04. The lines
in quotation marks are what the page said on that run.

## What to say up front

- **Assisted mode runs against Taswar's real runtime, not a mock.** `npm run dev:agent:demo`
  starts `server/main.ts`: the real registry, the real tools (`lookupParcel`,
  `valueBySales`, `assess`, `checkRecord`, `exemptionLeads`), the real verifier, over
  HTTP and NDJSON. The browser re-validates every event it receives against the shared
  contracts. Only the model is replaced, by a deterministic offline transport, so no AI
  service is called and the run is the same every time. Each claim on screen has been
  checked against the evidence it cites by the runtime's own verifier.
- **Assisted mode is synthetic-only, and that is a design choice, not a gap.** The
  runtime refuses to start without `--synthetic-demo`. It has no live-provider option, and
  its provider refuses any case whose dataset is not a synthetic fixture
  (`docs/AGENT_UI_LIMITATIONS.md`). The parcels are fictional (`99…` ids, "101 Example
  Court"), and a "Sample data" banner says so. The reasons:
  - Donna gives legal information, not advice, and a missed abatement deadline cannot be
    undone. An AI system should not reason over a real homeowner's real case until its
    claims are evaluated and a human reviewer is in the loop.
  - The step-by-step tool already covers the same ground on real records, and it runs
    entirely in the browser.
  - Real records never go to a model service.
- **Manual mode is the product.** Assisted mode is optional, off in a production build, and
  nothing in the manual tool depends on it.

## Before the demo

Two terminals, from the repo root, after `npm ci`. Ports 5173 and 5174 must be free.

```
# Terminal 1: the real offline runtime
npm run dev:agent:demo
#   prints: Offline synthetic agent listening at http://127.0.0.1:5174/api/agent (no external provider calls).

# Terminal 2: the app, assisted mode on (.env.development sets VITE_ASSIST_ENABLED=true)
npm run dev
```

Open `http://127.0.0.1:5173/donnataxtool/`. Assisted mode is at
`http://127.0.0.1:5173/donnataxtool/#/assist`. Use a fresh tab for each scenario. Clearing
the session also works.

Check: `curl -i http://127.0.0.1:5174/api/agent` returns `405` with `Allow: POST`. That
response means the runtime is up.

## Scenarios, in order

### 1. The step-by-step tool on real records (2 min)

`#/`. Type `8-4 Adella Pl` in the address search.

- It finds the record. The rehearsal showed "FY2026 assessed $2,360,500 · 6,444 sq ft ·
  built 1900". All eight consoles, 01 to 08, are there.
- **What it proves:** the product works on real City of Boston records, in the browser,
  with no account. Every figure carries its fiscal year, and an estimate is a range.

### 2. Consent before anything is sent (1 min)

`#/assist`. Before any click:

- "Before anything is sent": what is sent (the parcel ID, the fiscal year and your
  answers, with no message box), where it goes, and that the step-by-step tool needs none
  of it. The status says "Nothing checked yet, and nothing sent."
- Press **No, do not send anything**. Assisted mode stays off. Then go back and press **I
  agree**.
- **What it proves:** nothing leaves the browser until the homeowner agrees, and declining
  costs nothing.

### 3. Evidence path A: the evidence supports a finding (`9900010101`, 3 min)

Parcel ID `9900010101`, fiscal year **FY2027 (valued as of January 1, 2026)**, **Start the
check**.

1. Donna asks "Is this your property?" and focus moves to the question. Answer **Yes**.
2. It asks "Which fiscal year is printed on your tax bill?". Choose FY2027 and **Send
   answer**.
3. The steps fill in, each with a word beside its mark, never colour alone: "Done:
   Finding the property…", "Done: Comparing recent sales…", "Done: Comparing assessments
   of similar homes…", "Done: Checking the city's record…", "Done: Looking for
   exemptions…", "Done: Checked 2 statements against the evidence."
4. Status: "Finished: 2 statements checked and confirmed." The "Sample data" banner is on
   screen. Focus stays on "What Donna has done": the result is announced and does not
   take focus.
5. **What Donna found:** "Assessed value: $960,000 (FY2027, valued as of January 1,
   2026)", based on evidence 1. Then: "The comparison could not be shown, because the
   estimated range it is measured against is not part of this result. No verdict is
   given on the assessment."
6. Press **evidence 1** or **evidence 2**. Focus jumps to that evidence item, labelled
   by source: "[Public record]" or "[Donna's calculation] … An estimate, not an
   appraisal. A range, not a single value."

**Say this about step 5:** the demo data's sales comparison puts this parcel above its
range (`docs/AGENT_DEMO_DATA.md`, row 2), but this result does not include the range
itself. Donna therefore refuses to place the assessment and says so. That is the rule
"a finding is a range, not a number", enforced on screen. **Do not promise the audience
an "above range" verdict on this run.**

**What it proves:** a multi-step investigation with clarifying questions, cited evidence,
and claims checked before they are shown.

### 4. Evidence path B: not enough evidence, and Donna says so (`9900020101`, 2 min)

Fresh tab, `#/assist`, **I agree**. Parcel ID `9900020101`, FY2027. Answer **Yes**, then
FY2027.

- Steps: "Not enough to go on: Comparing recent sales of similar homes. There was not
  enough evidence to say anything either way." The same appears for comparing
  assessments. Each has a dash and words, not a red mark alone.
- What Donna found: "Assessed value: $520,000 (FY2027…)", and "Not enough comparable
  sales to estimate a value. 1 found, 3 needed. No estimate is given." Under **Gaps in the
  evidence**: "Too few comparable sales: 1 found, 3 needed."
- **What it proves:** the same investigation goes another way on different evidence.
  Where the evidence is thin, Donna states the gap and gives no estimate. It does not
  guess.

### 5. A parcel the records do not hold (`9900099999`, 30 s)

Fresh tab, parcel `9900099999`, FY2027.

- No questions. Status: "Stopped: the check could not finish. The message below says
  why." Step: "Source unavailable: Finding the property in the assessment records. The
  records source could not be reached." No banner and no findings.
- **What it proves:** absence is not treated as a finding. The check stops cleanly.

### 6. Manual mode during an agent failure (2 min)

In terminal 1, press **Ctrl-C** to stop the runtime. Then:

1. Fresh tab, `#/assist`, **I agree**, `9900010101`, FY2027, **Start the check**.
   Status: "Stopped: The assisted service reported a problem." The step-by-step tool, the
   reviewer link and the disclaimer stay on the page.
2. Go to `#/` and search `8-4 Adella Pl` again. The record and its fiscal year come back
   as before. The rehearsal counted **0 requests** to port 5174 or `/api/agent` from the
   manual tool.

**What it proves:** when the agent side fails, nothing the homeowner needs goes with it.

Note: with the runtime stopped, the Vite proxy answers with its own error and no
`ApiErrorResponse` body. The page therefore shows the generic sentence and offers no
retry (`docs/AGENT_UI_LIMITATIONS.md`, "The dev proxy failing").

### 7. Accessibility, if there is time (1 min)

Reload `#/assist` and press **Tab** once: "Skip to content" appears first. Press Enter:
focus goes to the main content and the page stays on `#/assist`. Then switch the theme
toggle. The measured figures are in `docs/ACCESSIBILITY_CHECKS.md`.

## If something fails live

| What fails | Do this | Say this |
| --- | --- | --- |
| `npm run dev:agent:demo` will not start (port taken) | Stop whatever holds 5174 (`netstat -ano \| findstr 5174`), restart it | — |
| The runtime will not start at all | Run `npm run dev:agent` (the synthetic mock) on the same port. Its default scenario is a complete verified result | "This is now the **mock**, not the runtime: fixture events over the same wire format." Never present the mock as the runtime |
| `npm run dev` fails | `npm run build && npm run preview`, then `http://127.0.0.1:4173/donnataxtool/`. Show scenarios 1 and 6 only: in that build `#/assist` says assisted mode is not available | "This is the production build: assisted mode is off there by design" |
| A check hangs on "Working…" | Wait 30 s. The client's inactivity timeout stops it with a sentence. Then **Clear this session** and start again | — |
| The browser is unusable | `npx vitest run src/agent-ui/__tests__/real-runtime.test.tsx` replays the committed capture of the runtime's stream (`real-runtime-capture.json`, recorded from `9900010101`, not edited) through the page | "This is a recording of the runtime's real output, replayed through the real client" |
| No network at all | Scenarios 2 to 6 need none, because both servers are local. Scenario 1 was rehearsed only with the network up. Without it, the citywide records cannot be reached, so do not improvise an address | "The step-by-step tool reads the city's public data portal, which is unreachable here" |

## Do not say

- That assisted mode looks at real City of Boston records. It does not.
- That a model was called. The runtime is offline and deterministic.
- That Donna files anything or gives legal advice. The homeowner signs, and a navigator or
  clinic reviews first (`#/review`).
- That an outcome is likely. No outcome is ever promised.
