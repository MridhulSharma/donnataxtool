/**
 * scripts/dev-agent-mock.mjs, as a fetch function: the failure-injection
 * harness, without a socket.
 *
 * The mock is a standalone Node server and cannot be imported, so this file
 * reproduces it: the same shared fixtures, read raw as the mock reads them,
 * composed scenario by scenario exactly as the mock composes them, and the
 * same HTTP behaviour (405 with Allow, 204 for a cancel, 409 for an answer
 * with nothing to answer, 500 with an ApiErrorResponse, headers then silence
 * for a hang). If the mock changes, change this with it; the scenario table
 * in docs/AGENT_UI_DESIGN.md lists both.
 *
 * Every response is built in memory. Nothing here opens a connection.
 */
import f12b from '../../../../shared/fixtures/f12b-verification-rejection.json'
import f13 from '../../../../shared/fixtures/f13-clarification-event.json'
import f14 from '../../../../shared/fixtures/f14-verified-result-event.json'
import f15 from '../../../../shared/fixtures/f15-tool-failure-stream.json'
import f16 from '../../../../shared/fixtures/f16-full-stream-above-range.json'
import f17a from '../../../../shared/fixtures/f17a-not-found-verified-result.json'
import f18 from '../../../../shared/fixtures/f18-insufficient-sales-verified-result.json'
import f19c from '../../../../shared/fixtures/f19c-year-search-unresolved-verified-result.json'

/** shared/contracts LIMITS.messageBytes, as the mock spells it. */
const MESSAGE_BYTES = 512 * 1024

type Raw = Record<string, unknown>
interface Plan {
  first?: string[]
  afterAnswer?: string[]
  hang?: boolean
  status?: number
}

const clone = <T>(value: T): T => structuredClone(value)
const full = (): Raw[] => clone(f16.data) as Raw[]
const lines = (events: Raw[]) => events.map((e) => JSON.stringify(e))
const resequence = (events: Raw[], from = 0) => events.map((e, i) => ({ ...e, sequence: from + i }))

function singleResult(result: Raw): Plan {
  const [start, , , , , , , verifying] = full()
  const claims = result.claims as unknown[]
  return { first: lines(resequence([start, { ...verifying, claimCount: claims.length }, clone(result)])) }
}

export const SCENARIOS = {
  'above-range': (): Plan => ({ first: lines(full()) }),
  'tool-failure': (): Plan => ({ first: lines(clone(f15.data) as Raw[]) }),
  clarification: (): Plan => {
    const [start, toolStarted] = full()
    const first = resequence([start, toolStarted, clone(f13.data) as Raw])
    return { first: lines(first), afterAnswer: lines(resequence([clone(f14.data) as Raw], first.length)) }
  },
  'not-found': () => singleResult(f17a.data as Raw),
  'insufficient-sales': () => singleResult(f18.data as Raw),
  'unresolved-year': () => singleResult(f19c.data as Raw),
  rejection: (): Plan => {
    const events = full().slice(0, 7)
    const base = events[6]
    const withheld = f12b.data.claimIds.length
    return {
      first: lines([
        ...events,
        { ...base, eventId: 'evt_mock_verify', sequence: 7, emittedAt: '2026-12-02T15:10:07-05:00', type: 'verification-started', claimCount: withheld, evidence: undefined },
        { ...base, eventId: 'evt_mock_partial', sequence: 8, emittedAt: '2026-12-02T15:10:08-05:00', type: 'partial-result', claims: [], evidence: [], verification: null, incomplete: { reasons: ['claims-withheld'], withheldClaimCount: withheld } },
      ]),
    }
  },
  malformed: (): Plan => {
    const out = lines(full())
    out.splice(3, 1, '{"contractVersion":"0.2","type":"evidence-coll')
    return { first: out }
  },
  'version-mismatch': (): Plan => {
    const events = full()
    events[1] = { ...events[1], contractVersion: '0.1' }
    return { first: lines(events) }
  },
  'sequence-gap': (): Plan => {
    const events = full()
    events.splice(2, 1)
    return { first: lines(events) }
  },
  oversized: (): Plan => {
    const events = full()
    const padded = JSON.stringify({ ...events[1], padding: 'x'.repeat(MESSAGE_BYTES) })
    return { first: [JSON.stringify(events[0]), padded, ...lines(events.slice(2))] }
  },
  hang: (): Plan => ({ first: [], hang: true }),
  'server-error': (): Plan => ({ status: 500 }),
} satisfies Record<string, () => Plan>

export type ScenarioName = keyof typeof SCENARIOS

/** The f12b claims the verifier rejected: the rejection scenario must never show them. */
export const REJECTED_CLAIM_IDS: readonly string[] = f12b.data.claimIds

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const apiError = (status: number, code: string, retryable = false, headers: Record<string, string> = {}) =>
  json(status, { contractVersion: '0.2', type: 'error', investigationId: null, error: { code, retryable } }, headers)

/** An NDJSON body that yields each line in its own chunk, then closes, or (hang) stays open until aborted. */
function ndjson(out: readonly string[], signal: AbortSignal | null | undefined, hang = false): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const l of out) controller.enqueue(encoder.encode(`${l}\n`))
      if (!hang) return controller.close()
      signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } })
}

export interface MockFetch {
  fetch: typeof fetch
  /** Every request body the client sent, parsed, in order. */
  requests: Raw[]
}

/** A fetch that answers as the mock would for the given scenario. */
export function mockFetch(name: ScenarioName): MockFetch {
  const requests: Raw[] = []
  const fake = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    if ((init?.method ?? 'GET') !== 'POST') return apiError(405, 'invalid-schema', false, { Allow: 'POST' })
    const body = JSON.parse(String(init?.body)) as Raw
    requests.push(body)
    const plan = SCENARIOS[name]()
    if (body.type === 'cancel-investigation') return new Response(null, { status: 204 })
    if (plan.status === 500) return apiError(500, 'internal-error', true)
    if (body.type === 'answer-clarification') {
      if (!plan.afterAnswer) return apiError(409, 'invalid-schema')
      return ndjson(plan.afterAnswer, init?.signal)
    }
    return ndjson(plan.first ?? [], init?.signal, plan.hang)
  }) as typeof globalThis.fetch
  return { fetch: fake, requests }
}
