import { describe, expect, it } from 'vitest'
import { ATB_MUNICIPAL_TRANSFER_FEE, atbEntryFee as fee } from '../../../src/lib/legal'
import { assess as assessCore } from '../../../src/lib/assess'
import { checkRecord as checkRecordCore } from '../../../src/lib/recordCheck'
import type { Evidence, ToolResult } from '../../../shared/contracts'
import { checkClaim } from '../../verification/deterministic'
import type { CitywideSource } from '../citywide'
import { onceDataset } from '../dataset'
import { sequentialIds } from '../ids'
import { EvidenceLedger } from '../ledger'
import { INVESTIGATION, RESOURCE_2026, SESSION, caseState, cityProperty, fakeCitywide, nextCallId, type Json } from '../testkit'
import type { RegistryOutcome } from '../types'
import { createDonnaRegistry } from '.'
import { checkItem } from './analysis'

const dataset = onceDataset()

/** A case on one confirmed parcel, and a way to run tools in it. */
function session(parcelId: string, statePatch: Json = {}, citywide: CitywideSource | null = null) {
  const ledger = new EvidenceLedger(sequentialIds('tl'))
  const registry = createDonnaRegistry({ ledger, citywide, dataset })
  const state = (patch: Json = {}) =>
    caseState({ parcel: { status: 'confirmed', parcelId, confirmedOn: (statePatch.asOf as string) ?? '2026-12-02' }, ...statePatch, ...patch })
  const exec = async (tool: string, args?: Json, patch: Json = {}): Promise<Extract<RegistryOutcome, { kind: 'result' }>> => {
    const fy = (statePatch.requestedFiscalYear as number) ?? 2026
    const o = await registry.execute(
      { contractVersion: '0.2', toolCallId: nextCallId(), sessionId: SESSION, investigationId: INVESTIGATION, tool, args: args ?? (tool === 'nextFilingDeadline' ? {} : { parcelId, fiscalYear: fy }) },
      state(patch),
    )
    if (o.kind !== 'result') throw new Error(`${tool} refused: ${o.code}`)
    return o
  }
  return { exec, ledger, store: () => ledger.view(INVESTIGATION as never), state }
}

const principal = (o: { result: ToolResult; issued: readonly Evidence[] }) => {
  const r = o.result.result
  return r.status === 'success' && 'evidence' in r ? r.evidence[0] : o.issued[0]
}

const stm = (n: number, parcelId: string | null, topic: string, value: Json, recordedOn = '2026-12-02') => ({
  statementId: `stm_tool${String(n).padStart(6, '0')}`,
  recordedOn,
  parcelId,
  verification: 'unverified',
  topic,
  value,
})

