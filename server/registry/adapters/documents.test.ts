/**
 * B3: a document says only what its selected evidence, and the homeowner's
 * selected statements, support. The generated text is checked, not just the
 * status.
 */
import { describe, expect, it } from 'vitest'
import type { CaseState, Evidence } from '../../../shared/contracts'
import { buildCaseSummary as summaryCore } from '../../../src/lib/caseSummary'
import { rollToBusinessDay } from '../../../src/lib/deadline'
import { money, titleCase } from '../../../src/lib/format'
import { buildEvidencePacket as packetCore } from '../../../src/lib/packet'
import type { Property } from '../../../src/lib/types'
import type { CitywideSource } from '../citywide'
import { onceDataset } from '../dataset'
import { sequentialIds } from '../ids'
import { RESOURCE_2027, caseState, call, cityProperty, fakeCitywide, type Json } from '../testkit'
import type { RegistryOutcome } from '../types'
import { createDonnaRegistry } from '.'

const dataset = onceDataset()
const TOOLS = ['buildCaseSummary', 'buildEvidencePacket'] as const

/** Statements that put words in the homeowner's mouth without a basis. */
const UNSUPPORTED = [/is assessed above its fair cash value/, /I am paying/, /signed by me/, /I am gathering comparable sales/, /I am happy to arrange an inspection/]

function session(parcelId: string, patch: Json, citywide: CitywideSource | null = null, label = 'doc') {
  const registry = createDonnaRegistry({ ids: sequentialIds(label), citywide, dataset })
  const state = caseState({ parcel: { status: 'confirmed', parcelId, confirmedOn: patch.asOf }, ...patch }) as CaseState
  const fy = state.requestedFiscalYear
  const run = async (tool: string, args: Json = { parcelId, fiscalYear: fy }): Promise<Extract<RegistryOutcome, { kind: 'result' }>> => {
    const o = await registry.execute(call(tool, args), state)
    if (o.kind !== 'result') throw new Error(`${tool} refused: ${o.code}`)
    return o
  }
  const lookup = async () => (await run('lookupParcel', { fiscalYear: fy, query: { by: 'parcel-id', parcelId } })).issued.find((e) => e.type === 'property-record')!
  const doc = async (tool: string, ids: string[]) => (await run(tool, { parcelId, fiscalYear: fy, evidenceIds: ids })).result.result
  const text = async (tool: string, ids: string[]) => {
    const r = await doc(tool, ids)
    if (r.status !== 'success' || !('document' in r)) throw new Error(`expected a document, got ${JSON.stringify(r)}`)
    return r.document
  }
  return { run, lookup, doc, text, state, store: () => registry.store(state.investigationId) }
}

const stm = (n: number, parcelId: string, topic: string, value: Json, recordedOn: string) => ({ statementId: `stm_doc${String(n).padStart(6, '0')}`, recordedOn, parcelId, verification: 'unverified', topic, value })

/* A current-year case on the local extract: FY2026 before its deadline. */
const LOCAL = '2201042000'
const localCase = (statements: Json[] = []) => session(LOCAL, { asOf: '2026-01-15', analysisMode: 'current-year', homeownerStatements: statements })

describe('a property record alone', () => {
  for (const tool of TOOLS) {
    it(`${tool}: no belief, payment, signature or filing is asserted; prompts and the legal requirement are`, async () => {
      const s = localCase()
      const record = await s.lookup()
      const document = await s.text(tool, [record.evidenceId])
      for (const pattern of UNSUPPORTED) expect(document.text).not.toMatch(pattern)
      expect(document.text).toContain('[For the homeowner to complete before signing: whether you believe the assessed value of 269 Everett St, Allston exceeds its fair cash value as of January 1, 2025')
      expect(document.text).toContain('[For the homeowner to complete before signing: the abatement you request, if any.]')
      expect(document.text).toContain('The tax must be paid as billed, on time, to keep the right to appeal')
      expect(document.text).toContain('GROUND (to be confirmed by the homeowner):')
      expect(document.text).toContain('Signature: _______________________________')
      if (tool === 'buildEvidencePacket') {
        expect(document.text).toContain('1. State Tax Form 128 (not included: the homeowner completes and signs it)')
        expect(document.text).toContain('a navigator or clinic should review it before filing')
      }
      expect(document).toMatchObject({ evidenceIds: [record.evidenceId], signatureLeftBlank: true, opinionOfValueLeftBlank: true, requiresHumanReview: true })
    })
  }
})

