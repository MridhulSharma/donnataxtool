#!/usr/bin/env node
/**
 * A development-only stand-in for the agent backend. Serves SYNTHETIC data
 * only, from shared/fixtures, over the same wire format the real backend will
 * use: POST a ClientRequest as JSON, receive AgentEvents as NDJSON.
 *
 *   npm run dev:agent        # this server, on 127.0.0.1:5174
 *   npm run dev              # Vite, which proxies /api to it
 *
 * Choose a scenario with ?scenario=<name> on the request URL (for the app, set
 * VITE_AGENT_API_URL=/api/agent?scenario=<name>). Scenarios are listed below.
 *
 * Dependency-free: node:http, node:fs and node:path only. It reads the fixture
 * JSON at startup and never imports TypeScript, so it cannot drift into the
 * app's module graph. It checks request bodies structurally only; the real
 * validation lives in shared/contracts and the browser re-validates every
 * event it receives.
 *
 * Some scenarios compose a stream from single-event fixtures. Composing
 * changes only `sequence` (renumbered from 0) and, where an event is
 * synthesised, adds new ids; every other field is the fixture's own.
 */
import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = '127.0.0.1'
const PORT = Number(process.env.AGENT_MOCK_PORT ?? 5174)
const LINE_DELAY_MS = Number(process.env.AGENT_MOCK_DELAY_MS ?? 400)
/** shared/contracts LIMITS.messageBytes and clientRequestBytes. */
const MESSAGE_BYTES = 512 * 1024
const CLIENT_REQUEST_BYTES = 16 * 1024
const REQUEST_TYPES = new Set(['start-investigation', 'answer-clarification', 'cancel-investigation'])

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'fixtures')
const fixtures = new Map()
for (const name of readdirSync(root)) {
  if (!name.endsWith('.json')) continue
  const file = JSON.parse(readFileSync(join(root, name), 'utf8'))
  fixtures.set(file.fixture.id, file.data)
}

const fixture = (id) => {
  if (!fixtures.has(id)) throw new Error(`fixture ${id} is missing`)
  return structuredClone(fixtures.get(id))
}
const resequence = (events, from = 0) => events.map((e, i) => ({ ...e, sequence: from + i }))

/* ------------------------------------------------------------------ *
 * Scenarios. Each returns { first, afterAnswer? } as arrays of lines.
 * ------------------------------------------------------------------ */

const full = () => fixture('f16-full-stream-above-range')
const lines = (events) => events.map((e) => JSON.stringify(e))

/** started, verification-started, then a single verified-result fixture. */
function singleResult(id) {
  const [start, , , , , , , verifying] = full()
  const result = fixture(id)
  return { first: lines(resequence([start, { ...verifying, claimCount: result.claims.length }, result])) }
}

const SCENARIOS = {
  'above-range': () => ({ first: lines(full()) }),
  'tool-failure': () => ({ first: lines(fixture('f15-tool-failure-stream')) }),
  clarification: () => {
    const [start, toolStarted] = full()
    const question = fixture('f13-clarification-event')
    const first = resequence([start, toolStarted, question])
    return { first: lines(first), afterAnswer: lines(resequence([fixture('f14-verified-result-event')], first.length)) }
  },
  'not-found': () => singleResult('f17a-not-found-verified-result'),
  'insufficient-sales': () => singleResult('f18-insufficient-sales-verified-result'),
  'unresolved-year': () => singleResult('f19c-year-search-unresolved-verified-result'),
  /**
   * The verifier rejects every claim (f12b), so none can be published. The
   * contract has no event that carries a rejection, and no terminal event for
   * "everything was withheld": the stream ends with a partial-result that
   * withholds all of them, and the response closes.
   */
  rejection: () => {
    const events = full().slice(0, 7)
    const rejection = fixture('f12b-verification-rejection')
    const base = events[6]
    const withheld = rejection.claimIds.length
    return {
      first: lines([
        ...events,
        { ...base, eventId: 'evt_mock_verify', sequence: 7, emittedAt: '2026-12-02T15:10:07-05:00', type: 'verification-started', claimCount: withheld, evidence: undefined },
        { ...base, eventId: 'evt_mock_partial', sequence: 8, emittedAt: '2026-12-02T15:10:08-05:00', type: 'partial-result', claims: [], evidence: [], verification: null, incomplete: { reasons: ['claims-withheld'], withheldClaimCount: withheld } },
      ]),
    }
  },
  malformed: () => {
    const out = lines(full())
    out.splice(3, 1, '{"contractVersion":"0.2","type":"evidence-coll')
    return { first: out }
  },
  'version-mismatch': () => {
    const events = full()
    events[1] = { ...events[1], contractVersion: '0.1' }
    return { first: lines(events) }
  },
  'sequence-gap': () => {
    const events = full()
    events.splice(2, 1) // sequence 2 never arrives
    return { first: lines(events) }
  },
  oversized: () => {
    const events = full()
    const padded = JSON.stringify({ ...events[1], padding: 'x'.repeat(MESSAGE_BYTES) })
    return { first: [JSON.stringify(events[0]), padded, ...lines(events.slice(2))] }
  },
  hang: () => ({ first: [], hang: true }),
  'server-error': () => ({ status: 500 }),
}

