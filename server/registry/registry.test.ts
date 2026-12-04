import { describe, expect, it } from 'vitest'
import { CONTRACT_VERSION, LIMITS, ToolName, type Evidence } from '../../shared/contracts'
import { SourceFailure } from './citywide'
import { DatasetIntegrityError } from './dataset'
import { sequentialIds } from './ids'
import { EvidenceLedger } from './ledger'
import { PERMITTED_STATUSES, TOOL_KIND, createToolRegistry, type RegistryOptions } from './registry'
import { INVESTIGATION, SESSION, call, caseState, deadlineEvidence } from './testkit'
import type { Adapter, AdapterTable, RegistryOutcome } from './types'

const PARCEL = { parcelId: '2201042000', fiscalYear: 2026 }

/** A nextFilingDeadline adapter that issues one valid item. */
const issuesDeadline: Adapter<'nextFilingDeadline'> = async (ctx) => {
  const item = deadlineEvidence(ctx.staging.newId(), ctx.state.investigationId)
  return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
}

function registry(adapters: AdapterTable = {}, extra: Partial<RegistryOptions> = {}) {
  const ledger = new EvidenceLedger(sequentialIds('reg'))
  return {
    ledger,
    registry: createToolRegistry({ ledger, citywide: null, adapters, dataset: async () => Promise.reject(new Error('no dataset in this test')), ...extra }),
  }
}

const statusOf = (o: RegistryOutcome) => (o.kind === 'refused' ? `refused:${o.code}` : o.result.result.status)
const codeOf = (o: RegistryOutcome) => {
  if (o.kind === 'refused') return o.code
  const r = o.result.result
  return 'code' in r ? r.code : r.status
}

describe('registry: requests that cannot be answered in their own envelope are refused', () => {
  it('a tool off the allowlist', async () => {
    const { registry: r } = registry()
    for (const tool of ['runSql', 'fetchUrl', 'fileAbatement', 'shell', '__proto__']) {
      expect(statusOf(await r.execute(call(tool, {}), caseState()))).toBe('refused:unknown-tool')
    }
  })

  it('a malformed envelope', async () => {
    const { registry: r } = registry()
    expect(statusOf(await r.execute(call('assess', PARCEL, { toolCallId: 'nope' }), caseState()))).toBe('refused:invalid-schema')
    expect(statusOf(await r.execute(null, caseState()))).toBe('refused:invalid-schema')
    expect(statusOf(await r.execute('{not json', caseState()))).toBe('refused:invalid-json')
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(statusOf(await r.execute(cyclic, caseState()))).toBe('refused:invalid-schema')
  })

  it('a call for another session or investigation', async () => {
    const { registry: r } = registry()
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}, { sessionId: 'ses_someoneelse' }), caseState()))).toBe('refused:tool-not-permitted')
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}, { investigationId: 'inv_someoneelse' }), caseState()))).toBe('refused:tool-not-permitted')
  })

  it('a call id used before, even when the first call failed', async () => {
    const { registry: r } = registry({ nextFilingDeadline: issuesDeadline })
    const request = call('nextFilingDeadline', {})
    expect(statusOf(await r.execute(request, caseState()))).toBe('success')
    expect(statusOf(await r.execute(request, caseState()))).toBe('refused:tool-not-permitted')
    const bad = call('assess', { parcelId: '1', fiscalYear: 2026 })
    expect(statusOf(await r.execute(bad, caseState()))).toBe('invalid-input')
    expect(statusOf(await r.execute(bad, caseState()))).toBe('refused:tool-not-permitted')
  })

  it('an oversized request, before it is read', async () => {
    const { registry: r } = registry()
    const big = call('nextFilingDeadline', {}, { padding: 'x'.repeat(LIMITS.messageBytes) })
    expect(statusOf(await r.execute(big, caseState()))).toBe('refused:payload-too-large')
    expect(statusOf(await r.execute(JSON.stringify(big), caseState()))).toBe('refused:payload-too-large')
  })

  it('a case state that does not parse', async () => {
    const { registry: r } = registry({ nextFilingDeadline: issuesDeadline })
    const broken = { ...caseState(), status: 'investigating', parcel: { status: 'none' } }
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}), broken as never))).toBe('refused:internal-error')
  })
})

