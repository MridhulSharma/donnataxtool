# Accessibility checks: assisted mode (`#/assist`)

What was checked on `#/assist`, how, and what it measured, on 2026-12-04 (branch
`ui/accessibility-demo`). Every figure below comes from a run. Nothing was copied from the
CSS and called a result.

**These checks do not certify WCAG 2.1 AA conformance.** They are automated. No screen
reader (NVDA, JAWS, VoiceOver, TalkBack) was used, and no disabled person tested the page.
Automated checks find some failures. They cannot show that a page is usable. Before anyone
says assisted mode "meets WCAG", a person has to test it with a screen reader and the
keyboard.

## Where each check ran

Two environments are used, and the results are not interchangeable. happy-dom has no
layout engine, no cascade and no `:focus-visible`, so a happy-dom test can show that markup
is right but never how it renders.

| Check | Where it ran | File |
| --- | --- | --- |
| Exactly one `<h1>`; no heading opens more than one level | happy-dom, five states + flag off | `src/agent-ui/__tests__/a11y-assist.test.tsx`, `a11y-assist-off.test.tsx` |
| Skip link is the first focusable element | happy-dom, five states + flag off | same |
| Skip link focuses `<main>` and leaves the route alone on `#/assist`, `#/about`, `#/review` (C-07 bug 2) | happy-dom | `src/agent-ui/__tests__/a11y.test.tsx` (already there) |
| Every input has a bound label | happy-dom, five states | `a11y-assist.test.tsx` |
| No `role` on `<ol>`, `<ul>` or `<li>`; every `<li>` sits in a list (C-07 bug 1) | happy-dom, five states + flag off + the manual tool | `a11y-assist.test.tsx`, `a11y-assist-off.test.tsx`, `src/__tests__/accessibility.test.tsx` |
| `<dl>` holds only `<dt>`, `<dd>`, `<div>`; a `<div>` in it only `<dt>`, `<dd>` (C-07 bug 4) | happy-dom, same | same |
| Transcript, step list and result region are `aria-live="polite"`; nothing is assertive | happy-dom | `a11y-assist.test.tsx` |
| Every element with a good/warn/bad colour class also carries words | happy-dom, five states | `a11y-assist.test.tsx` |
| Focus: route change, a question arriving, after an answer, a result arriving, no trap | happy-dom **and** real Chrome | `a11y-assist.test.tsx`; `src/__tests__/browser/assist-chrome.mjs` |
| No horizontal overflow at 320px and at 200% | **real Chrome** | `src/__tests__/browser/assist-chrome.mjs` |
| A painted focus ring on every focusable element | **real Chrome** | same |
| Text contrast, and the contrast of form-field borders and focus rings | **real Chrome** | same |
| `prefers-reduced-motion` stops animation and transition | **real Chrome** (computed styles); the CSS rule's text in happy-dom | same; `accessibility.test.tsx` › stylesheet |
| All three theme states resolve | **real Chrome** (computed tokens); the CSS text in happy-dom | same |

The happy-dom states are reached through the real HTTP transport over the mock's fake
fetch (`__tests__/support/mockServer.ts`): consent gate, intake, a question pending
(`clarification`), a verified result (`above-range`) and every claim withheld (`rejection`).

## The real-Chrome run

`node src/__tests__/browser/assist-chrome.mjs [out.json]`. It is not part of `npm test`:
it needs Chrome, and it starts servers on ports 5173, 5174 and 4173.

| | |
| --- | --- |
| Browser | Chrome/158.0.8127.37, headless (`--headless=new`), driven over the DevTools protocol |
| Machine | Windows 11, Node v24.19.0 |
| Run | 2026-12-04T14:47Z (final run, with the fixes below in place) |

The run puts `#/assist` in six states and measures each one:

| State | Server behind it |
| --- | --- |
| consent gate | Vite dev server (flag on) + the **real offline runtime** (`server/main.ts --synthetic-demo`) |
| intake | same |
| mid-investigation, question pending | same: parcel `9900010101`, the runtime's "Is this your property?" |
| result | same, after answering both of the runtime's questions: "Finished: 2 statements checked and confirmed" |
| all claims rejected | the **synthetic mock**, `rejection` scenario (the runtime cannot produce it on demand): "Ended: Donna could not confirm any of its 4 statements…" |
| flag off | a **production build** with `VITE_ASSIST_ENABLED` unset, under `vite preview` |

### Width and zoom (no horizontal overflow)

Measured as `document.documentElement.scrollWidth <= clientWidth`. Chrome lays the page
out in CSS pixels, so a 1280px window at 200% zoom is a 640 CSS-px viewport at device
scale 2, and that is what was emulated. 320px was also run at device scale 2.

| State | 320px, scale 1 | 320px, scale 2 | 640px, scale 2 (1280 at 200%) |
| --- | --- | --- | --- |
| consent gate | 320 / 320 | 320 / 320 | 640 / 640 |
| intake | 320 / 320 | 320 / 320 | 640 / 640 |
| mid-investigation | 320 / 320 | 320 / 320 | 640 / 640 |
| result | 320 / 320 | 320 / 320 | 640 / 640 |
| all claims rejected | 320 / 320 | 320 / 320 | 640 / 640 |
| flag off | 320 / 320 | 320 / 320 | 640 / 640 |

