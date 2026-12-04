# Local synthetic live-model demonstration

`npm run dev:agent:demo` remains offline and reads no key. `npm run dev:agent:live`
is explicitly live: it uses the same registry, investigation loop, verifiers and
publication coordinator. Production mode is refused and only loopback is bound.
Real records and homeowner prose remain prohibited. Public assisted mode stays off.

## Quick start

```sh
DONNA_OPENROUTER_ENV_FILE="$HOME/live-tracker/.env" npm run dev:agent:openrouter
# Separate terminal: npm run dev
```

The command explicitly selects OpenRouter and supplies the conservative configuration
below; existing generation/critic overrides remain independent. The credential path
is explicit and contains no key. No file is copied. A conflicting provider is refused.

## Configuration

Use Node >=22.5 and `npm ci`. These are server-only variables, never `VITE_` secrets:

```sh
export NODE_ENV=development
export DONNA_AGENT_PROVIDER=openrouter
export DONNA_AGENT_GENERATION_MODEL=anthropic/claude-sonnet-5.5
export DONNA_AGENT_CRITIC_MODEL=anthropic/claude-sonnet-5.5
export DONNA_AGENT_PRICING_VERSION=openrouter-2026-12-04
export DONNA_AGENT_SESSION_MAX_USD_MICROS=1000000
export DONNA_AGENT_MAX_INPUT_TOKENS=60000
export DONNA_AGENT_MAX_OUTPUT_TOKENS=4000
export DONNA_AGENT_EFFORT=low
# Explicit path to an existing ignored file; parsed as data, never sourced or modified:
export DONNA_OPENROUTER_ENV_FILE="$HOME/live-tracker/.env"
npm run dev:agent:live
# Separate terminal: npm run dev
```

Alternatively provide `OPENROUTER_API_KEY` through a secret-safe environment prompt.
No credential is copied into Donna. The server never logs it. Direct Anthropic
remains supported: explicitly choose `DONNA_AGENT_PROVIDER=anthropic`, direct model
IDs `claude-sonnet-5-5` or `claude-opus-5-5`, pricing version
`anthropic-2026-11-03`, and `ANTHROPIC_API_KEY`. There is no provider/model fallback.
The direct API reports tokens; cost is computed from the pinned rates. OpenRouter
reports actual billed cost, and its free catalogue/pricing is checked at startup.

The live demo's trusted task is sales analysis with one explained assessed-value
claim so both C-02 and C-03 run. It is fixed application intent, not homeowner prose.
The model still chooses calls and proposes claims; no expected answers are injected.
Generation and critic models remain independently configurable.

Frontend: http://127.0.0.1:5173/donnataxtool/#/assist. Accept its existing consent,
use FY2027 and sample parcels 9900010101 (above range), 9900010102 (within range),
9900020101 (insufficient sales). Confirm parcel and year. The Vite proxy targets
5174: stop the other mock/demo owner before starting this server. Optional
`DONNA_AGENT_PORT` changes only the backend listener; the proxy must then match.
Do not set an API URL on the public static Pages build for this local demo.

## Accounting and compatibility

OpenRouter uses the Anthropic SDK against https://openrouter.ai/api/v1/messages
with bearer authentication. Tools/results/thinking/structured critic output retain
Anthropic format. Routing is pinned to Anthropic with `allow_fallbacks=false` and
`require_parameters=true`. SDK retries are disabled. Current model IDs, tool and
structured-output support, and prices are verified against the public catalogue.

Generation and semantic review share the existing session account. The local live
mode caps sessions at $1; OpenRouter additionally caps transport-wide reservations
at $5 per process. With Sonnet, 60,000 maximum input and 4,000 output tokens reserve
at most $0.28 per call, using the dearest cache-write input rate. Actual serialized
input bounds determine the usually smaller reservation. Limits, cancellation and
20-second call/120-second active investigation deadlines remain unchanged.

OpenRouter usage must include valid token counts and `usage.cost`; reported cost
is rounded up to microdollars for application settlement. Failures/unknown usage
remain conservatively charged. Any provider error, cancellation, missing cost,
unexpected model identity or reservation overrun stops subsequent dispatch on that
transport. No automatic retry. At-most-once publication remains application-owned.

Sanitized per-call model IDs, tokens, billed cost, latency, status and reservation
are appended to `DONNA_AGENT_USAGE_LOG` (default `/private/tmp/donna-agent-usage.jsonl`).
No prompts, model prose, headers or credentials are recorded. File mode is 0600 for
new logs. OpenRouter billing metadata, not this file alone, establishes actual spend.

## Explicitly authorized three-case evaluation

Only after approval of the $5 batch ceiling:

```sh
npm run eval:agent:live -- --approve-batch-usd=5 --batch-dir /private/tmp/donna-openrouter-live-batch
```

This starts an ephemeral loopback HTTP server, exercises exactly the three sample
parcels, confirms parcel/year, requires sales conclusions plus actual semantic pass
and authorized publication, and closes the server. External model transport is real.
It records every paid call before dispatch and every completed/failed investigation.
The original key-usage baseline and all attempt records persist across targeted
corrections. Reuse the SAME directory: do not reset the baseline to retry failures.
Unknown cost or an incomplete call journal requires manual reconciliation; never
remove it to manufacture a clean run. No assessment/valuation experiments are run.

Before/after key metadata is read with GET /api/v1/key; no key limit is modified.
Reported key spending and conservatively rounded call charges both constrain the
remaining batch authorization. Stop on any investigation failure to diagnose it;
do not retry automatically. No real-homeowner transmission or public deployment is
approved by this procedure. A key's $50 allowance does not enlarge this $5 batch.

Official references: https://openrouter.ai/docs/api/api-reference/anthropic-messages/create-messages
and https://openrouter.ai/api/v1/models?supported_parameters=tools.

## Validation status

Offline SDK-boundary and composed-runtime tests cover tool/results, structured
critic output, malformed data, actual billed-cost settlement, routing, cancellation,
provider errors, budget exhaustion, persistent batch authorization and privacy.
Live results must be recorded separately; offline passes are not live acceptance.

## Accepted live smoke

See AGENT_LIVE_RESULTS.md for the actual paid results, all failed attempts, tokens,
cost reconciliation and final validation. No further paid tests are needed to start
the local demonstration. Future use still consumes credits; the live command is not
the offline demo command.
