/**
 * B1 and B2: what the registry trusts cannot be changed through a reference
 * someone else holds.
 *
 *   B1  the verified local dataset: records, indices, sales, details, metadata.
 *   B2  subjects obtained from a citywide source, and repeated lookups.
 */
import { describe, expect, it } from 'vitest'
import { safeParseContract, type CaseState, type Claim, type Evidence } from '../../shared/contracts'
import { valueBySales as valueBySalesCore } from '../../src/lib/valuation'
import type { Property } from '../../src/lib/types'
import { createDeterministicVerifier } from '../verification/deterministic'
import { createDonnaRegistry, loadLocalDataset, onceDataset, sequentialIds, type RegistryOutcome } from '.'
import { FrozenIndex, deepFreeze, snapshot } from './immutable'
import { RESOURCE_2026, caseState, call, cityProperty, fakeCitywide, type Json } from './testkit'

const PID = '2201042000'
const fresh = () => loadLocalDataset()
const attempt = (fn: () => unknown) => {
  try {
    fn()
  } catch {
    // Refused, as it should be. The assertions below check nothing changed either way.
  }
}
const result = (o: RegistryOutcome) => {
  if (o.kind !== 'result') throw new Error(`refused: ${o.code}`)
  return o
}
const verify = createDeterministicVerifier({ newVerificationId: () => `ver_immut${String(Math.random()).slice(2, 10)}`, now: () => '2026-12-02T15:00:00-05:00' })

describe('immutable.ts', () => {
  it('FrozenIndex offers no way to add, replace or remove an entry', () => {
    const index = new FrozenIndex([['a', 1]]) as unknown as Map<string, number>
    expect(typeof index.set).toBe('undefined')
    expect(typeof index.delete).toBe('undefined')
    expect(typeof index.clear).toBe('undefined')
    attempt(() => Map.prototype.set.call(index, 'a', 2))
    attempt(() => Object.defineProperty(index, 'get', { value: () => 99 }))
    attempt(() => Object.setPrototypeOf(index, Map.prototype))
    attempt(() => ((FrozenIndex.prototype as unknown as Record<string, unknown>).get = () => 99))
    for (const entry of index.entries()) attempt(() => ((entry as unknown as unknown[])[1] = 2))
    expect([index.get('a'), index.size, [...index]]).toEqual([1, 1, [['a', 1]]])
  })

  it('deepFreeze reaches nested data even under a frozen parent; snapshot copies first', () => {
    const inner = { n: 1 }
    const outer = Object.freeze({ inner })
    deepFreeze(outer)
    expect(Object.isFrozen(inner)).toBe(true)
    const source = { a: { b: [1, 2] } }
    const copy = snapshot(source)
    source.a.b.push(3)
    expect(copy.a.b).toEqual([1, 2])
    expect(Object.isFrozen(copy.a.b)).toBe(true)
  })
})

