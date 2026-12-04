# Assisted-mode interface: limitations

What the assisted-mode interface (`src/agent-ui`, `#/assist`) has been run against,
what only the mock exercises, and what nobody has tested. Read with §6 of
`docs/AGENT_UI_DESIGN.md`, which describes the integration itself.

## Assisted mode is a synthetic demonstration

- **Synthetic only, by server enforcement.** The agent server's provider refuses any
  case or evidence whose dataset is not a `synthetic-fixture`, and refuses a case with
  no dataset, since nothing proves it synthetic. The interface does not rely on this:
  it shows a "Sample data" banner whenever evidence carries the `synthetic-data`
  limitation. Assisted mode does not look at real City of Boston records.
- **No external provider calls.** `npm run dev:agent:demo` starts an offline
  runtime (`server/main.ts --synthetic-demo`) that refuses to start without that flag
  and has no live-provider option. No model is called.
- **Off in production.** Assisted mode is on only when the build sets
  `VITE_ASSIST_ENABLED=true`, which only `.env.development` does. A production build
  has no assisted-mode network code (checked by grepping `dist`, see below).

## What runs against the real runtime

| What | How it was exercised |
| --- | --- |
| A complete investigation: started, two questions answered, four tools, evidence, verification, `verified-result` | live, through `httpTransport` and the reducer, against `npm run dev:agent:demo` on 2026-12-04, for parcels `9900010101` (20 events) and `9900020101` (20 events, two tools with insufficient evidence) |
| `investigation-failed` for a parcel the demo dataset does not hold (`9900099999`) | live, same run (5 events) |
| The same complete investigation, in CI | `__tests__/real-runtime.test.tsx` replays the committed capture `__tests__/real-runtime-capture.json`, recorded from the runtime and not edited, byte for byte through a fake fetch. It checks every request the client sends equals the one the runtime received, at the transport level and through the page |
| 405 with `Allow: POST`, 415 for a non-JSON request, 204 for a cancel | probed live with `curl`; the client's handling is tested with responses of the same shape |
| The three published claim types rendering | earlier phases (B-04, B-03), live |

Each CI test runs on a recording or a fake fetch. **No test opens a socket**, and
CI never starts either server.

## What only the mock exercises

The real runtime does not produce these on demand, so they are tested only against
the mock's behaviour (`scripts/dev-agent-mock.mjs`, reproduced as a fake fetch in
`__tests__/support/mockServer.ts` over the same shared fixtures):

`malformed`, `version-mismatch`, `sequence-gap`, `oversized`, `hang`,
`server-error`, `rejection`, `tool-failure`, `clarification` (a `choose-parcel`
question; the runtime asks `confirm-parcel` and `confirm-fiscal-year`),
`not-found`, `insufficient-sales`, `unresolved-year`.

In particular, these behaviours have never been seen from the real runtime:

- **All claims rejected.** The runtime has never ended a stream with a
  `partial-result` that withholds every claim. The interface's handling of it (ended,
  with nothing confirmed, §6.6 of the design) is tested against the mock's
  composition only. If the runtime ever expresses this case differently, for example
  with a terminal event the contract does not have today, this handling has to
  follow.
- **A partial result with some claims shown.** Worded and unit-tested, never received
  from either server over the wire.
- **A 500, a 503, a 504 or a 429 from the runtime.** The client maps each through
  the `ErrorCode` vocabulary; only the mock's 500 has been sent to it.
- **Silence.** The 30-second inactivity timeout is tested with a shortened timer
  against a fake stream that never ends.

## What is not tested

- **A real browser against a real server, in CI.** The page tests run in happy-dom.
  React there does not apply a state update made outside `act()`, so the page tests
  let each fake network step settle inside `act()`. A browser has no such rule; the
  live runs above used the transport and reducer in Node, not the page in a browser.
- **The dev proxy failing.** With `npm run dev` up and nothing on port 5174, the
  Vite proxy's own error reply reaches the client as a non-2xx with no
  `ApiErrorResponse` body: a `server-error` with no detail. Not covered by a test.
- **A stream the handler destroys part-way** (an invalid event or an exception on
  the server). The client reports `connection-failed`; tested only as a body that
  breaks off in a fake fetch.
- **Cancel round trip.** The client sends `cancel-investigation` best effort and
  ignores the reply; the runtime's 204 for it was seen with `curl`, not through the
  page.
- **Address search.** The intake takes a parcel id only.
- **Load, concurrency and slow networks.** None.

## How the acceptance checks were run

- **Production build, flag off.** `npm run build`, then `grep -rlF` over `dist` for
  `application/x-ndjson`, `/api/agent`, `start-investigation`,
  `answer-clarification`, `cancel-investigation`, `VITE_AGENT_API_URL`,
  `credentials:"omit"`, `Start the check`, `I agree`, `went quiet`: zero files each,
  and no `AssistBody` chunk. With `VITE_ASSIST_ENABLED=true` the same grep finds
  them in an `AssistBody` chunk, so the check is not vacuous.
- **Manual mode with both servers stopped.** Nothing listening on 5174; the
  production build served by `vite preview`, driven in headless Chrome over the
  DevTools protocol: all eight consoles render, an address search returns its record
  and fiscal year, and no request goes to port 5174 or `/api/agent`. The only other
  hosts contacted were the web fonts and `data.boston.gov`. `#/assist` says assisted
  mode is not available, with the disclaimer and the way back.
