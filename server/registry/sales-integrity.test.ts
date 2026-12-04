/** Real registry and verifier; only the input market is a controlled synthetic fixture. */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type Claim } from '../../shared/contracts'
import { demoPayloads, syntheticDemoDataset, DEMO_PARCELS } from '../demo'
import { createDeterministicVerifier } from '../verification/deterministic'
import { createDonnaRegistry, sequentialIds } from './index'
import { constructDataset } from './dataset'
import { call, caseState } from './testkit'

const base = syntheticDemoDataset()
const pid = DEMO_PARCELS.aboveRange
const state = caseState({ requestedFiscalYear: 2027, analysisMode: 'current-year',
  asOf: '2026-12-02', dataset: base.ref,
  parcel: { status: 'confirmed', parcelId: pid, confirmedOn: '2026-12-02' } })

async function execute(change: (payloads: ReturnType<typeof demoPayloads>) => void) {
  const payloads = demoPayloads()
  change(payloads)
  const ds = constructDataset({ payloads, coverage: { fiscalYear: 2027, valuationDate: '2026-01-01', zips: ['00000'] }, ref: () => base.ref, identity: base.identity })
  const registry = createDonnaRegistry({ dataset: async () => ds, citywide: null, ids: sequentialIds('integrity') })
  const result = await registry.execute(call('valueBySales', { parcelId: pid, fiscalYear: 2027 }), state)
  expect(result.kind).toBe('result')
  if (result.kind !== 'result') throw new Error('expected a tool result')
  expect(safeParseContract('ToolResult', result.result).ok).toBe(true)
  const evidence = result.issued.find(e => e.type === 'sales-valuation')
  if (!evidence || evidence.type !== 'sales-valuation') throw new Error('expected analytical evidence')
  expect(evidence.limitations).toContain('synthetic-data')
  expect(registry.store(state.investigationId).get(evidence.evidenceId)).toEqual(evidence)
  return { registry, evidence }
}

describe('sales screening through trusted registry evidence', () => {
  it('duplicate input rows do not change the computed result or its trusted basis', async () => {
    const original = await execute(() => {})
    const duplicate = await execute(p => { p.sales.sales.push(...structuredClone(p.sales.sales)) })
    expect(duplicate.evidence.data).toEqual(original.evidence.data)
  })
  it('conflicting duplicate prices cannot establish sales coverage', async () => {
    const { evidence } = await execute(p => {
      p.sales.sales.push(...p.sales.sales.map(s => ({ ...s, v: Number(s.v) + 10000 })))
    })
    expect(evidence.data).toMatchObject({ status: 'insufficient-sales', found: 0, minimumRequired: 3 })
    expect('range' in evidence.data).toBe(false)
  })
  it('C-02 accepts the actual range and rejects an invented range against the issued store', async () => {
    const { registry, evidence } = await execute(p => { p.sales.sales.push(...structuredClone(p.sales.sales)) })
    const data = evidence.data
    if (data.status !== 'valued') throw new Error('expected valued synthetic market')
    const parsed = safeParseContract('Claim', { claimId: 'clm_integrity0001', evidenceIds: [evidence.evidenceId],
      type: 'estimated-value-range', parcelId: pid, fiscalYear: 2027, valuationDate: data.valuationDate,
      low: { unit: 'USD', amount: data.range.low }, high: { unit: 'USD', amount: data.range.high },
      comparableCount: data.comparableCount, confidence: data.confidence, label: 'estimate' })
    if (!parsed.ok) throw new Error('invalid test claim')
    let n = 0
    const verify = createDeterministicVerifier({ newVerificationId: () => `ver_integrity${++n}`, now: () => '2026-12-02T15:00:00-05:00' })
    const go = (claim: Claim) => verify({ claims: [claim], caseState: state, store: registry.store(state.investigationId) })
    const passing = go(parsed.value)
    expect(safeParseContract('VerificationResult', passing).ok).toBe(true)
    expect(passing.status).toBe('pass')
    if (parsed.value.type !== 'estimated-value-range') throw new Error('wrong test type')
    const rejected = go({ ...parsed.value, high: { unit: 'USD', amount: data.range.high + 10000 } })
    expect(rejected.status).toBe('reject')
    expect(rejected.findings[0].reasons).toContain('mismatched-value')
  })
})