describe('registry: requests checked against the case come back as invalid-input', () => {
  it('an unsupported contract version', async () => {
    const { registry: r } = registry()
    const o = await r.execute(call('nextFilingDeadline', {}, { contractVersion: '0.1' }), caseState())
    expect(codeOf(o)).toBe('unsupported-contract-version')
    expect(o.kind === 'result' && o.result.contractVersion).toBe(CONTRACT_VERSION)
  })

  it('a malformed parcel id is never padded or guessed (GC-14)', async () => {
    const { registry: r } = registry()
    const o = await r.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: '21011560' } }), caseState({ status: 'collecting', parcel: { status: 'none' } }))
    expect(codeOf(o)).toBe('invalid-parcel-id')
    expect(o.kind === 'result' && o.result.result.status === 'invalid-input' && o.result.result.field).toBe('args.query.parcelId')
  })

  it('a fact supplied as an argument does not parse', async () => {
    const { registry: r } = registry()
    expect(codeOf(await r.execute(call('valueBySales', { ...PARCEL, assessedValue: 1 }), caseState()))).toBe('invalid-schema')
    expect(codeOf(await r.execute(call('nextFilingDeadline', { asOf: '2026-01-01' }), caseState()))).toBe('invalid-schema')
  })

  it('another fiscal year than the one requested', async () => {
    const { registry: r } = registry()
    expect(codeOf(await r.execute(call('valueBySales', { ...PARCEL, fiscalYear: 2027 }), caseState()))).toBe('fiscal-year-mismatch')
    expect(codeOf(await r.execute(call('lookupParcel', { fiscalYear: 2025, query: { by: 'parcel-id', parcelId: '2201042000' } }), caseState()))).toBe('fiscal-year-mismatch')
  })

  it('a parcel the homeowner has not confirmed, or another parcel', async () => {
    const { registry: r } = registry()
    const proposed = caseState({ status: 'collecting', parcel: { status: 'proposed', parcelId: '2201042000' } })
    // Analysis does not run before confirmation: the stage refuses it first.
    expect(codeOf(await r.execute(call('valueBySales', PARCEL), proposed))).toBe('tool-not-permitted')
    expect(codeOf(await r.execute(call('valueBySales', { ...PARCEL, parcelId: '2201162000' }), caseState()))).toBe('parcel-mismatch')
    expect(codeOf(await r.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: '2201162000' } }), caseState()))).toBe('parcel-mismatch')
    expect(codeOf(await r.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'address', text: '3 westford st' } }), caseState()))).toBe('tool-not-permitted')
  })

  it('a fiscal year the homeowner has not confirmed', async () => {
    const { registry: r } = registry()
    expect(codeOf(await r.execute(call('valueBySales', PARCEL), caseState({ fiscalYearConfirmed: false })))).toBe('tool-not-permitted')
  })

  it('a tool at a stage that does not permit it', async () => {
    const { registry: r } = registry({ nextFilingDeadline: issuesDeadline })
    for (const status of ['verifying', 'complete', 'failed', 'cancelled']) {
      expect(codeOf(await r.execute(call('nextFilingDeadline', {}), caseState({ status })))).toBe('tool-not-permitted')
      expect(codeOf(await r.execute(call('assess', PARCEL), caseState({ status })))).toBe('tool-not-permitted')
    }
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}), caseState({ status: 'collecting', parcel: { status: 'none' } })))).toBe('success')
  })

  it('a document in a historical case, where it would suggest filing for a passed year', async () => {
    const { registry: r } = registry()
    const o = await r.execute(call('buildEvidencePacket', { ...PARCEL, evidenceIds: ['ev_reg000001'] }), caseState())
    expect(codeOf(o)).toBe('tool-not-permitted')
  })

  it('every tool has a kind and every kind its stages', () => {
    expect(Object.keys(TOOL_KIND).sort()).toEqual([...ToolName.options].sort())
    for (const kind of Object.values(TOOL_KIND)) expect(PERMITTED_STATUSES[kind].length).toBeGreaterThan(0)
  })
})

