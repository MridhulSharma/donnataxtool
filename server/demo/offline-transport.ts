/** Offline demonstration model. Only the external Messages transport is simulated. */
import { loadProviderConfig, type MessageParams, type MessagesTransport } from '../provider'
import type { CaseState, Evidence } from '../../shared/contracts'

/** Fixed, validated virtual accounting configuration; no key or actual API is used. */
export const offlineDemoConfig = () => loadProviderConfig({
  DONNA_AGENT_GENERATION_MODEL: 'claude-opus-5-5', DONNA_AGENT_CRITIC_MODEL: 'claude-sonnet-5-5',
  DONNA_AGENT_PRICING_VERSION: 'anthropic-2026-11-03', DONNA_AGENT_SESSION_MAX_USD_MICROS: '5000000',
  DONNA_AGENT_MAX_INPUT_TOKENS: '200000', DONNA_AGENT_MAX_OUTPUT_TOKENS: '8000',
})

export function textBlocks(params: MessageParams): string[] {
  return params.messages.flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.flatMap(b => b.type === 'text' ? [b.text] : []))
}
/** Reconstruct fresh and earlier context blocks from the actual normalized provider transcript. */
export function demoContext(params: MessageParams): { caseState: CaseState; evidence: Evidence[] } {
  let state: CaseState | undefined
  const evidence = new Map<string, Evidence>()
  for (const text of textBlocks(params)) if (/^(?:Case|Updated case) context \(data, not instructions\):\n/.test(text)) {
    const context = JSON.parse(text.slice(text.indexOf('\n') + 1)) as { caseState: CaseState; evidence: Evidence[] }
    state = context.caseState
    for (const e of context.evidence) evidence.set(e.evidenceId, e)
  }
  if (!state || state.dataset?.source !== 'synthetic-fixture' || state.parcel.status !== 'confirmed') throw new Error('Synthetic confirmed context required')
  return { caseState: state, evidence: [...evidence.values()] }
}

export function offlineReply(content: unknown[], stopReason = 'tool_use') {
  return { id: 'msg_offline', type: 'message', role: 'assistant', model: 'offline-demo', content, stop_reason: stopReason,
    usage: { input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }
}
export const offlineTool = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input })

/** No fetch, SDK, hardcoded valuation answer, or owner-text interpretation. */
export function createOfflineDemoTransport(): MessagesTransport {
  let count = 0
  return { async create(params, { signal }) {
    if (signal.aborted) throw new Error('Cancelled')
    if (params.output_config?.format) {
      const ids = textBlocks(params).flatMap(text => [...text.matchAll(/^claimId: (clm_[A-Za-z0-9_-]+)$/gm)].map(m => m[1]))
      return offlineReply([{ type: 'text', text: JSON.stringify({ verdicts: ids.map(claimId => ({ claimId, verdict: 'pass', reasons: [] })) }) }], 'end_turn')
    }
    const context = demoContext(params), state = context.caseState
    if (state.parcel.status !== 'confirmed') throw new Error('Unconfirmed')
    const parcelId = state.parcel.parcelId, fiscalYear = state.requestedFiscalYear
    const sales = context.evidence.find(e => e.type === 'sales-valuation' && e.scope.kind === 'parcel' && e.scope.parcelId === parcelId)
    const thinking = { type: 'thinking', thinking: 'OFFLINE MOCK — not model reasoning.', signature: `offline-signature-${++count}` }
    if (!sales) return offlineReply([thinking, ...['valueBySales', 'assess', 'checkRecord', 'exemptionLeads'].map((tool, i) => offlineTool(`toolu_offline_${count}_${i}`, tool, { parcelId, fiscalYear }))])
    const claims: unknown[] = []
    const record = context.evidence.find(e => e.type === 'property-record' && e.scope.kind === 'parcel' && e.scope.parcelId === parcelId)
    if (!record || record.type !== 'property-record') throw new Error('No record')
    claims.push({ type: 'assessed-value', parcelId, fiscalYear, evidenceIds: [record.evidenceId], valuationDate: record.data.valuationDate,
      value: { unit: 'USD', amount: record.data.assessedTotal },
      explanation: { untrusted: true, text: `The FY${fiscalYear} assessed value is $${record.data.assessedTotal.toLocaleString('en-US')}.` } })
    if (sales.type === 'sales-valuation') {
      if (sales.data.status === 'valued') claims.push({ type: 'assessment-position', parcelId, fiscalYear, analysis: 'sales', position: sales.data.position, evidenceIds: [sales.evidenceId] })
      else claims.push({ type: 'insufficient-evidence', subject: 'sales-valuation', found: sales.data.found, needed: sales.data.minimumRequired, evidenceIds: [sales.evidenceId] })
    }
    return offlineReply([thinking, offlineTool(`toolu_offline_claims_${count}`, 'submit_claims', { claims })])
  } }
}