describe('assess (equity, supporting material only)', () => {
  it('maps rates to whole cents and carries its standing caveats', async () => {
    const ds = await dataset()
    const subject = ds.byPid.get('2201042000')!
    const core = assessCore(subject, ds.records, { poolComplete: true })
    if (core.status !== 'scored') throw new Error('expected a scored comparison for this parcel')
    const e = principal(await session('2201042000').exec('assess'))
    if (e.type !== 'equity-comparison' || e.data.status !== 'scored') throw new Error('expected scored')
    expect([e.data.subjectRate, e.data.medianRate, e.data.rangeLowRate, e.data.rangeHighRate]).toEqual(
      [core.subjPsf, core.medPsf, core.lowPsf, core.highPsf].map((x) => Math.round(x * 100)),
    )
    expect([e.data.outOfLine, e.data.comparableCount, e.data.confidence, e.data.minimumRequired]).toEqual([core.outOfLine, core.compCount, core.confidence.level, 5])
    expect(e.limitations).toEqual(expect.arrayContaining(['equity-not-overvaluation', 'disproportionate-high-legal-bar']))
  })

  it('no floor area: insufficient, with nothing counted, citing the abstention record', async () => {
    const ds = await dataset()
    const subject = ds.records.find((r) => !r.la || r.la <= 200)!
    const o = await session(subject.pid).exec('assess')
    const r = o.result.result
    expect(r.status === 'insufficient-evidence' && [r.reason, r.found, r.needed]).toEqual(['no-floor-area', null, null])
    expect(o.issued[0].type === 'equity-comparison' && o.issued[0].data).toMatchObject({ status: 'insufficient-data', reason: 'no-floor-area', comparableCount: 0 })
    expect(r.status === 'insufficient-evidence' && r.evidenceIds).toEqual([o.issued[0].evidenceId])
  })

  it('a citywide subject is compared within its own table’s cohort, widened when thin, and says so', async () => {
    const subject = cityProperty('0303456000')
    const neighbours = Array.from({ length: 12 }, (_, i) => cityProperty(`03034570${String(i).padStart(2, '0')}`, 2026, { tv: 600000 + i * 5000, la: 1500 + i * 10, lu: i < 3 ? 'R1' : 'R2' }))
    const source = fakeCitywide({
      byParcelId: () => ({ status: 'found', property: subject }),
      cohort: (_r, _s, o) => ({ pool: o.widen ? neighbours : neighbours.filter((n) => n.lu === 'R1'), scope: o.widen ? 'zip-wide' : 'same-land-use', complete: false }),
    })
    const s = session('0303456000', {}, source)
    const e = principal(await s.exec('assess'))
    expect(source.asked).toEqual(['resources', 'byParcelId:2026:0303456000', 'cohort:2026:class', 'cohort:2026:wide'])
    expect(e.type === 'equity-comparison' && e.provenance.dataset).toMatchObject({ source: 'analyze-boston-ckan', resourceId: RESOURCE_2026.resourceId })
    if (e.type === 'equity-comparison' && e.data.status === 'scored') {
      expect(e.data.poolComplete).toBe(false)
      expect(e.limitations).toContain('pool-incomplete')
    }
  })

  it('a citywide subject gets no sales estimate (f07c)', async () => {
    const s = session('0303456000', {}, fakeCitywide({ byParcelId: () => ({ status: 'found', property: cityProperty('0303456000') }) }))
    expect((await s.exec('valueBySales')).result.result).toEqual({ status: 'unavailable', reason: 'no-sales-coverage', retryable: false, evidenceIds: [] })
  })

  it('a confirmed parcel no source can produce is a source failure, never an absence', async () => {
    const s = session('0303456000', {}, fakeCitywide({ byParcelId: () => ({ status: 'absent' }) }))
    expect((await s.exec('assess')).result.result).toEqual({ status: 'execution-error', code: 'source-unavailable', retryable: true })
  })
})

describe('checkRecord: structured facts equal to the figures the prose states', () => {
  it('jump and area-outlier facts', async () => {
    const ds = await dataset()
    let jump = false
    let outlier = false
    for (const subject of ds.records) {
      for (const check of checkRecordCore(subject, ds.records, ds.detail(subject.pid))) {
        const item = checkItem(check)
        if (item.checkId === 'jump' && !jump) {
          jump = true
          expect(check.title).toContain(`${item.changePercent}%`)
          expect(check.detail).toContain(`$${item.fromValue.toLocaleString('en-US')}`)
          expect(item.changePercent).toBe(Math.round(((item.toValue - item.fromValue) / item.fromValue) * 100))
        }
        if (item.checkId === 'area-outlier' && !outlier) {
          outlier = true
          expect(check.detail).toContain(`${item.typicalArea.toLocaleString('en-US')} sq ft`)
          expect(check.detail).toContain(`${item.recordedArea.toLocaleString('en-US')} sq ft`)
        }
      }
      if (jump && outlier) break
    }
    expect([jump, outlier]).toEqual([true, true])
  })

  it('GC-08: the jump the golden case expects, through the registry', async () => {
    const e = principal(await session('2201373000').exec('checkRecord'))
    expect(e.type === 'record-checks' && e.data.checks.map((c) => c.checkId)).toEqual(['jump'])
    expect(e.limitations).toContain('record-check-is-question')
  })
})

