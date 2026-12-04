# Agent provider and HTTP backend (A-06)

The model provider and the `POST /api/agent` transport behind the frontend's
assisted mode. The seam with A-07 is `server/agent/interfaces.ts`
(`docs/AGENT_RUNTIME_INTERFACE.md`); nothing here imports A-07 or A-08.

| Module | Holds |
| --- | --- |
| `server/provider/config.ts` | environment configuration, validated before any paid call |
| `server/provider/pricing.ts` | versioned pricing tables, integer-microdollar cost and maximum cost |
| `server/provider/accounting.ts` | `SessionAccount`: atomic reservations and settlement |
| `server/provider/schemas.ts` | tools offered to the model, derived from contract 0.2 |
| `server/provider/normalize.ts` | raw response → `ModelDecision`, or refusal |
| `server/provider/prompt.ts` | `ModelRequest` → API messages, append-only transcript |
| `server/provider/privacy.ts` | the synthetic-demo boundary |
| `server/provider/transport.ts` | the only code that calls the Anthropic SDK |
| `server/provider/factory.ts` | `createProviderFactory`: `ProviderFactory` for A-07 |
| `server/http/handler.ts` | `createAgentHttpHandler`: the request listener |
| `server/http/server.ts` | `startAgentServer`: binds 127.0.0.1:5174 by default |

## Integration entry point

The later `server/bootstrap.ts` composes the pieces; A-06 supplies two factories.

```ts
import { anthropicTransport, budgetFromConfig, createProviderFactory, loadApiKey, loadProviderConfig } from './provider'
import { startAgentServer } from './http'

const config = loadProviderConfig(process.env)          // throws ProviderConfigurationError if incomplete
const providers = createProviderFactory({ config, transport: anthropicTransport({ apiKey: loadApiKey(process.env) }) })
const handler = createInvestigationHandler({            // A-07
  registry, providers, deterministicVerifier, publication,
  budget: budgetFromConfig(config), mode: 'synthetic-demo',
})
await startAgentServer({ handler })                     // 127.0.0.1:5174, where Vite proxies /api
```

The frontend's mock (`npm run dev:agent`) also listens on 5174: run one or the other.

## Environment

All variables are read on the server only. Every one is required except the effort level.

| Variable | Meaning |
| --- | --- |
| `ANTHROPIC_API_KEY` | API key; read only by `loadApiKey`, never stored in `ProviderConfig` |
| `DONNA_AGENT_GENERATION_MODEL` | model for tool and claim proposals, e.g. `claude-opus-5-5` |
| `DONNA_AGENT_CRITIC_MODEL` | model for the C-03 semantic review, e.g. `claude-opus-5-5` |
| `DONNA_AGENT_PRICING_VERSION` | a table in `PRICING_TABLES`, e.g. `anthropic-2026-11-03`; both models must be priced in it |
| `DONNA_AGENT_SESSION_MAX_USD_MICROS` | largest per-session budget, in USD microdollars ($1 = 1,000,000) |
| `DONNA_AGENT_MAX_INPUT_TOKENS` | largest per-call input bound |
| `DONNA_AGENT_MAX_OUTPUT_TOKENS` | largest per-call `max_tokens` (at most 128,000) |
| `DONNA_AGENT_EFFORT` | `low` (default), `medium` or `high` |

Missing, padded or invalid values throw `ProviderConfigurationError` naming the
variable, never its value. A `VITE_`-prefixed variable that looks like a key or
secret is refused, because Vite would bundle it into the browser. No browser
code imports the SDK, the provider or anything under `server/` (checked by
`boundary.test.ts`). The manual browser workflow is unchanged.

## Provider

**One request per call.** The SDK's retries are off (`maxRetries: 0`), there is
no fallback model, and no streaming is needed server-side. Each call is aborted
by the caller's signal or the shorter of `CallControl.timeoutMs` and 20 seconds;
the critic combines A-07's run signal with C-03's review signal. A late answer
is ignored.

**Generation.** The model is offered Donna's eleven tools, whose names and
argument schemas come from the options of `ToolCallRequest`, plus three control
tools: `submit_claims` (claims as `Claim` without `claimId`),
`request_clarification` (a `QuestionKind` only) and `stop_investigation`.
`tool_choice` is `auto`; adaptive thinking is on; effort is configured. A
response becomes a `ModelDecision` only if it stopped for tool use and holds
either 1–12 Donna tool calls with contract-valid arguments, or exactly one
control call. A claim carrying a `claimId`, any envelope field, any unknown
field, a duplicate or malformed `callRef`, text-only or truncated output is
`invalid-response`; a refusal is `unavailable`. `callRef` is the model's
`tool_use` id: unique in its response, 1–64 of `[A-Za-z0-9_-]`. Schemas are
sent without `strict`, because constrained decoding is not guaranteed to support
every contract pattern (the address pattern uses Unicode property escapes);
validation here is what counts.