describe('statements the homeowner made, selected', () => {
  it('value-too-high: the belief is theirs to state; the figure asked for is still left to them', async () => {
    const s = localCase([stm(1, LOCAL, 'value-too-high', { believes: true }, '2026-01-10')])
    const record = await s.lookup()
    const statement = (await s.run('rankGrounds')).issued.find((e) => e.type === 'homeowner-statement')!
    const document = await s.text('buildCaseSummary', [record.evidenceId, statement.evidenceId])
    expect(document.text).toContain('I believe my property at 269 Everett St, Allston is assessed above its fair cash value as of January 1, 2025.')
    expect(document.text).toContain('the value you ask for. It is your opinion of value, and it is left blank on the form.')
    expect(document.evidenceIds).toEqual([record.evidenceId, statement.evidenceId])
  })

  it('a statement held in the case but not selected is not used', async () => {
    const s = localCase([stm(1, LOCAL, 'value-too-high', { believes: true }, '2026-01-10')])
    const record = await s.lookup()
    await s.run('rankGrounds')
    expect((await s.text('buildCaseSummary', [record.evidenceId])).text).not.toMatch(/is assessed above its fair cash value/)
  })

  it('believes: false is not a belief that the value is too high', async () => {
    const s = localCase([stm(1, LOCAL, 'value-too-high', { believes: false }, '2026-01-10')])
    const record = await s.lookup()
    const statement = (await s.run('rankGrounds')).issued.find((e) => e.type === 'homeowner-statement')!
    expect((await s.text('buildCaseSummary', [record.evidenceId, statement.evidenceId])).text).not.toMatch(/is assessed above its fair cash value/)
  })

  it('a reported wrong record is stated; its effect on the value and an inspection are left to the homeowner', async () => {
    const s = localCase([stm(1, LOCAL, 'record-wrong', { field: 'floor-area' }, '2026-01-10')])
    const record = await s.lookup()
    const statement = (await s.run('rankGrounds')).issued.find((e) => e.type === 'homeowner-statement')!
    const text = (await s.text('buildCaseSummary', [record.evidenceId, statement.evidenceId])).text
    expect(text).toContain('The floor area on the record is wrong.')
    expect(text).not.toMatch(/reflects that error|I am happy to arrange/)
    expect(text).toContain('say whether you will allow an inspection')
  })
})

describe('selected analyses are rendered exactly as issued', () => {
  it('a sales valuation: its range, indicated value and comparables, and no stated abatement figure', async () => {
    const s = localCase()
    const record = await s.lookup()
    const valuation = (await s.run('valueBySales')).issued[0]
    if (valuation.type !== 'sales-valuation' || valuation.data.status !== 'valued') throw new Error('expected valued')
    for (const tool of TOOLS) {
      const text = (await s.text(tool, [record.evidenceId, valuation.evidenceId])).text
      expect(text).toContain(`in a range of ${money(valuation.data.range.low)} to ${money(valuation.data.range.high)}`)
      expect(text).toContain(`indicate a value of about ${money(valuation.data.indicatedValue)}`)
      expect(text).toContain(`I identified ${valuation.data.comparableCount} comparable sales`)
      for (const c of valuation.data.comparables) expect(text).toContain(`for ${money(c.salePrice)}`)
      expect(text).not.toMatch(/be abated to \$/)
    }
  })

  it('an unselected valuation is not drawn on', async () => {
    const s = localCase()
    const record = await s.lookup()
    await s.run('valueBySales')
    const text = (await s.text('buildEvidencePacket', [record.evidenceId])).text
    expect(text).not.toContain('COMPARABLE SALES')
    expect(text).toContain('No comparable sales are included in this statement.')
  })
})