`scrollWidth / clientWidth`. No state overflows in any of these viewports. Not checked:
vertical reflow at 400% (WCAG 1.4.10 asks for 320 CSS px, which the first column covers),
text spacing (1.4.12), and the browser's text-only zoom.

### Focus rings, measured as painted

Each state was walked with real Tab key presses (`Input.dispatchKeyEvent`) in each theme,
until Tab came back to an element already visited. At every stop the run read
`:focus-visible`, the computed `outline` and `box-shadow`, and the ring colour's ratio
against the backdrop it is drawn on.

| State | Stops | Every stop `:focus-visible` with a ring | Ring | Lowest ring ratio, light / OS dark / forced dark | Tab came round again (no trap) |
| --- | --- | --- | --- | --- | --- |
| consent gate | 10 | yes, in all three themes | solid 3px | 5.92 / 7.57 / 7.57 | yes |
| intake | 12 | yes | solid 3px | 5.92 / 7.57 / 7.57 | yes |
| mid-investigation | 14 | yes | solid 3px | 5.92 / 7.57 / 7.57 | yes |
| result | 15 | yes | solid 3px | 5.92 / 7.57 / 7.57 | yes |
| all claims rejected | 14 | yes | solid 3px | 5.92 / 7.57 / 7.57 | yes |
| flag off | 8 | yes | solid 3px | 5.92 / 7.57 / 7.57 | yes |

The ring is `rgb(13, 107, 87)` (`--ring`, light) and `rgb(92, 192, 164)` (dark). WCAG 1.4.11
asks 3:1 for a focus indicator. The lowest measured is 5.92:1.

### Focus management

| Moment | happy-dom | Real Chrome |
| --- | --- | --- |
| Route changes to `#/assist` | focus on the new `<h1>` "Assisted mode" | not measured in Chrome |
| A clarification question arrives | focus on its heading | focus on "Donna needs an answer from you" |
| The question is answered and its panel goes | focus on "What Donna has done" | focus on `H2` "What Donna has done" |
| The result arrives | focus stays where it was; nothing in the result takes it | focus stays on "What Donna has done"; the status line (`role="status"`) reads "Finished: 2 statements checked and confirmed…" |
| Focus held elsewhere (on "Go to the step-by-step tool") while a check finishes | focus stays on that link | not measured in Chrome |

### Text contrast, measured

Every visible element with its own text, in every state, in each theme. The text colour
and the backdrop are Chrome's computed values. The backdrop is made by compositing each
ancestor's `background-color` until one is opaque. Opacity is included, and so is the
translucent top bar. The table lists each distinct pair and the **lowest** ratio measured
for it. "Elements" counts the text elements across all six states.

**Light (bare `:root`)**

| Text | Backdrop | Lowest ratio | Elements | Where |
| --- | --- | --- | --- | --- |
| `#586a62` | `#f3f6f4` | 5.28:1 | 8 | muted text on the page, e.g. the intro under the h1 |
| `#586a62` | `#fdfdfd` | 5.66:1 | 12 | muted nav text in the translucent top bar |
| `#586a62` | `#ffffff` | 5.74:1 | 37 | muted text in a card |
| `#ffffff` | `#0d6b57` | 6.44:1 | 11 | primary buttons |
| `#15211d` | `#fbf0da` | 14.66:1 | 24 | disclaimer and "Sample data" banner |
| `#15211d` | `#f3f6f4` | 15.23:1 | 140 | body text and headings on the page and in step rows |
| `#15211d` | `#fdfdfd` | 16.32:1 | 6 | top bar |
| `#15211d` | `#ffffff` | 16.57:1 | 64 | text in a card |
| `#92bcb3` | `#0d6b57` | 3.10:1 | 1 | **disabled** "A check is running" button (see below) |

**Dark, OS setting (`prefers-color-scheme: dark`) and forced (`:root[data-theme='dark']`).**
Both states measured the same pairs at the same ratios.

| Text | Backdrop | Lowest ratio | Elements (OS / forced) | Where |
| --- | --- | --- | --- | --- |
| `#9db0a7` | `#16201c` | 7.31:1 | 37 / 37 | muted text in a card |
| `#9db0a7` | `#151e1a` | 7.46:1 | 12 / 12 | muted nav text in the top bar |
| `#16201c` | `#5cc0a4` | 7.57:1 | 12 / 11 | primary buttons |
| `#9db0a7` | `#0e1512` | 8.10:1 | 8 / 8 | muted text on the page |
| `#e8efea` | `#2e2413` | 13.03:1 | 24 / 24 | disclaimer and "Sample data" banner |
| `#e8efea` | `#16201c` | 14.28:1 | 64 / 64 | text in a card |
| `#e8efea` | `#151e1a` | 14.58:1 | 6 / 6 | top bar |
| `#e8efea` | `#0e1512` | 15.83:1 | 140 / 140 | body text and headings on the page |
| `#366859` | `#5cc0a4` | 2.90:1 | 1 / 1 | **disabled** "A check is running" button |

