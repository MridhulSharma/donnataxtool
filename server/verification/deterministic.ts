/**
 * C-02: the deterministic claim verifier.
 *
 * Implements the `DeterministicVerifier` seam from shared/contracts. Every
 * claim an agent wants to publish is checked here against the trusted evidence
 * store for its investigation and against the law as src/lib encodes it. No
 * model is called and no network is used: the same input always gives the
 * same verdict.
 *
 * What is checked, per claim (AGENT_CONTRACTS.md §11, AGENT_HANDOFF.md):
 *   1. every cited evidence id resolves in the store, for this investigation
 *      (otherwise `unknown-evidence` + `fabricated-source`);
 *   2. the claim rests on a kind of evidence that can support it
 *      (otherwise `unsupported-conclusion`);
 *   3. parcel and fiscal year agree with the evidence and with the case
 *      (`wrong-parcel`, `wrong-fiscal-year`);
 *   4. every typed value equals the evidence value (`mismatched-value`), every
 *      date equals the evidence date and the law (`invalid-date`), every
 *      conclusion is the one the evidence supports (`unsupported-conclusion`),
 *      and nothing is estimated from an abstention (`insufficient-evidence`);
 *   5. deadlines, timelines and fees are recomputed with deadline.ts and
 *      legal.ts, so evidence that disagrees with the law is caught too.
 *
 * Prose (`explanation`) is not read here. That is C-03's job, and a semantic
 * pass can never override a rejection from this layer (the schema enforces it).
 *
 * It fails closed in one of two ways, and never with a pass: if checking
 * throws or the result would not parse, the result is `unavailable`, which can
 * never publish; if not even that can be built (the input breaks a
 * precondition of createDeterministicVerifier), it throws
 * `VerifierUnavailableError`, which the caller treats as `unavailable`.
 */
import {
  CONTRACT_VERSION,
  DIGEST_METHOD,
  contentDigest,
  safeParseContract,
  type CaseState,
  type Claim,
  type ClaimFinding,
  type DeterministicVerifier,
  type Evidence,
  type RejectionReason,
  type TrustedEvidenceStore,
} from '../../shared/contracts'
import { appealTimeline, filingDeadlineForFiscalYear, nextFilingDeadline, parseISO, reportedDenialArithmetic, toISO, type CalendarDay } from '../../src/lib/deadline'
import { atbEntryFee, FILING_CUTOFF_HOUR_ET } from '../../src/lib/legal'

export const VERIFIER_VERSION = 'c02-0.2.0'

type EvidenceType = Evidence['type']
type Of<T extends EvidenceType> = Extract<Evidence, { type: T }>

/** The verdict on one claim, before it is turned into a finding. */
export interface ClaimCheck {
  verdict: 'pass' | 'reject'
  reasons: RejectionReason[]
  /** The evidence resolved from the store and consulted, in citation order. */
  consulted: Evidence[]
}

/**
 * The evidence each claim type may rest on (AGENT_CONTRACTS.md §5 and §7, the
 * C-02 table in AGENT_HANDOFF.md). A claim citing anything else is
 * `unsupported-conclusion`, even if the id resolves.
 */
export function supportingTypes(claim: Claim): readonly EvidenceType[] {
  switch (claim.type) {
    case 'assessed-value':
    case 'recorded-attribute':
      return ['property-record']
    case 'estimated-value-range':
    case 'difference-above-range':
      return ['sales-valuation']
    case 'comparable-count':
    case 'assessment-position':
      return [claim.analysis === 'equity' ? 'equity-comparison' : 'sales-valuation']
    case 'record-discrepancy':
      return ['record-checks']
    case 'exemption-lead':
      return ['exemption-leads']
    case 'filing-deadline':
      return ['filing-deadline']
    case 'appeal-timeline':
      return ['appeal-timeline']
    case 'appeal-fee':
      return ['appeal-fee']
    case 'legal-fact':
      return ['legal-fact']
    case 'homeowner-statement':
      return ['homeowner-statement']
    case 'insufficient-evidence':
      return claim.subject === 'sales-valuation'
        ? ['sales-valuation', 'property-record']
        : claim.subject === 'equity-comparison'
          ? ['equity-comparison']
          : ['appeal-timeline']
    case 'parcel-lookup-outcome':
      return ['parcel-lookup-outcome']
  }
}