describe('a changed citywide record after the one selected', () => {
  const PID = '0303456000'
  function changing() {
    let served: Property = cityProperty(PID, 2027, { yr: 1910, tv: 702000 })
    let pool = Array.from({ length: 14 }, (_, i) => cityProperty(`03034570${String(i).padStart(2, '0')}`, 2027, { tv: 560000 + i * 6000, la: 1520 + i * 10, addr: `${10 + i} OLD ROW ST, CHARLESTOWN` }))
    const source = fakeCitywide({ resources: [RESOURCE_2027], byParcelId: () => ({ status: 'found', property: served }), cohort: () => ({ pool, scope: 'same-land-use', complete: true }) })
    const s = session(PID, { asOf: '2027-01-05', requestedFiscalYear: 2027, analysisMode: 'current-year' }, source, 'chg')
    return {
      ...s,
      change(patch: Partial<Property>) {
        served = { ...served, ...patch }
      },
      changePool() {
        pool = pool.map((p, i) => ({ ...p, tv: p.tv + 50000, addr: `${10 + i} NEW ROW ST, CHARLESTOWN` }))
      },
    }
  }

  it('year built changed, same assessed value and dataset: each record renders its own facts', async () => {
    const s = changing()
    const old = await s.lookup()
    s.change({ yr: 2000 })
    const newer = await s.lookup()
    expect(old.type === 'property-record' && newer.type === 'property-record' && [old.data.assessedTotal, newer.data.assessedTotal]).toEqual([702000, 702000])
    expect(old.provenance.kind === 'public-record' && newer.provenance.kind === 'public-record' && old.provenance.dataset.datasetVersion === newer.provenance.dataset.datasetVersion).toBe(true)
    const fromOld = (await s.text('buildEvidencePacket', [old.evidenceId])).text
    expect(fromOld).toMatch(/Year built\s+1910/)
    expect(fromOld).not.toMatch(/2000/)
    expect((await s.text('buildEvidencePacket', [newer.evidenceId])).text).toMatch(/Year built\s+2000/)
  })

  it('two selected records that disagree are refused, naming the second', async () => {
    const s = changing()
    const old = await s.lookup()
    s.change({ yr: 2000 })
    const newer = await s.lookup()
    for (const tool of TOOLS) expect(await s.doc(tool, [old.evidenceId, newer.evidenceId])).toEqual({ status: 'invalid-input', code: 'invalid-schema', field: 'args.evidenceIds.1' })
  })

  it('two selected records that agree are both cited', async () => {
    const s = changing()
    const a = await s.lookup()
    const b = await s.lookup()
    expect((await s.text('buildCaseSummary', [a.evidenceId, b.evidenceId])).evidenceIds).toEqual([a.evidenceId, b.evidenceId])
  })

  it('an equity comparison computed on another record than the one selected is refused', async () => {
    const s = changing()
    const old = await s.lookup()
    s.change({ yr: 2000 })
    await s.lookup()
    const equity = (await s.run('assess')).issued[0]
    expect(await s.doc('buildCaseSummary', [old.evidenceId, equity.evidenceId])).toEqual({ status: 'invalid-input', code: 'invalid-schema', field: 'args.evidenceIds.1' })
  })

  it('an equity comparison renders its own comparables, even after the cohort changed', async () => {
    const s = changing()
    const record = await s.lookup()
    const first = (await s.run('assess')).issued[0]
    s.changePool()
    const second = (await s.run('assess')).issued[0]
    if (first.type !== 'equity-comparison' || first.data.status !== 'scored' || second.type !== 'equity-comparison' || second.data.status !== 'scored') throw new Error('expected scored')
    expect(first.data.medianRate).not.toBe(second.data.medianRate)
    const fromFirst = (await s.text('buildEvidencePacket', [record.evidenceId, first.evidenceId])).text
    expect(fromFirst).toContain('Old Row St')
    expect(fromFirst).not.toContain('New Row St')
    expect(fromFirst).toContain(`$${(first.data.medianRate / 100).toFixed(2)}`)
    const fromSecond = (await s.text('buildEvidencePacket', [record.evidenceId, second.evidenceId])).text
    expect(fromSecond).toContain('New Row St')
    expect(await s.doc('buildEvidencePacket', [record.evidenceId, first.evidenceId, second.evidenceId])).toEqual({ status: 'invalid-input', code: 'invalid-schema', field: 'args.evidenceIds.2' })
  })
})