describe('B1: the verified dataset cannot be changed after it is checked', () => {
  it('parcel records and the parcel index', async () => {
    const ds = await fresh()
    const before = ds.byPid.get(PID)!
    const tv = before.tv
    attempt(() => (ds.byPid as unknown as Map<string, Property>).set(PID, { ...before, tv: 1999999 }))
    attempt(() => ((before as { tv: number }).tv = 1999999))
    attempt(() => (ds.records as Property[]).splice(0, 1))
    attempt(() => ((ds.records as Property[])[0] = { ...before, tv: 1 }))
    attempt(() => ((ds as unknown as Record<string, unknown>).byPid = new Map()))
    expect(ds.byPid.get(PID)!.tv).toBe(tv)
    expect(ds.records.find((r) => r.pid === PID)!.tv).toBe(tv)
    expect(ds.records.every((r) => Object.isFrozen(r))).toBe(true)
  })

  it('sales: the index, each list and each sale', async () => {
    const ds = await fresh()
    const [pid, list] = [...ds.salesByPid].find(([, s]) => s.length > 0)!
    const n = list.length
    const price = list[0].price
    attempt(() => (list as unknown[]).splice(0))
    attempt(() => ((list[0] as { price: number }).price = 1))
    attempt(() => (ds.salesByPid as unknown as Map<string, unknown>).set(pid, []))
    attempt(() => (ds.salesByPid as unknown as Map<string, unknown>).delete(pid))
    expect(ds.salesByPid.get(pid)!.length).toBe(n)
    expect(ds.salesByPid.get(pid)![0].price).toBe(price)
  })

  it('details: history and permits', async () => {
    const ds = await fresh()
    const detail = ds.detail(PID)!
    const [h, pm] = [JSON.stringify(detail.h), JSON.stringify(detail.pm)]
    attempt(() => detail.h.splice(0))
    attempt(() => (detail.h[0][1] = 1))
    attempt(() => detail.pm.push({ d: '2025-01-01', w: 'X', v: 1, s: 1 }))
    attempt(() => ((detail as { h: unknown }).h = []))
    expect([JSON.stringify(ds.detail(PID)!.h), JSON.stringify(ds.detail(PID)!.pm)]).toEqual([h, pm])
  })

  it('metadata: reference, coverage, identity and the loader functions', async () => {
    const ds = await fresh()
    const copy = JSON.stringify({ ref: ds.ref, zips: ds.zips, identity: ds.identity, fy: ds.fiscalYear, vd: ds.valuationDate })
    attempt(() => ((ds.ref as { datasetVersion: string }).datasetVersion = 'local-extract.fy2026.r1.forged000000'))
    attempt(() => (ds.ref.zips as string[]).push('02199'))
    attempt(() => (ds.zips as string[]).push('02199'))
    attempt(() => ((ds.identity as { datasetSha256: string }).datasetSha256 = 'x'))
    attempt(() => ((ds as { fiscalYear: number }).fiscalYear = 2027))
    attempt(() => ((ds as { detail: unknown }).detail = () => null))
    expect(JSON.stringify({ ref: ds.ref, zips: ds.zips, identity: ds.identity, fy: ds.fiscalYear, vd: ds.valuationDate })).toBe(copy)
    expect(ds.detail(PID)).not.toBeNull()
  })

  it('a tampering attempt cannot change the evidence, the valuation or what C-02 accepts', async () => {
    const ds = await fresh()
    const truth = { tv: ds.byPid.get(PID)!.tv, valuation: valueBySalesCore({ subject: ds.byPid.get(PID)!, pool: ds.records, salesByPid: ds.salesByPid, valuationDate: ds.valuationDate, fiscalYear: ds.fiscalYear }) }
    attempt(() => (ds.byPid as unknown as Map<string, Property>).set(PID, { ...ds.byPid.get(PID)!, tv: 1999999 }))
    for (const [, list] of ds.salesByPid) attempt(() => (list as unknown[]).splice(0))
    attempt(() => ds.detail(PID)!.h.splice(0))

    const registry = createDonnaRegistry({ ids: sequentialIds('imm'), citywide: null, dataset: async () => ds })
    const state = caseState() as CaseState
    const looked = result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PID } }), state))
    const record = looked.issued.find((e) => e.type === 'property-record')!
    expect(record.type === 'property-record' && record.data.assessedTotal).toBe(truth.tv)
    expect(looked.issued.some((e) => e.type === 'assessment-history')).toBe(true)
    const valuation = result(await registry.execute(call('valueBySales', { parcelId: PID, fiscalYear: 2026 }), state)).issued[0]
    expect(valuation.type === 'sales-valuation' && valuation.data.status === 'valued' && valuation.data.range).toEqual(
      truth.valuation.status === 'valued' ? { low: truth.valuation.low, high: truth.valuation.high } : null,
    )

    const claim = (amount: number) => {
      const parsed = safeParseContract('Claim', { claimId: `clm_imm${amount}`, evidenceIds: [record.evidenceId], type: 'assessed-value', parcelId: PID, fiscalYear: 2026, valuationDate: '2025-01-01', value: { unit: 'USD', amount } })
      if (!parsed.ok) throw new Error('bad claim')
      return parsed.value as Claim
    }
    const store = registry.store(state.investigationId)
    expect(verify({ claims: [claim(1999999)], store, caseState: state }).deterministic.status).toBe('reject')
    expect(verify({ claims: [claim(truth.tv)], store, caseState: state }).deterministic.status).toBe('pass')
  })

  it('investigations sharing one loaded dataset see the same values', async () => {
    const shared = onceDataset()
    const values: number[] = []
    for (const n of [1, 2, 3]) {
      const registry = createDonnaRegistry({ ids: sequentialIds(`sh${n}`), citywide: null, dataset: shared })
      const state = caseState({ investigationId: `inv_shared000${n}` }) as CaseState
      const fee = result(await registry.execute(call('atbEntryFee', { parcelId: PID, fiscalYear: 2026 }, { investigationId: state.investigationId }), state)).issued[0]
      if (fee.type === 'appeal-fee') values.push(fee.data.assessedValue)
      const ds = await shared()
      attempt(() => (ds.byPid as unknown as Map<string, Property>).set(PID, { ...ds.byPid.get(PID)!, tv: n }))
    }
    expect(new Set(values).size).toBe(1)
  })
})