/* ------------------------------------------------------------------ *
 * HTTP
 * ------------------------------------------------------------------ */

function sendError(res, status, code, retryable = false, investigationId = null) {
  const body = { contractVersion: '0.2', type: 'error', investigationId, error: { code, retryable } }
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Structural checks only; the contract schema is the real validator. */
function checkRequest(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return 'invalid-schema'
  if (body.contractVersion !== '0.2') return 'unsupported-contract-version'
  if (!REQUEST_TYPES.has(body.type)) return 'invalid-schema'
  if (body.type === 'start-investigation') {
    const q = body.parcelQuery
    if (!q || typeof q !== 'object') return 'invalid-schema'
    if (q.by === 'parcel-id' && typeof q.parcelId !== 'string') return 'invalid-parcel-id'
    if (q.by === 'address' && typeof q.text !== 'string') return 'invalid-schema'
    if (q.by !== 'parcel-id' && q.by !== 'address') return 'invalid-schema'
  }
  if (body.type === 'answer-clarification') {
    if (typeof body.questionId !== 'string' || !body.answer || typeof body.answer !== 'object') return 'invalid-schema'
    if (body.answer.kind === 'parcel-choice' && typeof body.answer.parcelId !== 'string') return 'invalid-parcel-id'
  }
  return null
}

function stream(res, out, { hang = false } = {}) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' })
  res.flushHeaders()
  if (hang) return // headers, then nothing: the client's inactivity timeout must end it
  let i = 0
  const next = () => {
    if (res.destroyed) return
    if (i >= out.length) return res.end()
    res.write(out[i++] + '\n')
    setTimeout(next, LINE_DELAY_MS)
  }
  setTimeout(next, LINE_DELAY_MS)
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)
  if (url.pathname !== '/api/agent') return sendError(res, 404, 'invalid-schema')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return sendError(res, 405, 'invalid-schema')
  }
  const name = url.searchParams.get('scenario') ?? 'above-range'
  const scenario = SCENARIOS[name]
  if (!scenario) return sendError(res, 400, 'invalid-schema')

  let size = 0
  const chunks = []
  req.on('data', (chunk) => {
    size += chunk.length
    if (size > CLIENT_REQUEST_BYTES) {
      sendError(res, 413, 'payload-too-large')
      req.destroy()
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (res.headersSent) return
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return sendError(res, 400, 'invalid-json')
    }
    const problem = checkRequest(body)
    if (problem) return sendError(res, 400, problem)

    const plan = scenario()
    if (body.type === 'cancel-investigation') {
      res.writeHead(204)
      return res.end()
    }
    if (plan.status === 500) return sendError(res, 500, 'internal-error', true)
    if (body.type === 'answer-clarification') {
      if (!plan.afterAnswer) return sendError(res, 409, 'invalid-schema')
      return stream(res, plan.afterAnswer)
    }
    return stream(res, plan.first, { hang: plan.hang })
  })
})

server.listen(PORT, HOST, () => {
  console.log(
    `dev-agent-mock: SYNTHETIC fixture data only, not real records. http://${HOST}:${PORT}/api/agent ` +
      `(scenarios: ${Object.keys(SCENARIOS).join(', ')})`,
  )
})
