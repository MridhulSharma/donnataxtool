import { afterEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { evaluateLiveBatch, readOpenRouterKeyStatus } from './live-evaluation'
import { createOfflineDemoTransport } from './demo/offline-transport'
const native = globalThis.fetch
const dirs: string[] = []
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
const response = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
function setup(metadataLag = false) {
  for (const [key, value] of Object.entries({ NODE_ENV: 'test', OPENROUTER_API_KEY: 'dummy-key-only', DONNA_AGENT_PROVIDER: 'openrouter', DONNA_AGENT_GENERATION_MODEL: 'anthropic/claude-sonnet-5.5', DONNA_AGENT_CRITIC_MODEL: 'anthropic/claude-sonnet-5.5', DONNA_AGENT_PRICING_VERSION: 'openrouter-2026-12-04', DONNA_AGENT_SESSION_MAX_USD_MICROS: '1000000', DONNA_AGENT_MAX_INPUT_TOKENS: '60000', DONNA_AGENT_MAX_OUTPUT_TOKENS: '4000' })) vi.stubEnv(key, value)
  let usage = 0, paid = 0; const offline = createOfflineDemoTransport()
  vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.hostname === '127.0.0.1') return native(input, init)
    if (url.hostname !== 'openrouter.ai') throw new Error('External networking refused')
    if (url.pathname === '/api/v1/key') return response({ data: { usage: metadataLag ? 0 : usage, limit_remaining: 50 - (metadataLag ? 0 : usage), expires_at: null } })
    if (url.pathname === '/api/v1/models') return response({ data: [{ id: 'anthropic/claude-sonnet-5.5', supported_parameters: ['tools', 'tool_choice', 'structured_outputs'], pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000001', input_cache_write_1h: '0.000004' } }] })
    if (url.pathname !== '/api/v1/messages') throw new Error('Unexpected endpoint')
    paid++; usage += .004
    const params = JSON.parse(String(init?.body)), reply = await offline.create(params, { signal: new AbortController().signal, timeoutMs: 1000 }) as Record<string, unknown>
    return response({ ...reply, model: params.model, usage: { input_tokens: 1000, output_tokens: 200, cost: .004 } })
  }) as typeof fetch)
  return { paid: () => paid }
}
it('requires explicit batch approval before any network or filesystem operation', async () => {
  const calls = vi.fn(); vi.stubGlobal('fetch', calls)
  await expect(evaluateLiveBatch([])).rejects.toThrow('Required:'); expect(calls).not.toHaveBeenCalled()
})
it('rejects unreliable key accounting', async () => {
  vi.stubGlobal('fetch', (async () => response({ data: { usage: 'missing', limit_remaining: 50 } })) as typeof fetch)
  await expect(readOpenRouterKeyStatus('dummy')).rejects.toThrow('accounting unavailable')
})
it('exercises the actual batch HTTP path, preserves accounting across correction invocations and never journals credentials', async () => {
  const mocked = setup(), dir = await mkdtemp(join(tmpdir(), 'donna-live-batch-test-')); dirs.push(dir)
  const args = ['--approve-batch-usd=5', '--batch-dir', dir]
  const first = await evaluateLiveBatch(args)
  expect(first.scenarios).toHaveLength(3); expect(first.scenarios.every(x => (x as { passed: boolean }).passed)).toBe(true)
  expect(first.batchSpentUsd).toBeCloseTo(.036); expect(mocked.paid()).toBe(9)
  const baseline = await readFile(join(dir, 'authorization.json'), 'utf8')
  const second = await evaluateLiveBatch(args); expect(second.batchSpentUsd).toBeCloseTo(.072); expect(mocked.paid()).toBe(18)
  expect(await readFile(join(dir, 'authorization.json'), 'utf8')).toBe(baseline)
  expect(await readFile(join(dir, 'calls.jsonl'), 'utf8')).not.toContain('dummy-key-only')
  expect(await readFile(join(dir, 'attempts.jsonl'), 'utf8')).not.toContain('dummy-key-only')
})
it('refuses a previous incomplete paid call rather than resetting its budget', async () => {
  const mocked = setup(), dir = await mkdtemp(join(tmpdir(), 'donna-live-incomplete-')); dirs.push(dir)
  await writeFile(join(dir, 'calls.jsonl'), JSON.stringify({ phase: 'started' }) + '\n')
  await expect(evaluateLiveBatch(['--approve-batch-usd=5', '--batch-dir', dir])).rejects.toThrow('incomplete cost record')
  expect(mocked.paid()).toBe(0)
})

it('delayed key metadata cannot report zero spend or reset the recorded billed amount', async () => {
  setup(true); const dir = await mkdtemp(join(tmpdir(), 'donna-live-metadata-lag-')); dirs.push(dir)
  const result = await evaluateLiveBatch(['--approve-batch-usd=5', '--batch-dir', dir])
  expect(result.providerReportedCostUsd).toBeCloseTo(.036)
  expect(result.observedKeyDeltaUsd).toBe(0); expect(result.batchSpentUsd).toBeCloseTo(.036); expect(result.keyAccountingPending).toBe(true)
})