describe('B2: a citywide subject is a snapshot taken when it was received', () => {
  const PIDC = '0303456000'
  const confirmed = (patch: Json = {}) => caseState({ parcel: { status: 'confirmed', parcelId: PIDC, confirmedOn: '2026-12-02' }, ...patch }) as CaseState

  it('mutating the source’s own object afterwards changes neither the record nor later tools', async () => {
    const owned = cityProperty(PIDC, 2026, { tv: 640000 })
    const resource = { ...RESOURCE_2026 }
    const registry = createDonnaRegistry({ ids: sequentialIds('b2a'), citywide: fakeCitywide({ resources: [resource], byParcelId: () => ({ status: 'found', property: owned }) }), dataset: onceDataset() })
    const state = confirmed()
    const looked = result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PIDC } }), state))
    const record = looked.issued.find((e) => e.type === 'property-record') as Extract<Evidence, { type: 'property-record' }>

    owned.tv = 900000
    owned.yr = 2001
    resource.resourceId = 'forged00-0000-4000-8000-000000000000'
    ;(resource as { fiscalYear: number }).fiscalYear = 2031

    const fee = result(await registry.execute(call('atbEntryFee', { parcelId: PIDC, fiscalYear: 2026 }), state)).issued[0]
    expect(fee.type === 'appeal-fee' && fee.data.assessedValue).toBe(640000)
    expect(record.data.assessedTotal).toBe(640000)
    const equity = result(await registry.execute(call('assess', { parcelId: PIDC, fiscalYear: 2026 }), state))
    for (const e of [record, fee, ...equity.issued]) {
      if ('dataset' in e.provenance && e.provenance.dataset) expect(e.provenance.dataset.datasetVersion).toBe(`analyze-boston-ckan.fy2026.${RESOURCE_2026.resourceId.toLowerCase()}`)
    }
  })

  it('a source handing out the same object on every call cannot reach the registry’s copy', async () => {
    const owned = cityProperty(PIDC, 2026, { tv: 640000 })
    const pool = [cityProperty('0303457001', 2026)]
    const source = fakeCitywide({ byParcelId: () => ({ status: 'found', property: owned }), cohort: () => ({ pool, scope: 'same-land-use', complete: true }) })
    const registry = createDonnaRegistry({ ids: sequentialIds('b2b'), citywide: source, dataset: onceDataset() })
    const state = confirmed()
    result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PIDC } }), state))
    pool.push(owned)
    pool[0].tv = 1
    const fee = result(await registry.execute(call('atbEntryFee', { parcelId: PIDC, fiscalYear: 2026 }), state)).issued[0]
    expect(fee.type === 'appeal-fee' && fee.data.assessedValue).toBe(640000)
  })

  it('a malformed or mismatched source record is a source failure, never a subject', async () => {
    for (const property of [{ ...cityProperty(PIDC), tv: 'lots' }, { ...cityProperty(PIDC), pid: '0303456999' }, { pid: PIDC }]) {
      const registry = createDonnaRegistry({ ids: sequentialIds('b2c'), citywide: fakeCitywide({ byParcelId: () => ({ status: 'found', property: property as never }) }), dataset: onceDataset() })
      const o = result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PIDC } }), caseState({ status: 'collecting', parcel: { status: 'none' } }) as CaseState))
      expect(o.result.result.status).toBe('unavailable')
      expect(o.issued.map((e) => e.type)).toEqual(['parcel-lookup-outcome'])
    }
  })

  it('a repeated lookup establishes the new record for later tools, and earlier evidence keeps its content', async () => {
    let served = cityProperty(PIDC, 2026, { tv: 640000, yr: 1910 })
    const registry = createDonnaRegistry({ ids: sequentialIds('b2d'), citywide: fakeCitywide({ byParcelId: () => ({ status: 'found', property: served }) }), dataset: onceDataset() })
    const state = confirmed()
    const first = result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PIDC } }), state))
    const firstRecord = first.issued.find((e) => e.type === 'property-record')!
    const firstCopy = JSON.stringify(firstRecord)
    served = { ...served, tv: 655000, yr: 2000 }
    const second = result(await registry.execute(call('lookupParcel', { fiscalYear: 2026, query: { by: 'parcel-id', parcelId: PIDC } }), state))
    const secondRecord = second.issued.find((e) => e.type === 'property-record')!
    expect(secondRecord.evidenceId).not.toBe(firstRecord.evidenceId)
    expect(JSON.stringify(registry.store(state.investigationId).get(firstRecord.evidenceId))).toBe(firstCopy)
    const fee = result(await registry.execute(call('atbEntryFee', { parcelId: PIDC, fiscalYear: 2026 }), state)).issued[0]
    expect(fee.type === 'appeal-fee' && fee.data.assessedValue).toBe(655000)
  })
})