describe('round 3: purchase statements and cross-class equity', () => {
  it('a selected purchase is attributed to the homeowner, without calling it an open-market sale', async () => {
    const s = localCase([stm(1, LOCAL, 'purchase', { price: 700000, date: '2025-01-01' }, '2026-01-10')])
    const record = await s.lookup()
    const statement = (await s.run('rankGrounds')).issued.find((e) => e.type === 'homeowner-statement' && e.data.topic === 'purchase')!
    for (const tool of TOOLS) {
      const text = (await s.text(tool, [record.evidenceId, statement.evidenceId])).text
      expect(text).not.toMatch(/open-market (transaction|sale)/i)
      expect(text).toContain('As I have reported, I bought this property on January 1, 2025 for $700,000.')
      expect(text).toContain('whether this purchase was an arm’s-length sale between unrelated parties')
    }
  })

  function crossClass(sameType: boolean) {
    const PID = '0303456000'
    const subject = cityProperty(PID, 2027, { tv: 900000, yr: 1910, lu: 'R1', luDesc: 'SINGLE FAM DWELLING' })
    const pool = Array.from({ length: 8 }, (_, i) =>
      cityProperty(`03034580${String(i).padStart(2, '0')}`, 2027, sameType ? { tv: 400000 + i * 1000, yr: 1910 } : { lu: 'R2', luDesc: 'TWO FAM DWELLING', tv: 400000 + i * 1000, yr: 1910 }),
    )
    const source = fakeCitywide({ resources: [RESOURCE_2027], byParcelId: () => ({ status: 'found', property: subject }), cohort: () => ({ pool, scope: 'zip-wide', complete: true }) })
    return session(PID, { asOf: '2027-01-05', requestedFiscalYear: 2027, analysisMode: 'current-year' }, source, sameType ? 'same' : 'wide')
  }

  it('a class-widened comparison is described as including other types, in both documents', async () => {
    const s = crossClass(false)
    const record = await s.lookup()
    const equity = (await s.run('assess')).issued[0]
    expect(equity.type === 'equity-comparison' && equity.data.status === 'scored' && equity.data.classWidened).toBe(true)
    expect(equity.limitations).toEqual(expect.arrayContaining(['class-widened', 'equity-not-overvaluation', 'disproportionate-high-legal-bar']))
    for (const tool of TOOLS) {
      const text = (await s.text(tool, [record.evidenceId, equity.evidenceId])).text
      expect(text).not.toMatch(/of the same type/i)
      expect(text).toContain('Too few properties of my property’s own type (single fam dwelling) were available, so this comparison also includes properties of other types')
      if (tool === 'buildEvidencePacket') expect(text).toContain('properties within 25% of my floor area, of more than one property type')
    }
  })

  it('a same-class comparison keeps its same-type wording', async () => {
    const s = crossClass(true)
    const record = await s.lookup()
    const equity = (await s.run('assess')).issued[0]
    expect(equity.type === 'equity-comparison' && equity.data.status === 'scored' && equity.data.classWidened).toBe(false)
    for (const tool of TOOLS) {
      const text = (await s.text(tool, [record.evidenceId, equity.evidenceId])).text
      expect(text).toContain('of the same type (single fam dwelling)')
      expect(text).not.toContain('properties of other types')
    }
  })
})

describe('what is refused', () => {
  it('no property record selected, and an empty selection', async () => {
    const s = localCase()
    await s.lookup()
    const fee = (await s.run('atbEntryFee')).issued[0] as Evidence
    for (const tool of TOOLS) {
      expect(await s.doc(tool, [fee.evidenceId])).toEqual({ status: 'insufficient-evidence', reason: 'no-evidence-selected', found: null, needed: null, evidenceIds: [] })
      expect((await s.doc(tool, [])).status).toBe('invalid-input')
    }
  })

  it('historical cases', async () => {
    const s = session(LOCAL, { asOf: '2026-12-02', analysisMode: 'historical' })
    const record = await s.lookup()
    for (const tool of TOOLS) expect(await s.doc(tool, [record.evidenceId])).toEqual({ status: 'invalid-input', code: 'tool-not-permitted', field: null })
  })
})

describe('the browser’s documents are unchanged', () => {
  it('without a draft basis, the homeowner’s own first-person statement is written as before', async () => {
    const ds = await dataset()
    const subject = ds.byPid.get(LOCAL)!
    const input = { subject, valuation: null, equity: null, deadline: rollToBusinessDay({ year: 2026, month: 2, day: 1 }) }
    const summary = summaryCore(input)
    expect(summary).toContain(`I believe my property at ${titleCase(subject.addr)} is assessed above its fair cash value`)
    expect(summary).toContain('I am paying my tax bill as assessed while this application is pending.')
    expect(summary).toMatch(/^GROUND: /m)
    expect(packetCore(input)).toContain('1. State Tax Form 128, filled in and signed by me')
  })
})