describe('rankGrounds', () => {
  it('reads its signals from evidence already issued, and cites it', async () => {
    const s = session('2201042000')
    const valuation = principal(await s.exec('valueBySales'))
    const checks = principal(await s.exec('checkRecord'))
    const o = await s.exec('rankGrounds')
    const r = o.result.result
    if (r.status !== 'success' || !('grounds' in r)) throw new Error('expected grounds')
    expect(r.inputs).toEqual([valuation.evidenceId, checks.evidenceId])
    expect(r.grounds.find((g) => g.basis === 'value')?.strength).toBe('likely') // GC-01 is above range
    expect(r.grounds.find((g) => g.basis === 'record')?.strength).toBe('possible')
    const disproportionate = r.grounds.find((g) => g.groundId === 'disproportionate')!
    expect(disproportionate.strength).not.toBe('likely')
    expect(disproportionate.cautionRequired).toBe(true)
  })

  it('with nothing yet run, no signal is invented', async () => {
    const o = await session('2201042000').exec('rankGrounds')
    const r = o.result.result
    if (r.status !== 'success' || !('grounds' in r)) throw new Error('expected grounds')
    expect(r.inputs).toEqual([])
    expect(r.grounds.find((g) => g.basis === 'value')?.strength).toBe('unlikely')
  })

  it('statements it reads are issued as unverified evidence and cited', async () => {
    const s = session('2201042000', { homeownerStatements: [stm(1, '2201042000', 'record-wrong', { field: 'floor-area' }), stm(2, '2201042000', 'value-too-high', { believes: true })] })
    const o = await s.exec('rankGrounds')
    const r = o.result.result
    if (r.status !== 'success' || !('grounds' in r)) throw new Error('expected grounds')
    expect(o.issued.map((e) => e.type)).toEqual(['homeowner-statement', 'homeowner-statement'])
    expect(r.inputs).toEqual(o.issued.map((e) => e.evidenceId))
    expect(r.grounds.find((g) => g.basis === 'record')?.strength).toBe('likely')
  })
})

describe('exemptionLeads', () => {
  it('GC-10: the residential lead rests on the record and the statement, which is issued and cited', async () => {
    const s = session('2201162000', { homeownerStatements: [stm(1, '2201162000', 'owner-occupied', { occupies: true })] })
    const o = await s.exec('exemptionLeads')
    const leads = principal(o)
    if (leads.type !== 'exemption-leads' || leads.provenance.kind !== 'deterministic-calculation') throw new Error('expected leads')
    expect(leads.data.leads[0]).toEqual({ leadId: 'residential', status: 'missing', basis: 'record-and-homeowner-statement' })
    expect(leads.data.leads.slice(1).every((l) => l.basis === 'general-information' && l.status === 'worth-checking')).toBe(true)
    expect(leads.data.eligibilityDetermined).toBe(false)
    const statement = o.issued.find((e) => e.type === 'homeowner-statement')!
    expect(leads.provenance.inputs).toEqual([statement.evidenceId])
    expect(s.store().get(statement.evidenceId)).toBe(statement)
  })

  it('without a statement the basis is the record alone', async () => {
    const leads = principal(await session('2201162000').exec('exemptionLeads'))
    expect(leads.type === 'exemption-leads' && leads.data.leads[0].basis).toBe('record')
  })
})

describe('atbEntryFee', () => {
  it('is the Board’s schedule applied to the assessed value, never the $65 transfer fee', async () => {
    const ds = await dataset()
    const e = principal(await session('2201042000').exec('atbEntryFee'))
    if (e.type !== 'appeal-fee') throw new Error('expected fee')
    expect(e.data).toEqual({ assessedValue: ds.byPid.get('2201042000')!.tv, amount: fee(ds.byPid.get('2201042000')!.tv).amount })
    expect(e.data.amount).not.toBe(ATB_MUNICIPAL_TRANSFER_FEE)
    expect(e.provenance.kind === 'deterministic-calculation' && e.provenance.legalSource?.legalSourceId).toBe('legal.atbEntryFee')
  })
})