/**
 * The fiscal year's presumed deadline (deadline.ts, basis presumed-february-1):
 * the same function the deadline tool and the manual app use. Null outside the
 * contract's fiscal-year range, which no lawful deadline can match.
 */
const deadlineForYear = (fy: number): string | null => {
  if (!Number.isInteger(fy) || fy < 2000 || fy > 2100) return null
  const d = filingDeadlineForFiscalYear(fy)
  return d.status === 'determined' ? toISO(d.date) : null
}
const day = (iso: string): CalendarDay | null => parseISO(iso)

/**
 * The fiscal year of the one deadline that may differ from the investigation's: in a historical
 * investigation, the next filing deadline, recomputed here from the case's own day with
 * deadline.nextFilingDeadline. It must be later than the requested year (its deadline has passed).
 * Null when no such exception applies.
 */
function nextDeadlineYear(state: CaseState): number | null {
  if (state.analysisMode !== 'historical') return null
  const today = day(state.asOf)
  if (!today) return null
  const next = nextFilingDeadline(today).fiscalYear
  return next > state.requestedFiscalYear ? next : null
}

/** The confirmed parcel of the case, if there is one. */
function caseParcel(state: CaseState): string | null {
  return state.parcel.status === 'none' ? null : state.parcel.parcelId
}