Every enabled text pair measured at least **5.28:1** in light and **7.31:1** in dark, above
4.5:1. The one pair below 4.5:1 is the **disabled** start button while a check runs.
WCAG 1.4.3 exempts text in an inactive control, so this is not a failure. The same fact,
that a check is running, is also in the status line at full contrast. It is recorded here
because it was measured.

### Form-field borders (WCAG 1.4.11): a defect found and fixed

A text field or a select has a border, and that border is the only thing showing where to
type. WCAG 1.4.11 asks 3:1 against the surroundings. The fields were measured in Chrome
before and after the change:

| Field | Before (`border-lines`) light / dark | After (`border-muted`) light / dark |
| --- | --- | --- |
| Parcel ID | `#dde5e0` on `#ffffff` **1.28:1** / `#2a3a34` on `#16201c` **1.39:1** | `#586a62` on `#ffffff` **5.74:1** / `#9db0a7` on `#16201c` **7.31:1** |
| Fiscal year on your tax bill | 1.28:1 / 1.39:1 | 5.74:1 / 7.31:1 |

The same class change was made to the fiscal-year select and the date input in
`QuestionPanel`. The run's question was the runtime's "Is this your property?" (Yes / No
buttons), so those two controls were **not** measured on screen. They use the same tokens
on the same card.

**Not fixed, outside this lane:** the manual tool's fields (`src/consoles/`) use
`border-lines` on `bg-paper`. Worked out from the token values, not measured, that border
is about 1.2 to 1.3:1. `src/consoles/` is outside workstream B's files. It needs its own change.

### Reduced motion

Computed styles of every element and its `::before`/`::after`, with Chrome emulating
`prefers-reduced-motion`. "Moving" means an animation or transition longer than 1ms.

| State | Moving, no preference | Moving, `reduce` |
| --- | --- | --- |
| consent gate | 9 | 0 |
| intake | 9 | 0 |
| mid-investigation | 13 | 0 |
| result | 16 | 0 |
| all claims rejected | 14 | 0 |
| flag off | 7 | 0 |

The extra elements in the later states are the step-list rows (`.step-item`, 200ms
transition) and the spinner.

### Theme states

The computed tokens, read in Chrome, in every state:

| Token | bare `:root` | `prefers-color-scheme: dark` | `:root[data-theme='dark']` |
| --- | --- | --- | --- |
| `--paper` | `#f3f6f4` | `#0e1512` | `#0e1512` |
| `--surface` | `#ffffff` | `#16201c` | `#16201c` |
| `--ink` | `#15211d` | `#e8efea` | `#e8efea` |
| `--muted` | `#586a62` | `#9db0a7` | `#9db0a7` |
| `--ring` | `#0d6b57` | `#5cc0a4` | `#5cc0a4` |

`accessibility.test.tsx` › stylesheet also checks the CSS text. The two dark blocks define
identical tokens, and the light block defines the same token names.

## What these checks do not cover

- **No screen reader.** Whether the live regions are spoken, and in what order, was not
  heard. Two cautions follow from the markup. The step list's and the result's
  `aria-live` wrappers are created along with their first content, and some screen readers
  do not announce a region the moment it appears. The `role="status"` line in "What Donna
  has done" is on the page from the start, and it states every state change in a sentence
  ("Working…", "Waiting for you…", "Finished…", "Ended…", "Stopped…"). The tests rely on
  that line for announcement, and say so.
- **The backdrop measure ignores decoration.** `.ambient-edge` is a fixed, translucent,
  aria-hidden inset glow at the edge of the viewport. Box shadows are left out too. Near
  the edge of the screen, the real backdrop is slightly tinted.
- **Touch target size (2.5.5)** is AAA and was not measured.
- **Windows High Contrast / forced colours** was not tested.
- **The manual tool** was not re-measured in Chrome in this phase. Its happy-dom checks
  are in `src/__tests__/accessibility.test.tsx`.

## Defects found and fixed in this phase

1. **Focus was lost after answering a question.** Answering removed the question panel,
   and Chrome put focus on `<body>`, so a keyboard user had to start again from the top
   (WCAG 2.4.3). Now, when the panel goes and focus has fallen to the page, focus moves
   to the "What Donna has done" heading. Focus that is anywhere else is not moved, and a
   result never takes focus. The test fails without the fix
   (`expected <body> to be <h2 id="assist-progress-h">`).
2. **Form-field borders were 1.28:1 (light) and 1.39:1 (dark)** (WCAG 1.4.11). They now
   measure 5.74:1 and 7.31:1.

## Re-running

```
node src/__tests__/browser/assist-chrome.mjs out.json   # real Chrome, ~1 minute
npx vitest run src/agent-ui/__tests__/a11y-assist.test.tsx src/agent-ui/__tests__/a11y-assist-off.test.tsx src/agent-ui/__tests__/a11y.test.tsx src/__tests__/accessibility.test.tsx
```

`CHROME=/path/to/chrome` overrides where Chrome is looked for. The JSON keeps every
measured element, focus stop and pair. These tables were written from it.