describe('registry: running a tool', () => {
  it('a tool with no adapter is unavailable, not-implemented, and issues nothing', async () => {
    const { registry: r } = registry()
    const o = await r.execute(call('assess', PARCEL), caseState())
    expect(o.kind === 'result' && o.result.result).toEqual({ status: 'unavailable', reason: 'not-implemented', retryable: false, evidenceIds: [] })
  })

  it('a valid result is committed with exactly its evidence, frozen, and readable through the store', async () => {
    const { registry: r } = registry({ nextFilingDeadline: issuesDeadline })
    const o = await r.execute(call('nextFilingDeadline', {}), caseState())
    if (o.kind !== 'result' || o.result.result.status !== 'success') throw new Error('expected success')
    expect(o.issued).toHaveLength(1)
    const [item] = o.issued
    expect(r.store(INVESTIGATION as never).get(item.evidenceId)).toBe(item)
    expect(Object.isFrozen(o.result)).toBe(true)
    expect(o.result.sessionId).toBe(SESSION)
  })

  it('evidence that fails its schema commits nothing, and the call is an execution error', async () => {
    const { registry: r, ledger } = registry({
      nextFilingDeadline: async (ctx) => {
        const item = { ...deadlineEvidence(ctx.staging.newId()), limitations: [] } as unknown as Evidence
        return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
      },
    })
    const o = await r.execute(call('nextFilingDeadline', {}), caseState())
    expect(codeOf(o)).toBe('internal-error')
    expect(ledger.view(INVESTIGATION as never).size).toBe(0)
  })

  it('an id the ledger did not mint is refused', async () => {
    const { registry: r, ledger } = registry({
      nextFilingDeadline: async () => {
        const item = deadlineEvidence('ev_madeupbymodel')
        return { result: { status: 'success', evidence: [item] as never }, evidence: [item] }
      },
    })
    expect(codeOf(await r.execute(call('nextFilingDeadline', {}), caseState()))).toBe('internal-error')
    expect(ledger.view(INVESTIGATION as never).size).toBe(0)
  })

  it('evidence carried in the result must be the evidence issued, unchanged', async () => {
    const { registry: r, ledger } = registry({
      nextFilingDeadline: async (ctx) => {
        const item = deadlineEvidence(ctx.staging.newId())
        const shown = JSON.parse(JSON.stringify(item))
        shown.data.timing = 'upcoming'
        shown.limitations = [...item.limitations, 'synthetic-data']
        return { result: { status: 'success', evidence: [shown] }, evidence: [item] }
      },
    })
    expect(codeOf(await r.execute(call('nextFilingDeadline', {}), caseState()))).toBe('internal-error')
    expect(ledger.view(INVESTIGATION as never).size).toBe(0)
  })

  it('a failure that cites evidence nobody issued is refused', async () => {
    const { registry: r } = registry({
      appealTimeline: async () => ({
        result: { status: 'insufficient-evidence', reason: 'filing-date-required', found: null, needed: null, evidenceIds: ['ev_nowhere0001'] as never },
        evidence: [],
      }),
    })
    expect(codeOf(await r.execute(call('appealTimeline', PARCEL), caseState()))).toBe('internal-error')
  })

  it('a lookup whose status does not follow its outcome is refused', async () => {
    const { registry: r } = registry({
      lookupParcel: async (ctx) => {
        const outcome = {
          ...ctx.base(['local-absence-not-citywide', 'absence-not-established']),
          type: 'parcel-lookup-outcome',
          scope: ctx.parcelScope('0303456000'),
          provenance: { kind: 'tool-outcome', toolCallId: ctx.request.toolCallId, tool: 'lookupParcel' },
          data: {
            sources: [
              { source: 'local-extract', status: 'absent', dataset: { source: 'synthetic-fixture', datasetVersion: 'synthetic.local', fiscalYear: 2026, valuationDate: '2025-01-01', hasSalePrices: true } },
              { source: 'analyze-boston-ckan', status: 'unavailable', reason: 'source-unreachable' },
            ],
            conclusion: 'absence-not-established',
          },
        } as unknown as Evidence
        // "not-found" on an outcome that only established a local miss: the f17b mistake.
        return { result: { status: 'not-found', evidenceIds: [outcome.evidenceId] }, evidence: [{ ...outcome, limitations: [...outcome.limitations, 'synthetic-data'] } as Evidence] }
      },
    })
    const o = await r.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: '0303456000' } }), caseState({ status: 'collecting', parcel: { status: 'none' } }))
    expect(codeOf(o)).toBe('internal-error')
  })

  it('maps what an adapter throws onto safe codes, and never throws itself', async () => {
    const throwing = (error: unknown): AdapterTable => ({ assess: async () => Promise.reject(error) })
    const cases: [unknown, string][] = [
      [new DatasetIntegrityError('artifact-digest', 'x'), 'source-unavailable'],
      [new SourceFailure('rate-limited'), 'rate-limited'],
      [new SourceFailure('timeout'), 'timeout'],
      [new SourceFailure('source-unreachable'), 'source-unavailable'],
      [new Error('secret stack trace'), 'internal-error'],
      ['a string', 'internal-error'],
    ]
    for (const [error, code] of cases) {
      const o = await registry(throwing(error)).registry.execute(call('assess', PARCEL), caseState())
      expect(codeOf(o)).toBe(code)
      expect(JSON.stringify(o)).not.toMatch(/secret|stack/)
    }
  })

  it('caps the calls one investigation can make', async () => {
    const { registry: r } = registry({ nextFilingDeadline: issuesDeadline }, { maxCallsPerInvestigation: 2 })
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}), caseState()))).toBe('success')
    expect(statusOf(await r.execute(call('nextFilingDeadline', {}), caseState()))).toBe('success')
    expect(codeOf(await r.execute(call('nextFilingDeadline', {}), caseState()))).toBe('rate-limited')
  })

  it('the adapter sees a frozen copy of the case, not the caller’s object', async () => {
    let seen: unknown = null
    const { registry: r } = registry({
      nextFilingDeadline: async (ctx) => {
        seen = ctx.state
        return issuesDeadline(ctx)
      },
    })
    const state = caseState()
    await r.execute(call('nextFilingDeadline', {}), state)
    expect(seen).not.toBe(state)
    expect(Object.isFrozen(seen)).toBe(true)
  })
})