/** Check one claim. Exported so C-01 can test each rule directly. */
export function checkClaim(claim: Claim, store: TrustedEvidenceStore, state: CaseState): ClaimCheck {
  const reasons = new Set<RejectionReason>()
  const reject = (r: RejectionReason) => reasons.add(r)
  const done = (consulted: Evidence[]): ClaimCheck => ({
    verdict: reasons.size ? 'reject' : 'pass',
    reasons: [...reasons],
    consulted,
  })

  // 1. Resolve every citation in this investigation's store. A well-formed id proves nothing.
  const consulted: Evidence[] = []
  for (const id of claim.evidenceIds) {
    const ev = store.get(id)
    if (!ev || ev.investigationId !== state.investigationId || ev.evidenceId !== id) {
      reject('unknown-evidence')
      reject('fabricated-source')
    } else if (!consulted.includes(ev)) {
      consulted.push(ev)
    }
  }
  if (reasons.size) return done(consulted)

  // 2. The claim must rest on evidence of a kind that can support it.
  const allowed = supportingTypes(claim)
  if (consulted.some((e) => !allowed.includes(e.type))) {
    reject('unsupported-conclusion')
    return done(consulted)
  }
  // `first(type)` reads from `view`, which step 4 rotates so that every cited item is checked, not just the first.
  let view = consulted
  const first = <T extends EvidenceType>(t: T): Of<T> | undefined => view.find((e): e is Of<T> => e.type === t)

  // 3. Parcel and fiscal year: the claim, its evidence and the case must agree. (A claim that names a
  //    parcel always cites parcel-scoped evidence, so claim-vs-case follows from the two evidence checks.)
  //    Every non-general evidence item is held to the investigation's year on its own, whether or not the
  //    claim carries a fiscal year, so no citation can bring in another year's figures.
  const parcel = caseParcel(state)
  const claimParcel = 'parcelId' in claim ? claim.parcelId : null
  const claimYear = 'fiscalYear' in claim ? claim.fiscalYear : null
  const nextYear = nextDeadlineYear(state)
  for (const ev of consulted) {
    if (ev.scope.kind === 'parcel' && claimParcel !== null && ev.scope.parcelId !== claimParcel) reject('wrong-parcel')
    if (ev.scope.kind === 'parcel' && parcel !== null && ev.scope.parcelId !== parcel) reject('wrong-parcel')
    if (ev.scope.kind === 'general') continue
    if (claimYear !== null && ev.scope.fiscalYear !== claimYear) reject('wrong-fiscal-year')
    const nextDeadline = ev.type === 'filing-deadline' && ev.provenance.calculation === 'deadline.nextFilingDeadline' && ev.scope.fiscalYear === nextYear
    if (ev.scope.fiscalYear !== state.requestedFiscalYear && !nextDeadline) reject('wrong-fiscal-year')
  }
  // A filing deadline may be for another year than the one under analysis only as the next deadline in a
  // historical investigation (AGENT_CONTRACTS.md, analysisMode); every other claim is for the case's year.
  if (claimYear !== null && claimYear !== state.requestedFiscalYear) {
    const nextDeadline =
      claim.type === 'filing-deadline' &&
      claimYear === nextYear &&
      consulted.every((e) => e.type === 'filing-deadline' && e.provenance.calculation === 'deadline.nextFilingDeadline')
    if (!nextDeadline) reject('wrong-fiscal-year')
  }
  // Once the year is wrong, its dates and values are wrong as a consequence; report the cause, not every symptom.
  if (reasons.has('wrong-fiscal-year') || reasons.has('wrong-parcel')) return done(consulted)

  // 4–5. Values, dates and conclusions, per claim type. Run once with each cited item in front, so a claim
  //      citing two records that disagree is rejected whatever order the citations come in.
  const checkValues = (): void => {
    switch (claim.type) {
      case 'assessed-value': {
        const r = first('property-record')!
        if (claim.value.amount !== r.data.assessedTotal) reject('mismatched-value')
        if (claim.valuationDate !== r.data.valuationDate) reject('invalid-date')
        break
      }

      case 'recorded-attribute': {
        const r = first('property-record')!.data
        const a = claim.attribute
        const ok =
          a.field === 'floor-area'
            ? a.value.amount === r.floorArea && a.areaSource === r.areaSource
            : a.field === 'year-built'
              ? a.value === r.yearBuilt
              : a.field === 'condition'
                ? a.value === r.condition
                : a.value === r.residentialExemptionApplied
        if (!ok) reject('mismatched-value')
        break
      }

      case 'estimated-value-range':
      case 'comparable-count':
      case 'assessment-position':
      case 'difference-above-range': {
        if (claim.type === 'comparable-count' || claim.type === 'assessment-position') {
          if (claim.analysis === 'equity') {
            const q = first('equity-comparison')!.data
            if (q.status !== 'scored') {
              reject('insufficient-evidence')
              break
            }
            if (claim.type === 'comparable-count' && claim.value.count !== q.comparableCount) reject('mismatched-value')
            if (claim.type === 'assessment-position') {
              const position = q.subjectRate > q.rangeHighRate ? 'above-range' : q.subjectRate < q.rangeLowRate ? 'below-range' : 'within-range'
              if (claim.position !== position) reject('unsupported-conclusion')
            }
            break
          }
        }
        const v = first('sales-valuation')!.data
        if (v.status !== 'valued') {
          reject('insufficient-evidence')
          break
        }
        if (claim.type === 'estimated-value-range') {
          if (claim.low.amount !== v.range.low || claim.high.amount !== v.range.high) reject('mismatched-value')
          if (claim.comparableCount !== v.comparableCount || claim.confidence !== v.confidence) reject('mismatched-value')
          if (claim.valuationDate !== v.valuationDate) reject('invalid-date')
        }
        if (claim.type === 'comparable-count' && claim.value.count !== v.comparableCount) reject('mismatched-value')
        if (claim.type === 'assessment-position' && claim.position !== v.position) reject('unsupported-conclusion')
        if (claim.type === 'difference-above-range' && (v.aboveRangeBy <= 0 || claim.value.amount !== v.aboveRangeBy)) reject('mismatched-value')
        break
      }

      case 'record-discrepancy': {
        const checks = first('record-checks')!.data.checks
        if (!checks.some((c) => c.checkId === claim.checkId)) reject('unsupported-conclusion')
        break
      }

      case 'exemption-lead': {
        const lead = first('exemption-leads')!.data.leads.find((l) => l.leadId === claim.leadId)
        if (!lead || lead.status !== claim.status) reject('unsupported-conclusion')
        break
      }

      case 'filing-deadline': {
        const ev = first('filing-deadline')!
        const d = ev.data
        const fy = ev.scope.fiscalYear
        // The evidence itself must agree with the law and with the case's day.
        const lawful =
          ev.provenance.calculation === 'deadline.nextFilingDeadline'
            ? (() => {
                const today = day(state.asOf)
                if (!today) return false
                const next = nextFilingDeadline(today)
                return next.fiscalYear === fy && toISO(next.date) === d.deadline
              })()
            : d.deadline === deadlineForYear(fy)
        if (!lawful || d.cutoff.hour !== FILING_CUTOFF_HOUR_ET || d.computedFrom !== state.asOf) reject('invalid-date')
        if (claim.date !== d.deadline) {
          // A date that is another year's deadline is a year error; anything else is a date error.
          const other = [fy - 2, fy - 1, fy + 1, fy + 2].some((y) => deadlineForYear(y) === claim.date)
          reject(other ? 'wrong-fiscal-year' : 'invalid-date')
        }
        if (claim.timing !== d.timing || claim.timing !== (d.deadline < state.asOf ? 'passed' : 'upcoming')) reject('invalid-date')
        break
      }

      case 'appeal-timeline': {
        const t = first('appeal-timeline')!.data
        if (t.status !== 'computed') {
          reject('unsupported-conclusion')
          break
        }
        // Recompute from the filing date (never from February 1) and compare,
        // with the same core functions the registry used.
        const filedOn = day(t.filedOn)
        const reportedOn = t.writtenDenialOn ? day(t.writtenDenialOn) : null
        let law: { deemedDeniedOn: string; atbPetitionBy: string; atbCountedFrom: string } | null = null
        let atbProvisional = false
        if (filedOn && reportedOn) {
          const r = reportedDenialArithmetic(filedOn, reportedOn)
          law = { deemedDeniedOn: toISO(r.deemedDeniedOn), atbPetitionBy: toISO(r.atbPetitionBy), atbCountedFrom: 'written-denial' }
        } else if (filedOn && !t.writtenDenialOn) {
          const c = appealTimeline({ filedOn })
          if (c.deemedDeniedOn && c.atbPetitionBy && c.atbCountedFrom) {
            law = { deemedDeniedOn: toISO(c.deemedDeniedOn), atbPetitionBy: toISO(c.atbPetitionBy), atbCountedFrom: c.atbCountedFrom }
            atbProvisional = c.atbPetitionUnresolved.length > 0
          }
        }
        const lawful =
          law !== null && law.deemedDeniedOn === t.deemedDeniedOn && law.atbPetitionBy === t.atbPetitionBy && law.atbCountedFrom === t.atbCountedFrom
        if (!lawful) reject('invalid-date')
        // A reported written denial is the day a notice was RECEIVED (contract
        // 0.2), while the appeal runs from the DATE OF THE DECISION (G.L. c. 59,
        // s. 65), which may be earlier. With a notice on record neither milestone
        // is established: the petition date counted from receipt can be later
        // than the true one, and the deemed-denial date presumes an inaction the
        // notice contradicts. Fail closed (docs/A03_DEADLINES.md, D-2).
        if (t.writtenDenialOn !== null) reject('unsupported-conclusion')
        // A petition date on a plain Saturday or a Suffolk-only holiday is a
        // conservative, PROVISIONAL last day: an unresolved reading could make
        // the true one later. Contract 0.2 cannot mark a milestone provisional,
        // so a claim stating it as THE last day is refused; the deemed-denial
        // milestone is unaffected (docs/A03_DEADLINES.md, D-4).
        if (claim.milestone === 'atb-petition-deadline' && atbProvisional) reject('unsupported-conclusion')
        const want =
          claim.milestone === 'deemed-denial'
            ? { date: t.deemedDeniedOn, countedFrom: 'filing-date' }
            : { date: t.atbPetitionBy, countedFrom: t.atbCountedFrom }
        if (claim.date !== want.date || claim.countedFrom !== want.countedFrom) reject('invalid-date')
        break
      }

      case 'appeal-fee': {
        const f = first('appeal-fee')!.data
        const law = atbEntryFee(f.assessedValue).amount
        if (law === null || f.amount !== law || claim.value.amount !== law) reject('mismatched-value')
        break
      }

      case 'legal-fact': {
        if (first('legal-fact')!.data.legalSourceId !== claim.legalSourceId) reject('unsupported-conclusion')
        break
      }

      case 'homeowner-statement': {
        const s = first('homeowner-statement')!.data
        if (s.topic !== claim.topic) reject('unsupported-conclusion') // its parcel is its scope's, checked above
        break
      }

      case 'insufficient-evidence': {
        if (claim.subject === 'sales-valuation') {
          // Every cited item must agree with the claim on its own, so mixed citations cannot hide a contradiction.
          const v = first('sales-valuation')
          const r = first('property-record')
          if (v && v.data.status === 'insufficient-sales') {
            if (claim.found !== v.data.found || claim.needed !== v.data.minimumRequired) reject('mismatched-value')
          } else if (v) {
            reject('insufficient-evidence') // cites a valuation that did value: there is no abstention to state
          }
          if (r && !r.provenance.dataset.hasSalePrices) {
            // No sales coverage: the record comes from a dataset without sale prices, and nothing is counted.
            if (claim.found !== null || claim.needed !== null) reject('mismatched-value')
          } else if (r && !v) {
            reject('unsupported-conclusion') // a record with sale prices, and no abstention, cannot show a lack of sales
          }
        } else if (claim.subject === 'equity-comparison') {
          const q = first('equity-comparison')!.data
          if (q.status !== 'insufficient-data') reject('insufficient-evidence')
          else if (q.reason === 'no-floor-area' ? claim.found !== null || claim.needed !== null : claim.found !== q.comparableCount || claim.needed !== q.minimumRequired) {
            reject('mismatched-value')
          }
        } else {
          const t = first('appeal-timeline')!.data
          if (t.status !== 'awaiting-filing-date') reject('unsupported-conclusion')
        }
        break
      }

      case 'parcel-lookup-outcome': {
        // Never stronger than the outcome: a local miss is not "not found" (f17b, f17c).
        const o = first('parcel-lookup-outcome')!.data
        if (claim.conclusion !== o.conclusion) {
          reject('unsupported-conclusion')
          break
        }
        if (claim.conclusion === 'requested-year-unavailable') {
          const held = [...new Set(o.sources.flatMap((s) => ('availableFiscalYears' in s ? s.availableFiscalYears : [])))].sort((a, b) => a - b)
          const said = [...claim.availableFiscalYears].sort((a, b) => a - b)
          if (held.length !== said.length || held.some((y, i) => y !== said[i])) reject('mismatched-value')
        }
        break
      }
    }
  }
  for (const ev of consulted) {
    view = [ev, ...consulted.filter((e) => e !== ev)]
    checkValues()
  }
  return done(consulted)
}