describe('nextFilingDeadline', () => {
  it.each([
    ['2026-12-02', 2027, '2027-02-01', '2027-02-01', false],
    ['2027-01-05', 2027, '2027-02-01', '2027-02-01', false],
    ['2027-02-01', 2027, '2027-02-01', '2027-02-01', false],
    ['2027-02-02', 2028, '2028-02-01', '2028-02-01', false],
    ['2026-01-15', 2026, '2026-02-02', '2026-02-01', true],
  ])('on %s it is FY%i, due %s', async (asOf, fiscalYear, deadline, nominal, rolled) => {
    const fy = Number(asOf.slice(0, 4)) + (asOf.slice(5) > '02-01' ? 1 : 0)
    const s = session('2201042000', { asOf, requestedFiscalYear: fy, analysisMode: 'current-year' })
    const e = principal(await s.exec('nextFilingDeadline'))
    if (e.type !== 'filing-deadline') throw new Error('expected a deadline')
    expect(e.scope).toEqual({ kind: 'fiscal-year', fiscalYear })
    expect(e.data).toEqual({ deadline, nominal, rolled, cutoff: { hour: 17, timeZone: 'America/New_York' }, timing: 'upcoming', computedFrom: asOf })
  })

  it('GC-12: the claim the golden case expects passes C-02 against the registry’s store', async () => {
    const s = session('2201042000')
    const e = principal(await s.exec('nextFilingDeadline'))
    const claim = { claimId: 'clm_tools0001', evidenceIds: [e.evidenceId], type: 'filing-deadline', fiscalYear: 2027, date: '2027-02-01', dateType: 'abatement-filing-deadline', basis: 'due-date-of-first-actual-bill', timeZone: 'America/New_York', timing: 'upcoming', confirmOnBill: true }
    expect(checkClaim(claim as never, s.store(), s.state()).verdict).toBe('pass')
    expect(checkClaim({ ...claim, date: '2027-03-15' } as never, s.store(), s.state()).verdict).toBe('reject')
  })

  it('A-03: the agent and the manual app state the same deadline for every fiscal year', async () => {
    const { filingDeadlineForFiscalYear, nextFilingDeadline, parseISO, toISO } = await import('../../../src/lib/deadline')
    for (const asOf of ['2024-12-01', '2025-02-03', '2025-02-04', '2026-02-02', '2026-02-03', '2026-12-04', '2030-12-31', '2031-02-03']) {
      const s = session('2201042000', { asOf, requestedFiscalYear: nextFilingDeadline(parseISO(asOf)!).fiscalYear, analysisMode: 'current-year' })
      const e = principal(await s.exec('nextFilingDeadline'))
      if (e.type !== 'filing-deadline') throw new Error('expected a deadline')
      const core = nextFilingDeadline(parseISO(asOf)!)
      const own = filingDeadlineForFiscalYear(core.fiscalYear)
      expect([e.scope, e.data.deadline]).toEqual([{ kind: 'fiscal-year', fiscalYear: core.fiscalYear }, toISO(core.date)])
      expect(own.status === 'determined' && toISO(own.date)).toBe(e.data.deadline)
      // The presumed basis: the bill is never consulted, so it must still be confirmed.
      expect(e.limitations).toEqual(expect.arrayContaining(['confirm-date-on-bill', 'holidays-not-modelled']))
    }
  })
})

