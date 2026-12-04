/** One explicitly authorized synthetic batch. Persists its baseline across targeted correction attempts. */
import { mkdir, readFile, writeFile, open, appendFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { createLiveDemoApplication, liveConfiguration } from './live'
import { safeParseContract, type AgentEvent, type ClientRequest } from '../shared/contracts'
import type { ProviderObservation } from './provider'

export async function readOpenRouterKeyStatus(key: string) {
  const response = await fetch('https://openrouter.ai/api/v1/key', { method: 'GET', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10000), redirect: 'error' })
  if (!response.ok) throw new Error('Key metadata unavailable')
  const json: unknown = await response.json()
  const data = (json as { data?: Record<string, unknown> })?.data
  if (!data || typeof data.usage !== 'number' || !Number.isFinite(data.usage) || data.usage < 0 || typeof data.limit_remaining !== 'number' || !Number.isFinite(data.limit_remaining) || data.limit_remaining < 0) throw new Error('Reliable key accounting unavailable')
  if (typeof data.expires_at === 'string' && Date.parse(data.expires_at) <= Date.now()) throw new Error('Key expired')
  return { usageUsd: data.usage, remainingUsd: data.limit_remaining }
}

export async function evaluateLiveBatch(argv: string[]) {
  if (argv.length !== 3 || argv[0] !== '--approve-batch-usd=5' || argv[1] !== '--batch-dir' || !argv[2]) throw new Error('Required: --approve-batch-usd=5 --batch-dir PATH')
  const dir = resolve(argv[2]); await mkdir(dir, { recursive: true })
  const ownership = await open(resolve(dir, '.active'), 'wx', 0o600)
  try {
    const env = { ...process.env, DONNA_AGENT_USAGE_LOG: resolve(dir, 'calls.jsonl') }
    const { config, key } = liveConfiguration(env)
    if (config.provider !== 'openrouter') throw new Error('This cost-audited batch requires explicit OpenRouter')
    const before = await readOpenRouterKeyStatus(key), baselinePath = resolve(dir, 'authorization.json')
    let baseline: { usageUsd: number; maxUsdMicros: number; generationModel: string; criticModel: string }
    try { baseline = JSON.parse(await readFile(baselinePath, 'utf8')) as typeof baseline } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Invalid existing batch authorization')
      baseline = { usageUsd: before.usageUsd, maxUsdMicros: 5_000_000, generationModel: config.generationModel, criticModel: config.criticModel }
      await writeFile(baselinePath, JSON.stringify(baseline, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    }
    if (baseline.maxUsdMicros !== 5_000_000 || baseline.generationModel !== config.generationModel || baseline.criticModel !== config.criticModel || !Number.isFinite(baseline.usageUsd) || baseline.usageUsd < 0 || before.usageUsd < baseline.usageUsd) throw new Error('Batch authorization mismatch')
    // Retain unknown or conservatively rounded costs from all earlier attempts, even before provider metadata catches up.
    let prior: ProviderObservation[] = []
    try { prior = (await readFile(resolve(dir, 'calls.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as ProviderObservation) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Invalid existing cost journal') }
    const starts = prior.filter(e => e.phase === 'started'), ends = prior.filter(e => e.phase !== 'started')
    if (starts.length !== ends.length || ends.some(e => e.phase === 'failed')) throw new Error('Earlier provider failure or incomplete cost record: stop and reconcile manually')
    const recorded = ends.reduce((n, e) => { if (!e.usage || e.usage.reportedCostUsdMicros === undefined) throw new Error('Missing historical cost'); return n + e.usage.reportedCostUsdMicros }, 0)
    const previousSpent = Math.max(recorded, Math.ceil((before.usageUsd - baseline.usageUsd) * 1_000_000))
    const remaining = Math.min(baseline.maxUsdMicros - previousSpent, Math.floor(before.remainingUsd * 1_000_000))
    if (!Number.isSafeInteger(remaining) || remaining <= 0) throw new Error('Batch authorization exhausted')
    const observation: ProviderObservation[] = []
    const { app } = await createLiveDemoApplication(env, e => observation.push(e), remaining)
    const server = await app.start(0), address = server.address()
    if (!address || typeof address === 'string') throw new Error('No local listener')
    const url = `http://127.0.0.1:${address.port}/api/agent`, attemptId = randomUUID()
    const report: { attemptId: string; before: typeof before; scenarios: unknown[]; after?: typeof before; batchSpentUsd?: number; providerReportedCostUsd?: number; observedKeyDeltaUsd?: number; keyAccountingPending?: boolean } = { attemptId, before, scenarios: [] }
    try {
      for (const [parcelId, expected] of [['9900010101', 'above-range'], ['9900010102', 'within-range'], ['9900020101', 'insufficient-evidence']] as const) {
        const events: AgentEvent[] = [], begun = performance.now(), startCall = observation.length
        const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 125000)
        let passed = false, failure = 'incomplete'
        const post = async (body: ClientRequest) => {
          const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal })
          if (response.status !== 200) throw new Error('HTTP refusal')
          for (const line of (await response.text()).trim().split('\n').filter(Boolean)) {
            const event = safeParseContract('AgentEvent', JSON.parse(line)); if (!event.ok) throw new Error('Invalid event')
            events.push(event.value)
          }
          return events.at(-1)!
        }
        try {
          let last = await post({ contractVersion: '0.2', type: 'start-investigation', sessionId: null, requestedFiscalYear: 2027, parcelQuery: { by: 'parcel-id', parcelId: parcelId as never }, message: null })
          for (const kind of ['confirm-parcel', 'confirm-fiscal-year']) {
            if (last.type !== 'clarification-required' || last.question.kind !== kind) throw new Error('Missing confirmation')
            last = await post({ contractVersion: '0.2', type: 'answer-clarification', sessionId: last.sessionId, investigationId: last.investigationId, questionId: last.question.questionId, answer: { kind: 'confirmation', confirmed: true } })
          }
          if (last.type !== 'verified-result' || last.verification.status !== 'pass' || last.verification.semantic.status !== 'pass') throw new Error('No complete verified result')
          if (!last.evidence.every(e => e.limitations.includes('synthetic-data')) || !safeParseContract('AgentEventStream', events).ok) throw new Error('Invalid publication')
          passed = expected === 'insufficient-evidence'
            ? last.claims.some(c => c.type === 'insufficient-evidence' && c.subject === 'sales-valuation') && !last.claims.some(c => c.type === 'estimated-value-range')
            : last.claims.some(c => c.type === 'assessment-position' && c.position === expected)
          failure = passed ? '' : 'expected analysis absent'
        } catch { failure = 'investigation did not meet required verified completion' } finally { clearTimeout(timer); stop.abort() }
        const first = events[0], last = events.at(-1)
        const usage = first ? app.providers.openSession({ authorization: { sessionId: first.sessionId, maxUsdMicros: config.sessionMaxUsdMicros }, callLimits: { maxInputTokens: config.maxInputTokens, maxOutputTokens: config.maxOutputTokens }, mode: 'synthetic-demo' }).usage() : null
        if (usage?.usageIncomplete) passed = false
        const calls = observation.slice(startCall)
        report.scenarios.push({ parcelId, fiscalYear: 2027, expected, passed, failure, terminal: last?.type ?? null,
          errorCode: last?.type === 'investigation-failed' ? last.error.code : null, latencyMs: performance.now() - begun,
          verification: last?.type === 'verified-result' ? { deterministic: last.verification.deterministic.status, semantic: last.verification.semantic.status, publication: true, claimTypes: last.claims.map(c => c.type) } : null,
          events: events.map(e => e.type), usage, calls })
        // Save every failed or successful investigation before deciding whether another may run.
        await writeFile(resolve(dir, `attempt-${attemptId}.json`), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
        const current = await readOpenRouterKeyStatus(key)
        if (current.usageUsd - baseline.usageUsd > 5 || current.remainingUsd <= 0 || usage?.usageIncomplete || calls.some(e => e.phase === 'failed') || !passed) break
      }
    } finally {
      server.closeAllConnections(); await new Promise<void>(r => server.close(() => r()))
      report.after = await readOpenRouterKeyStatus(key)
      const completed = [...ends, ...observation.filter(e => e.phase === 'completed')]
      report.providerReportedCostUsd = completed.reduce((n, e) => {
        if (typeof e.costUsd !== 'number' || !Number.isFinite(e.costUsd) || e.costUsd < 0) throw new Error('Missing billed cost')
        return n + e.costUsd
      }, 0)
      report.observedKeyDeltaUsd = report.after.usageUsd - baseline.usageUsd
      report.batchSpentUsd = Math.max(report.providerReportedCostUsd, report.observedKeyDeltaUsd)
      report.keyAccountingPending = Math.abs(report.providerReportedCostUsd - report.observedKeyDeltaUsd) > .000001
      await writeFile(resolve(dir, `attempt-${attemptId}.json`), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
      await appendFile(resolve(dir, 'attempts.jsonl'), JSON.stringify({ attemptId, scenarios: report.scenarios.length, before: report.before, after: report.after }) + '\n', { mode: 0o600 })
    }
    return report
  } finally { await ownership.close(); await import('node:fs/promises').then(fs => fs.unlink(resolve(dir, '.active'))) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  evaluateLiveBatch(process.argv.slice(2)).then(report => { console.log(JSON.stringify(report, null, 2)); if (report.scenarios.length !== 3 || report.scenarios.some(x => !(x as { passed: boolean }).passed)) process.exitCode = 1 })
    .catch(() => { console.error('Live batch refused or stopped; inspect sanitized local accounting artifacts. No automatic retry.'); process.exitCode = 1 })
}