/** Options for the verifier: where its id and timestamp come from, so tests are reproducible. */
export interface VerifierOptions {
  /** A fresh `ver_…` id per result. */
  newVerificationId: () => string
  /** The current instant, ISO 8601 with offset. */
  now: () => string
}

/**
 * Thrown only when no valid VerificationResult can be built at all, so there is nothing to return but a refusal.
 * The caller (A-08) treats it exactly like a result with status `unavailable`: nothing publishes.
 */
export class VerifierUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'VerifierUnavailableError'
  }
}

/**
 * Build the C-02 verifier. The result covers the deterministic layer. If any
 * claim carries an explanation, the semantic layer is `unavailable` until C-03
 * rules on it, so such a result cannot pass on its own; with no prose it is
 * `not-run`.
 *
 * Fail-closed guarantee. The verifier returns a VerificationResult that parses,
 * or throws `VerifierUnavailableError`. It never returns an unchecked pass:
 *   - every result is checked against the VerificationResult schema before it
 *     is returned;
 *   - if checking the claims throws (the store, the law, a bug), or the result
 *     would not parse (for example more evidence than one message may bind,
 *     LIMITS.evidencePerMessage), the result is `unavailable` instead;
 *   - if even that cannot be built, it throws `VerifierUnavailableError`.
 *
 * Preconditions (the seam's schema): 1 to LIMITS.claimsPerMessage claims, each
 * plain JSON data with a well-formed claim id; a working id source and clock.
 * A claim that is plain data but malformed is not a violation: it is rejected
 * with `invalid-schema`. Input that breaks a precondition (an empty or
 * oversized batch, a claim that cannot be digested or has no valid id, an id
 * source or clock that throws or returns a bad value) has no valid result, so
 * the verifier throws `VerifierUnavailableError`.
 */