describe('appealTimeline: from the filing date, never from the deadline', () => {
  const current = { requestedFiscalYear: 2027, analysisMode: 'current-year' }

  it('no filing date: an awaiting record, cited by filing-date-required, with no dates at all', async () => {
    const o = await session('2201042000', { ...current, asOf: '2027-01-05' }).exec('appealTimeline')
    expect(o.result.result).toEqual({ status: 'insufficient-evidence', reason: 'filing-date-required', found: null, needed: null, evidenceIds: [o.issued[0].evidenceId] })
    expect(o.issued[0].type === 'appeal-timeline' && o.issued[0].data).toEqual({ status: 'awaiting-filing-date' })
  })

  it('f11c: filed 2027-01-20, deemed denied 2027-04-20, petition by 2027-07-20', async () => {
    const s = session('2201042000', { ...current, asOf: '2027-01-21', homeownerStatements: [stm(1, '2201042000', 'filed-on', { date: '2027-01-20' }, '2027-01-21')] })
    const o = await s.exec('appealTimeline')
    const e = principal(o)
    expect(e.type === 'appeal-timeline' && e.data).toEqual({ status: 'computed', filedOn: '2027-01-20', deemedDeniedOn: '2027-04-20', writtenDenialOn: null, atbPetitionBy: '2027-07-20', atbCountedFrom: 'deemed-denial' })
    expect(e.limitations).toContain('unverified-homeowner-statement')
    expect(o.issued.map((x) => x.type)).toEqual(['appeal-timeline', 'homeowner-statement'])
    expect(e.type === 'appeal-timeline' && e.provenance.inputs).toEqual([o.issued[1].evidenceId])
  })

  it('a written denial starts the Board’s clock instead', async () => {
    const s = session('2201042000', {
      ...current,
      asOf: '2027-03-10',
      homeownerStatements: [stm(1, '2201042000', 'filed-on', { date: '2027-01-20' }, '2027-01-21'), stm(2, '2201042000', 'written-denial-on', { date: '2027-03-01' }, '2027-03-02')],
    })
    const e = principal(await s.exec('appealTimeline'))
    expect(e.type === 'appeal-timeline' && e.data).toMatchObject({ writtenDenialOn: '2027-03-01', atbPetitionBy: '2027-06-01', atbCountedFrom: 'written-denial' })
  })

  it('a filing date after asOf is not a filing; a denial before the filing is not used', async () => {
    const future = session('2201042000', { ...current, asOf: '2027-01-05', homeownerStatements: [stm(1, '2201042000', 'filed-on', { date: '2027-01-30' }, '2027-01-05')] })
    expect((await future.exec('appealTimeline')).result.result.status).toBe('insufficient-evidence')
    const early = session('2201042000', {
      ...current,
      asOf: '2027-03-10',
      homeownerStatements: [stm(1, '2201042000', 'filed-on', { date: '2027-01-20' }, '2027-01-21'), stm(2, '2201042000', 'written-denial-on', { date: '2027-01-10' }, '2027-03-02')],
    })
    const e = principal(await early.exec('appealTimeline'))
    expect(e.type === 'appeal-timeline' && e.data).toMatchObject({ writtenDenialOn: null, atbCountedFrom: 'deemed-denial' })
  })

  it('A-03 round 2: a notice received after the deemed-denial date is kept, never dropped for an assumed inaction', async () => {
    // Filed 2027-01-20 (deemed denied 2027-04-20 if the assessors did nothing). A notice
    // RECEIVED 2027-05-03 may carry a decision dated, say, 2027-03-01, whose true petition
    // deadline is 2027-06-01. Round 1 dropped the notice and published 2027-07-20.
    const s = session('2201042000', {
      ...current,
      asOf: '2027-05-10',
      homeownerStatements: [stm(1, '2201042000', 'filed-on', { date: '2027-01-20' }, '2027-01-21'), stm(2, '2201042000', 'written-denial-on', { date: '2027-05-03' }, '2027-05-05')],
    })
    const o = await s.exec('appealTimeline')
    const e = principal(o)
    // The contract's receipt-counted arithmetic: 2027-08-03 is a Tuesday, so no roll.
    expect(e.type === 'appeal-timeline' && e.data).toEqual({ status: 'computed', filedOn: '2027-01-20', deemedDeniedOn: '2027-04-20', writtenDenialOn: '2027-05-03', atbPetitionBy: '2027-08-03', atbCountedFrom: 'written-denial' })
    expect(o.issued.map((x) => x.type)).toEqual(['appeal-timeline', 'homeowner-statement', 'homeowner-statement'])
    // Neither milestone can be verified from it.
    const base = { evidenceIds: [e.evidenceId], type: 'appeal-timeline', parcelId: '2201042000', fiscalYear: 2027, timeZone: 'America/New_York' }
    for (const c of [
      { ...base, claimId: 'clm_tools0101', milestone: 'atb-petition-deadline', date: '2027-08-03', countedFrom: 'written-denial' },
      { ...base, claimId: 'clm_tools0102', milestone: 'deemed-denial', date: '2027-04-20', countedFrom: 'filing-date' },
    ]) {
      const r = checkClaim(c as never, s.store(), s.state())
      expect([r.verdict, r.reasons]).toEqual(['reject', ['unsupported-conclusion']])
    }
  })
})
