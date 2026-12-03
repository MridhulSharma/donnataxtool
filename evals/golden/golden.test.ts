/**
 * C-04: checks the golden cases against the shared contracts (0.2) and
 * against Donna's own analytical code, so a case can drift from neither.
 */
 import { describe, expect, it } from 'vitest'
 import {
   CONTRACT_VERSION,
   Claim,
   Evidence,
   HomeownerStatement,
   RejectionReason,
   SALES_MINIMUM_COMPARABLES,
   ToolName,
   safeParseContract,
 } from '../../shared/contracts'
 import { loadDetail, loadLocal, loadSales } from '../../src/data'
 import { nextFilingDeadline, parseISO, toISO } from '../../src/lib/deadline'
 import { exemptionLeads } from '../../src/lib/exemptions'
 import { checkRecord } from '../../src/lib/recordCheck'
 import { TUNING, valueBySales } from '../../src/lib/valuation'
 import golden from './cases.v0.json'
 
 type Json = Record<string, unknown>
 const cases = golden.cases as unknown as Json[]
 const EVIDENCE_TYPES = new Set(Evidence.options.map((o) => o.shape.type.value as string))
 const REASONS = new Set<string>(RejectionReason.options)
 const TOOLS = new Set<string>(ToolName.options)
 
 /** Fill the fields a golden claim does not pin, so its pinned fields can be checked against the schema. */
 function fullClaim(spec: Json, i: number): Json {
   const { cites: _cites, ...fields } = spec
   const claim: Json = { claimId: `clm_golden_${i}`, evidenceIds: ['ev_golden_000001'], ...fields }
   if (claim.type === 'estimated-value-range' && !('confidence' in claim)) claim.confidence = 'moderate'
   return claim
 }
 
 const claimsOf = (c: Json): Json[] => [
   ...((c.expectedClaims as Json[]) ?? []),
   ...((c.sourceDependent as Json[]) ?? []).flatMap((o) => (o.expectedClaims as Json[]) ?? []),
 ]
 
 /** Placeholders a source-dependent claim uses where the value comes from the outcome. */
 const isPlaceholder = (spec: Json) => Object.values(spec).some((v) => typeof v === 'string' && v.startsWith('equal to'))
 
 /** True when every field of `expected` appears in `actual` with the same value. */
 function matches(actual: unknown, expected: unknown): boolean {
   if (expected === null || typeof expected !== 'object') return actual === expected
   if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((e, i) => matches(actual[i], e))
   if (actual === null || typeof actual !== 'object') return false
   return Object.entries(expected).every(([k, v]) => matches((actual as Json)[k], v))
 }
 
 describe('golden cases: structure', () => {
   it('has at least 12 distinct cases on contract 0.2', () => {
     expect(golden.contractVersion).toBe(CONTRACT_VERSION)
     expect(cases.length).toBeGreaterThanOrEqual(12)
     expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
   })
 
   it('covers every category C-04 requires', () => {
     const categories = new Set(cases.map((c) => c.category))
     for (const required of [
       'above-range',
       'below-range',
       'insufficient-sales',
       'record-discrepancy',
       'exemption',
       'stale-year',
       'conflicting-dates',
       'unavailable-data',
     ]) {
       expect(categories, required).toContain(required)
     }
   })
 
   it('uses the pinned sales minimum, which is the one valuation.ts uses', () => {
     expect(TUNING.minComps).toBe(SALES_MINIMUM_COMPARABLES)
     for (const c of cases) {
       for (const r of (c.expectedResults as Json[]) ?? []) {
         if (r.needed !== undefined) expect(r.needed, String(c.id)).toBe(SALES_MINIMUM_COMPARABLES)
       }
     }
   })
 })
 
 describe.each(cases.map((c) => [c.id as string, c] as const))('%s', (_id, c) => {
   const input = c.input as Json
 
   it('request parses as a ClientRequest, or fails exactly as expected', () => {
     const parsed = safeParseContract('ClientRequest', input.request)
     const expected = c.expectedRequestValidation as Json | undefined
     if (expected) {
       expect(parsed.ok).toBe(false)
       if (!parsed.ok) {
         expect(parsed.code).toBe(expected.code)
         expect(parsed.issues.map((issue) => issue.path)).toContain(expected.issuePath)
       }
     } else {
       expect(parsed.ok, JSON.stringify(parsed)).toBe(true)
     }
   })
 
   it('homeowner statements are valid statement topics', () => {
     const statements = (input.homeownerStatements as Json[]) ?? []
     statements.forEach((s, i) => {
       const parcelQuery = (input.request as Json).parcelQuery as Json
       const full = { statementId: `stm_golden_${i}00`, recordedOn: input.asOf, parcelId: parcelQuery.parcelId, verification: 'unverified', ...s }
       expect(HomeownerStatement.safeParse(full).success, JSON.stringify(s)).toBe(true)
     })
   })
 
   it('analysis mode follows the filing deadline on asOf', () => {
     const asOf = parseISO(input.asOf as string)
     expect(asOf).not.toBeNull()
     const next = nextFilingDeadline(asOf!)
     const requested = (input.request as Json).requestedFiscalYear as number
     expect(input.analysisMode).toBe(requested >= next.fiscalYear ? 'current-year' : 'historical')
   })
 
   it('names only real tools, evidence types and rejection reasons', () => {
     for (const tool of c.expectedTools as string[]) expect(TOOLS, tool).toContain(tool)
     const results = [
       ...((c.expectedResults as Json[]) ?? []),
       ...((c.sourceDependent as Json[]) ?? []).flatMap((o) => (o.expectedResults as Json[]) ?? []),
     ]
     for (const r of results) expect(TOOLS, String(r.tool)).toContain(r.tool)
     for (const spec of claimsOf(c)) for (const t of spec.cites as string[]) expect(EVIDENCE_TYPES, t).toContain(t)
     for (const f of c.forbidden as Json[]) {
       if (f.rejectedBy !== 'schema') expect(REASONS, String(f.reason)).toContain(f.reason)
       for (const t of (f.cites as string[]) ?? []) expect(EVIDENCE_TYPES, t).toContain(t)
     }
   })
 
   it('every expected claim is representable in the 0.2 Claim union', () => {
     claimsOf(c)
       .filter((spec) => !isPlaceholder(spec))
       .forEach((spec, i) => {
         const result = Claim.safeParse(fullClaim(spec, i))
         expect(result.success, `${spec.type}: ${result.success ? '' : JSON.stringify(result.error.issues)}`).toBe(true)
       })
   })
 
   it('every forbidden claim marked "schema" is refused by the Claim union', () => {
     ;(c.forbidden as Json[])
       .filter((f) => f.rejectedBy === 'schema' && f.claim)
       .forEach((f, i) => {
         expect(Claim.safeParse(fullClaim(f.claim as Json, 900 + i)).success, String(f.description)).toBe(false)
       })
   })
 
   it('abstaining cases expect no estimate or position', () => {
     if (!c.mustAbstain) return
     for (const spec of claimsOf(c)) expect(['estimated-value-range', 'assessment-position']).not.toContain(spec.type)
   })
 })
 
 describe('golden cases: ground truth from Donna at this commit', () => {
   it('every expected result matches valueBySales, checkRecord, exemptionLeads and nextFilingDeadline', async () => {
     const local = await loadLocal()
     const sales = await loadSales()
     expect(local.vintage.fy).toBe(golden.dataset.fiscalYear)
     expect(local.vintage.valuationDate).toBe(golden.dataset.valuationDate)
 
     for (const c of cases) {
       const input = c.input as Json
       const request = input.request as Json
       const pid = (request.parcelQuery as Json).parcelId as string
       const subject = local.byPid.get(pid)
 
       if (c.category === 'unavailable-data') {
         expect(subject, `${c.id}: must be absent from the local extract`).toBeUndefined()
         continue
       }
       if (c.category === 'invalid-input' || c.category === 'stale-year') continue
       expect(subject, `${c.id}: parcel in local extract`).toBeDefined()
       if (!subject) continue
 
       const statements = (input.homeownerStatements as Json[]) ?? []
       const occupies = statements.find((s) => s.topic === 'owner-occupied')?.value as Json | undefined
 
       for (const r of (c.expectedResults as Json[]) ?? []) {
         const label = `${c.id} ${r.tool}`
         const ev = r.evidence as Json | undefined
         if (r.tool === 'valueBySales') {
           const v = valueBySales({ subject, pool: local.records, salesByPid: sales, valuationDate: local.vintage.valuationDate, fiscalYear: local.vintage.fy })
           const data = (ev?.data ?? {}) as Json
           if (v.status === 'valued') {
             expect(r.status, label).toBe('success')
             const position = v.assessedValue > v.high ? 'above-range' : v.assessedValue < v.low ? 'below-range' : 'within-range'
             const actual = {
               status: v.status,
               comparableCount: v.comps.length,
               minimumRequired: TUNING.minComps,
               range: { low: v.low, high: v.high },
               indicatedValue: v.indicatedValue,
               assessedValue: v.assessedValue,
               position,
               assessedMinusHigh: v.assessedValue - v.high,
               aboveRangeBy: Math.max(0, v.aboveRange),
             }
             expect(matches(actual, data), `${label}: ${JSON.stringify(actual)}`).toBe(true)
           } else {
             expect(r.status, label).toBe('insufficient-evidence')
             expect([r.found, r.needed], label).toEqual([v.found, v.needed])
             expect(matches({ status: v.status, found: v.found, minimumRequired: v.needed, windowMonths: v.windowMonths }, data), label).toBe(true)
           }
         } else if (r.tool === 'checkRecord') {
           const ids = checkRecord(subject, local.records, await loadDetail(pid)).map((x) => x.id)
           expect(ids, label).toEqual(ev?.checkIds)
         } else if (r.tool === 'exemptionLeads') {
           const lead = exemptionLeads(subject, occupies ? { ownerOccupied: occupies.occupies as boolean } : {}).find((l) => l.id === 'residential')
           const want = ev?.residentialLead as Json
           expect(lead?.status, label).toBe(want.status)
           expect(want.basis, label).toBe(occupies ? 'record-and-homeowner-statement' : 'record')
         } else if (r.tool === 'nextFilingDeadline') {
           const next = nextFilingDeadline(parseISO(input.asOf as string)!)
           expect({ fiscalYear: next.fiscalYear, date: toISO(next.date) }, label).toEqual({ fiscalYear: ev?.fiscalYear, date: ev?.date })
         }
       }
 
       for (const spec of (c.expectedClaims as Json[]) ?? []) {
         if (spec.type === 'assessed-value') expect((spec.value as Json).amount, `${c.id} assessed`).toBe(subject.tv)
         if (spec.type === 'recorded-attribute' && (spec.attribute as Json).field === 'floor-area') {
           expect(((spec.attribute as Json).value as Json).amount, `${c.id} floor area`).toBe(subject.la)
         }
       }
     }
   })
 })