export function createDeterministicVerifier(options: VerifierOptions): DeterministicVerifier {
  return ({ claims, store, caseState }) => {
    // Everything that can throw runs inside a try. What the fallback needs is computed once, here, and reused.
    let base: Record<string, unknown> | null = null
    let claimBinding: { claimId: string; digest: string }[] | null = null
    let semantic: { status: 'unavailable' | 'not-run'; criticVersion: null } = { status: 'unavailable', criticVersion: null }

    try {
      base = {
        contractVersion: CONTRACT_VERSION,
        verificationId: options.newVerificationId(),
        investigationId: caseState.investigationId,
        claimIds: claims.map((c) => c.claimId),
        checkedAt: options.now(),
      }
      semantic = claims.some((c) => c.explanation) ? { status: 'unavailable', criticVersion: null } : { status: 'not-run', criticVersion: null }
      claimBinding = claims.map((c) => ({ claimId: c.claimId, digest: contentDigest(c) }))

      const findings: ClaimFinding[] = []
      const consulted = new Map<string, Evidence>()
      for (const claim of claims) {
        // A claim that is not well-formed is rejected as such, without being checked further.
        const parsed = safeParseContract('Claim', claim)
        const check: ClaimCheck = parsed.ok ? checkClaim(parsed.value, store, caseState) : { verdict: 'reject', reasons: ['invalid-schema'], consulted: [] }
        for (const ev of check.consulted) consulted.set(ev.evidenceId, ev)
        findings.push({
          claimId: claim.claimId,
          layer: 'deterministic',
          verdict: check.verdict,
          reasons: check.reasons,
          evidenceIds: check.consulted.map((e) => e.evidenceId),
          explanationDigest: null,
        } as ClaimFinding)
      }
      const det = findings.some((f) => f.verdict === 'reject') ? 'reject' : 'pass'
      const status = det === 'reject' ? 'reject' : semantic.status === 'unavailable' ? 'unavailable' : 'pass'
      const checked = safeParseContract('VerificationResult', {
        ...base,
        status,
        deterministic: { status: det, verifierVersion: VERIFIER_VERSION },
        semantic,
        findings,
        binding: {
          method: DIGEST_METHOD,
          claims: claimBinding,
          evidence: [...consulted.values()].map((e) => ({ evidenceId: e.evidenceId, digest: contentDigest(e) })),
        },
      })
      if (checked.ok) return checked.value
    } catch {
      // Fall through to `unavailable`.
    }

    // Fail closed: "verifier unavailable", never a pass. It must parse too, or there is no result to give.
    if (base && claimBinding) {
      const unavailable = safeParseContract('VerificationResult', {
        ...base,
        status: 'unavailable',
        deterministic: { status: 'unavailable', verifierVersion: VERIFIER_VERSION },
        semantic,
        findings: [],
        binding: { method: DIGEST_METHOD, claims: claimBinding, evidence: [] },
      })
      if (unavailable.ok) return unavailable.value
    }
    throw new VerifierUnavailableError('No valid verification result can be built for this input (see the preconditions of createDeterministicVerifier).')
  }
}

/**
 * A store over a list of evidence items, FOR TESTS AND FIXTURES ONLY. It is not the trusted evidence
 * store, which A-05 owns, and nothing in production may build one from it. If an id is listed more than
 * once, the LAST item with that id is the one held, exactly like a Map built from the list; callers that
 * need one id to mean one item must not list conflicting duplicates. The verifier itself never trusts an
 * id alone: every finding binds the digest of the item it actually consulted.
 */
export function storeOf(items: readonly Evidence[]): TrustedEvidenceStore {
  const byId = new Map(items.map((e) => [e.evidenceId as string, e]))
  return { get: (id) => byId.get(id) }
}