**Transcript.** Requests are append-only. An earlier assistant turn is replayed
exactly as the API returned it (thinking included) when this provider produced
it; otherwise it is rebuilt from the decision. Earlier context blocks are
replayed byte for byte, and the newest user turn carries a fresh case snapshot,
listing evidence already sent by id. A tool call without a result gets an error
result; a control call gets `Recorded.`.

**Critic.** `critic(control)` returns a C-03 `CriticProvider` whose `version` is
`a06-<critic model>` and whose `review` is an `async` function, so it always
returns a same-realm native Promise. It sends `PROVIDER_INSTRUCTIONS` and
`renderRequest` output, asks for structured JSON output, and returns the parsed
JSON for C-03 to validate. Any failure rejects with `ProviderFailure` (a code
only), which C-03 turns into `unavailable`.

**Failures.** `ModelOutcome` failures carry only `aborted`, `timeout`,
`budget-exceeded`, `unavailable` or `invalid-response`. Prompts, responses,
SDK errors and keys are never logged, returned or attached.

## Budgets

- Integer USD microdollars throughout; rates are microdollars per million
  tokens, and costs round up.
- **Reserve before dispatch.** The input is bounded by the request's serialized
  UTF-8 size plus 4,096 tokens for the API's framing (a token is at least one
  byte). A request over the session's per-call input limit is refused. The
  reservation is that bound at the dearest input rate (cache writes, priced at
  2× input) plus `max_tokens` at the output rate.
- **Atomic.** Check and hold happen synchronously, so concurrent calls cannot
  pass together. Outstanding holds count against the ceiling.
- **Settle.** Reported usage is charged per category, each token once (cache
  reads and writes are separate from `input_tokens`). Unknown usage (aborted,
  timed out, failed, unreadable) keeps the whole reservation and sets
  `usageIncomplete`. Cancellation is not a refund.
- **One account per session id** for the life of the process, shared by
  generation and review in every investigation and resume. Reopening never
  resets spend or raises the authorization; call limits may only tighten.
  `openSession` refuses a mode other than `synthetic-demo`, an authorization
  above `DONNA_AGENT_SESSION_MAX_USD_MICROS`, or call limits above the
  configured ones.

## Synthetic-demo boundary

Checked on what is about to be sent, before reservation (a refusal costs nothing):

- the case's `dataset` must be a `synthetic-fixture`; a case with no dataset
  yet is refused, so A-07 must look the parcel up before the first model call;
- any `local-extract` or `analyze-boston-ckan` dataset reference anywhere in
  the case or the evidence refuses the call;
- the transcript gets the same policy: every earlier tool result must be a
  contract-valid result of this session and investigation, and a real dataset
  reference in any earlier decision, replayed turn or tool result refuses the
  call. The current case's label never vouches for history;
- homeowner free text (`ModelMessage` with role `user`) is refused outright:
  it can carry a name, address or phone number whatever the parcel is;
- the critic reviews only parcels a generation call in the same investigation
  proved synthetic, and a real dataset reference anywhere in a review request
  (claim, evidence or context) refuses it.

## HTTP transport

`POST /api/agent`, as `ui/agent-transport` expects:

| Case | Response |
| --- | --- |
| another path / method / content type | 404 / 405 (`Allow: POST`) / 415, `ApiErrorResponse` |
| body over 16 KiB (declared or streamed) | 413 `payload-too-large`; the handler is not called |
| invalid UTF-8 or JSON, schema, version | 400 with the parse code; `investigationId: null` |
| handler `error` | its `ApiErrorResponse`; status by code (400, 409 `tool-not-permitted`, 413, 429, 500, 503, 504) |
| handler `cancel-ack` | 204, no body (only for `cancel-investigation`) |
| handler `stream` | 200 `application/x-ndjson`, `Cache-Control: no-store`, then `run(sink)` once |
| handler throws or returns nonsense | 500 `internal-error`, retryable, nothing of the exception |

Each `sink.emit` validates one `AgentEvent`, refuses a line over 512 KiB, writes
it with a newline and waits for `drain`. The transport never creates, reorders
or renumbers events and never appends an error to a stream. A response is
destroyed, so the client sees an incomplete stream rather than a clean end, when
an event is invalid or follows a terminal event, `run` throws, or the completion
does not match the last event (`terminal` needs a terminal event,
`clarification` needs `clarification-required`, `disconnected` is never clean).
A dropped connection at any point aborts the handler's signal, and later emits
throw. Nothing is logged.

## Not done here

A-07 (state, sessions, ids, sequences, the loop) and A-08 (publication) are not
implemented, and no permissive gate exists. There is no live-provider test:
every permanent test uses a scripted transport or a fake `fetch`.
