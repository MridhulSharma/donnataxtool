/**
 * @vitest-environment happy-dom
 *
 * The published result: claims worded from typed fields, explanations only
 * with their own approval, evidence numbered and labelled, and the filing
 * deadline never printed when the deadline rules decline to give one.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contentDigest,
  safeParseContract,
  type Claim,
  type ClaimType,
  type Evidence,
} from '../../../shared/contracts'
// Tests sit outside the app's module graph; the acceptance checks name these fixtures.
import { loadFixture } from '../../../shared/fixtures'
import { addDays, appealTimeline, filingDeadlineForFiscalYear, toISO, type ActualBillFacts, type CalendarDay } from '../../lib/deadline'
import { atbRollReason } from '../../lib/holidays'
import { count, longDate, money, prettyDate, sqft } from '../../lib/format'
import { ClaimView } from '../claims/ClaimView'
import type { DossierContext } from '../claims/context'
import { CLAIM_RENDERERS, type ClaimRenderers } from '../claims/registry'
import { CLOSED_DAY_WORDS } from '../claims/vocab'
import { Dossier } from '../components/Dossier'
import type { PublishedResult } from '../types'
import { ABSTENTION_WORDS, BASIS_WORDS } from '../words'

afterEach(cleanup)

/** Any date a reader would recognise: "February 2, 2026", "Feb 2, 2026", "2026-02-02" or "2/2/2026". */
const ANY_DATE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec) \d{1,2}, \d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/
const ALL_DATES = new RegExp(ANY_DATE.source, 'g')
const ALL_MONEY = /\$\d{1,3}(,\d{3})*(\.\d+)?/g

const day = (iso: string): CalendarDay => {
  const [year, month, d] = iso.split('-').map(Number)
  return { year, month, day: d }
}

function published(id: string): PublishedResult {
  const e = loadFixture(id, 'AgentEvent')
  if (e.type === 'verified-result') return { kind: 'verified', claims: e.claims, evidence: e.evidence, verification: e.verification }
  if (e.type === 'partial-result') {
    return { kind: 'partial', claims: e.claims, evidence: e.evidence, verification: e.verification, incomplete: e.incomplete }
  }
  throw new Error(`${id} is not a published result`)
}

function renderDossier(result: PublishedResult, asOf: string | null = '2026-12-02', onRetry?: () => void) {
  render(<Dossier result={result} asOf={asOf} onRetry={onRetry} />)
  return screen.getByTestId('dossier')
}

/** The dossier's text with every approved explanation taken out. */
function textOutsideExplanations(root: HTMLElement): string {
  const copy = root.cloneNode(true) as HTMLElement
  copy.querySelectorAll('[data-explanation]').forEach((el) => el.remove())
  return copy.textContent ?? ''
}

function parseClaim(raw: Record<string, unknown>): Claim {
  const parsed = safeParseContract('Claim', raw)
  if (!parsed.ok) throw new Error(`test claim does not parse: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

function parseEvidence(raw: unknown): Evidence {
  const parsed = safeParseContract('Evidence', raw)
  if (!parsed.ok) throw new Error(`test evidence does not parse: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

function ctxWith(
  evidence: readonly Evidence[] = [],
  bill: ActualBillFacts = {},
  asOf = '2026-12-02',
  onRetry?: () => void,
  claims: readonly Claim[] = [],
): DossierContext {
  return {
    asOf: day(asOf),
    bill,
    claims,
    evidence: new Map(evidence.map((item, i) => [item.evidenceId, { item, number: i + 1 }])),
    onCite: () => undefined,
    onRetry,
  }
}

function renderClaim(claim: Claim, ctx: DossierContext = ctxWith()): HTMLElement {
  const { container } = render(
    <ul>
      <ClaimView claim={claim} verification={null} ctx={ctx} />
    </ul>,
  )
  return container
}

const deadlineClaim = (fiscalYear: number, date: string, timing: 'upcoming' | 'passed' = 'upcoming') =>
  parseClaim({
    claimId: 'clm_test_deadline',
    evidenceIds: ['ev_test_deadline'],
    type: 'filing-deadline',
    fiscalYear,
    date,
    dateType: 'abatement-filing-deadline',
    basis: 'due-date-of-first-actual-bill',
    timeZone: 'America/New_York',
    timing,
    confirmOnBill: true,
  })

/* ------------------------------------------------------------------ *
 * Explanations: only with their own approval
 * ------------------------------------------------------------------ */

describe('explanations', () => {
  it('f14: the approved explanation is rendered, as plain text', () => {
    const result = published('f14-verified-result-event')
    const explained = result.claims.find((c) => c.explanation)!
    const root = renderDossier(result)
    const shown = root.querySelectorAll('[data-explanation]')
    expect(shown).toHaveLength(1)
    expect(shown[0].textContent).toContain(explained.explanation!.text)
  })

  it('an explanation whose digest does not match its finding is not rendered', () => {
    const result = structuredClone(published('f14-verified-result-event'))
    const explained = result.claims.find((c) => c.explanation)!
    explained.explanation = { untrusted: true, text: 'The assessment is far too high. Appeal now.' }
    const root = renderDossier(result)
    expect(root.querySelector('[data-explanation]')).toBeNull()
    expect(root.textContent).not.toContain('Appeal now')
  })

  it('a semantic layer status of pass with no finding for the claim does not approve its explanation', () => {
    const result = structuredClone(published('f14-verified-result-event'))
    if (!result.verification) throw new Error('f14 has a verification')
    result.verification.findings = result.verification.findings.filter((f) => f.layer !== 'semantic')
    expect(result.verification.semantic.status).toBe('pass')
    const root = renderDossier(result)
    expect(root.querySelector('[data-explanation]')).toBeNull()
  })

  it('figures never come from an explanation: mutating its numerals changes no rendered figure', () => {
    const original = published('f14-verified-result-event')
    const baseline = textOutsideExplanations(renderDossier(original))
    cleanup()

    // An approved explanation full of wrong numbers: re-approved, so it IS shown.
    const mutated = structuredClone(original)
    const explained = mutated.claims.find((c) => c.explanation)!
    explained.explanation = { untrusted: true, text: 'FY1999 assessed at $1 against a range of $2 to $3, valued March 3, 1999, due 1999-02-01.' }
    const finding = mutated.verification!.findings.find((f) => f.layer === 'semantic' && f.claimId === explained.claimId)!
    finding.explanationDigest = contentDigest(explained.explanation)

    const root = renderDossier(mutated)
    expect(root.querySelector('[data-explanation]')?.textContent).toContain('$1 against a range of $2')
    expect(textOutsideExplanations(root)).toBe(baseline)
  })
})

/* ------------------------------------------------------------------ *
 * Figures and dates: typed fields, through format.ts
 * ------------------------------------------------------------------ */

describe('figures and dates', () => {
  it('f14: every money and date string is what format.ts gives for a typed field', () => {
    const result = published('f14-verified-result-event')
    const root = renderDossier(result)
    const text = textOutsideExplanations(root)

    const byType = <T extends ClaimType>(t: T) => result.claims.find((c): c is Extract<Claim, { type: T }> => c.type === t)!
    const assessed = byType('assessed-value')
    const range = byType('estimated-value-range')
    const deadline = filingDeadlineForFiscalYear(byType('filing-deadline').fiscalYear)
    if (deadline.status !== 'determined') throw new Error('FY2026 has a presumed deadline')

    const expectedMoney = [
      money(assessed.value.amount),
      money(range.low.amount),
      money(range.high.amount),
      money(byType('difference-above-range').value.amount),
      money(byType('appeal-fee').value.amount),
    ]
    const expectedDates = [prettyDate(assessed.valuationDate), prettyDate(range.valuationDate), longDate(deadline.date), longDate(deadline.nominal)]

    for (const m of expectedMoney) expect(text).toContain(m)
    for (const m of text.match(ALL_MONEY) ?? []) expect(expectedMoney).toContain(m)
    for (const d of text.match(ALL_DATES) ?? []) expect(expectedDates.some((x) => x.includes(d))).toBe(true)
    expect(text).toContain(`${count(range.comparableCount)} comparable sales`)
  })

  it('every assessed value carries its fiscal year and January 1', () => {
    const root = renderDossier(published('f14-verified-result-event'))
    const row = root.querySelector('[data-claim-type="assessed-value"]')!
    expect(row.textContent).toContain('FY2026')
    expect(row.textContent).toContain(prettyDate('2025-01-01'))
  })

  it('an estimate shows its range, comparable count, confidence and the word estimate', () => {
    const root = renderDossier(published('f14-verified-result-event'))
    const row = root.querySelector('[data-claim-type="estimated-value-range"]')!.textContent ?? ''
    expect(row).toMatch(/estimate/i)
    expect(row).toContain(`${money(900000)} to ${money(1000000)}`)
    expect(row).toContain('6 comparable sales')
    expect(row).toMatch(/confidence: moderate/i)
  })

  it('calls the assessment high only for above-range', () => {
    const row = (position: string) => {
      cleanup()
      const claim = parseClaim({
        claimId: 'clm_test_position',
        evidenceIds: ['ev_test_position'],
        type: 'assessment-position',
        parcelId: '0109990000',
        fiscalYear: 2026,
        analysis: 'sales',
        position,
      })
      return renderClaim(claim, ctxWith([], {}, '2026-12-02', undefined, [rangeClaim('0109990000', 2026)])).textContent ?? ''
    }
    expect(row('above-range')).toMatch(/above the top of the range/)
    expect(row('within-range')).toMatch(/not shown as high/)
    expect(row('within-range')).not.toMatch(/above/)
    expect(row('below-range')).not.toMatch(/above/)
  })
})

/* ------------------------------------------------------------------ *
 * Fixture results
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Position needs its range: no verdict without the range it is measured against
 * ------------------------------------------------------------------ */

const rangeClaim = (parcelId: string, fiscalYear: number) =>
  parseClaim({
    claimId: 'clm_test_range',
    evidenceIds: ['ev_test_range'],
    type: 'estimated-value-range',
    parcelId,
    fiscalYear,
    valuationDate: `${fiscalYear - 1}-01-01`,
    low: { unit: 'USD', amount: 900000 },
    high: { unit: 'USD', amount: 1000000 },
    comparableCount: 6,
    confidence: 'moderate',
    label: 'estimate',
  })

const VERDICT = /\bhigh(er)?\b|\babove\b/i

describe('assessment position without its range', () => {
  it('f14 with its estimated-value-range removed: no high or above verdict anywhere, explanations included', () => {
    const result = structuredClone(published('f14-verified-result-event'))
    result.claims = result.claims.filter((c) => c.type !== 'estimated-value-range')
    expect(result.claims.some((c) => c.type === 'assessment-position' && c.position === 'above-range')).toBe(true)
    const root = renderDossier(result)
    expect(root.textContent).not.toMatch(VERDICT)
    const row = root.querySelector('[data-claim-type="assessment-position"]')!
    expect(row.getAttribute('data-verdict')).toBe('withheld')
    expect(row.textContent).toMatch(/comparison could not be shown/)
  })

  it('a range for another fiscal year or parcel does not license the verdict', () => {
    const position = parseClaim({
      claimId: 'clm_test_position',
      evidenceIds: ['ev_test_position'],
      type: 'assessment-position',
      parcelId: '0109990000',
      fiscalYear: 2026,
      analysis: 'sales',
      position: 'above-range',
    })
    for (const other of [rangeClaim('0109990000', 2025), rangeClaim('0109990001', 2026)]) {
      cleanup()
      const text = renderClaim(position, ctxWith([], {}, '2026-12-02', undefined, [position, other])).textContent
      expect(text).not.toMatch(VERDICT)
    }
  })

  it('a difference above the range is withheld the same way', () => {
    const difference = parseClaim({
      claimId: 'clm_test_difference',
      evidenceIds: ['ev_test_difference'],
      type: 'difference-above-range',
      parcelId: '0109990000',
      fiscalYear: 2026,
      value: { unit: 'USD', amount: 150000 },
    })
    const text = renderClaim(difference, ctxWith([], {}, '2026-12-02', undefined, [difference])).textContent ?? ''
    expect(text).not.toMatch(VERDICT)
    expect(text).not.toMatch(ALL_MONEY)
  })
})

describe('fixture results', () => {
  it('f09b: states both floor areas, each attributed, and reports the withheld statement', () => {
    const result = published('f09b-partial-result-conflict')
    const root = renderDossier(result)
    const stated = root.querySelector('[data-claim-type="homeowner-statement"]')!.textContent ?? ''
    const record = root.querySelector('[data-claim-type="recorded-attribute"]')!.textContent ?? ''
    expect(stated).toMatch(/^You told us:/)
    expect(stated).toContain(sqft(1100))
    expect(stated).toMatch(/not been checked/)
    expect(record).toMatch(/The City’s record/)
    expect(record).toContain(sqft(2800))
    expect(root.textContent).toContain('Only the statements shown are verified.')
    expect(root.textContent).toContain('1 statement is still being checked and is not shown.')
  })

  it('f18: shows found and needed, and no range, position or figure', () => {
    const root = renderDossier(published('f18-insufficient-sales-verified-result'))
    expect(root.textContent).toContain('2 found, 3 needed.')
    expect(root.querySelector('[data-claim-type="estimated-value-range"]')).toBeNull()
    expect(root.querySelector('[data-claim-type="assessment-position"]')).toBeNull()
    expect(root.textContent).not.toMatch(ALL_MONEY)
    expect(root.textContent).not.toMatch(/above the|within the range|below the range/)
  })

  it('f17a: renders a supported not-found', () => {
    const root = renderDossier(published('f17a-not-found-verified-result'))
    expect(root.textContent).toContain("This parcel is not in the City of Boston's assessment records for FY2026.")
  })

  it('evidence is numbered, labelled by provenance, carries its limitations, and a citation focuses it', () => {
    const root = renderDossier(published('f14-verified-result-event'))
    const items = within(root).getAllByText(/^Evidence \d+\.$/).map((el) => el.closest('li')!)
    expect(items.length).toBe(5)
    expect(items[0].textContent).toContain('[Public record]')
    expect(items[1].textContent).toContain('[Donna’s calculation]')
    expect(items[0].textContent).toContain('Sample data, not real City of Boston records.')

    fireEvent.click(within(root.querySelector('[data-claim-type="assessed-value"]') as HTMLElement).getByRole('button', { name: 'evidence 1' }))
    expect(document.activeElement).toBe(items[0])
  })
})

/* ------------------------------------------------------------------ *
 * Parcel lookup: the handoff's sentences, verbatim
 * ------------------------------------------------------------------ */

describe('parcel lookup outcomes', () => {
  const lookup = (conclusion: string, availableFiscalYears: number[] = []) =>
    parseClaim({
      claimId: 'clm_test_lookup',
      evidenceIds: ['ev_test_lookup'],
      type: 'parcel-lookup-outcome',
      parcelId: '0109990000',
      fiscalYear: 2026,
      conclusion,
      availableFiscalYears,
    })

  it('absent-from-authoritative-source', () => {
    const text = renderClaim(lookup('absent-from-authoritative-source')).textContent
    expect(text).toContain("This parcel is not in the City of Boston's assessment records for FY2026.")
  })

  it('requested-year-unavailable', () => {
    const text = renderClaim(lookup('requested-year-unavailable', [2025])).textContent
    expect(text).toContain(
      "FY2026 is not available from the sources Donna examined (the Allston records and the City's assessment records).",
    )
  })

  it('absence-not-established: its sentence, a retry, and never "not found" or anything about publication', () => {
    const onRetry = vi.fn()
    const container = renderClaim(lookup('absence-not-established'), ctxWith([], {}, '2026-12-02', onRetry))
    const text = container.textContent ?? ''
    expect(text).toContain('Donna could not confirm records for this parcel and fiscal year from the sources examined.')
    expect(text).not.toMatch(/not found|not in the/i)
    expect(text).not.toMatch(/publish|releas/i)
    fireEvent.click(within(container).getByRole('button', { name: /try the check again/i }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})

/* ------------------------------------------------------------------ *
 * Filing deadline: the phase's hardest gates
 * ------------------------------------------------------------------ */

describe('filing deadline', () => {
  it.each([
    [2026, '2026-02-02'],
    [2027, '2027-02-01'],
  ])('FY%i renders %s, as filingDeadlineForFiscalYear gives it', (fy, iso) => {
    const d = filingDeadlineForFiscalYear(fy)
    if (d.status !== 'determined') throw new Error('presumed deadlines are always determined')
    expect(toISO(d.date)).toBe(iso)
    const text = renderClaim(deadlineClaim(fy, iso, fy === 2026 ? 'passed' : 'upcoming')).textContent
    expect(text).toContain(longDate(d.date))
  })

  it('presumed-february-1: the date carries the word presumed and the instruction to check the bill', () => {
    const container = renderClaim(deadlineClaim(2027, '2027-02-01'))
    const line = container.querySelector('[data-deadline]')!
    expect(line.getAttribute('data-deadline')).toBe('presumed-february-1')
    expect(line.textContent).toContain(longDate(day('2027-02-01')))
    expect(line.textContent).toMatch(/presumed/i)
    expect(line.textContent).toMatch(/confirm the due date printed on your actual tax bill/i)
    expect(container.textContent).toMatch(/filing window is open/)
  })

  it('a passed presumed date says it is presumed, and that a late bill may still be open', () => {
    const container = renderClaim(deadlineClaim(2026, '2026-02-02', 'passed'))
    expect(container.textContent).toMatch(/presumed date has passed/)
    expect(container.textContent).toMatch(/navigator can check whether that year is open/)
    expect(container.textContent).not.toMatch(/window has closed/)
  })

  it('a rolled date says why it moved', () => {
    const text = renderClaim(deadlineClaim(2026, '2026-02-02', 'passed')).textContent
    expect(text).toContain(`The ordinary date, ${longDate(day('2026-02-01'))}, falls on a Sunday`)
  })

  it('bill-mailing-date: credited to the mailing date, not presumed', () => {
    const bill = { mailedOn: day('2027-01-10') }
    const d = filingDeadlineForFiscalYear(2027, bill)
    if (d.status !== 'determined') throw new Error('a late-mailed bill gives a date')
    expect(d.basis).toBe('bill-mailing-date')
    const container = renderClaim(deadlineClaim(2027, toISO(d.date)), ctxWith([], bill))
    const line = container.querySelector('[data-deadline]')!
    expect(line.textContent).toContain(longDate(d.date))
    expect(line.textContent).toContain(BASIS_WORDS['bill-mailing-date'])
    expect(container.textContent).not.toMatch(/presumed/i)
  })

  it('bill-due-date: credited to the printed due date, not presumed', () => {
    const bill = { dueOn: day('2027-02-01') }
    const d = filingDeadlineForFiscalYear(2027, bill)
    if (d.status !== 'determined') throw new Error('a consistent due date gives a date')
    expect(d.basis).toBe('bill-due-date')
    const container = renderClaim(deadlineClaim(2027, '2027-02-01'), ctxWith([], bill))
    expect(container.querySelector('[data-deadline]')!.textContent).toContain(BASIS_WORDS['bill-due-date'])
    expect(container.textContent).not.toMatch(/presumed/i)
  })

  it.each([
    ['bill-mailed-outside-fiscal-year', { mailedOn: day('2026-05-15') }],
    ['bill-due-date-inconsistent', { dueOn: day('2027-03-15') }],
    ['bill-facts-disagree', { mailedOn: day('2026-12-20'), dueOn: day('2027-05-03') }],
  ] as const)('%s: explains itself, points to the bill and review, and prints NO date', (reason, bill) => {
    expect(filingDeadlineForFiscalYear(2027, bill)).toEqual({ status: 'undetermined', fiscalYear: 2027, reason })
    const container = renderClaim(deadlineClaim(2027, '2027-02-01'), ctxWith([], bill))
    const text = container.textContent ?? ''
    expect(text).toContain('No filing deadline can be stated for FY2027 from the bill facts available.')
    expect(text).toContain(ABSTENTION_WORDS[reason])
    expect(text).toMatch(/your actual tax bill/)
    expect(container.querySelector('a[href="#/review"]')).not.toBeNull()
    expect(text).not.toMatch(ANY_DATE)
    expect(text).not.toMatch(/presumed|february 1/i)
  })

  it('a claimed date that the deadline rules do not give is not printed, and neither is theirs', () => {
    const container = renderClaim(deadlineClaim(2027, '2027-02-08'))
    expect(container.querySelector('[data-deadline]')!.getAttribute('data-deadline')).toBe('disagrees')
    expect(container.textContent).not.toMatch(ANY_DATE)
  })
})

/* ------------------------------------------------------------------ *
 * Appeal timeline: from the filing date, and nothing before one
 * ------------------------------------------------------------------ */

describe('appeal timeline', () => {
  const timelineClaim = (milestone: string, date: string, countedFrom: string, evidenceId: string) =>
    parseClaim({
      claimId: 'clm_test_timeline',
      evidenceIds: [evidenceId],
      type: 'appeal-timeline',
      parcelId: '2209990000',
      fiscalYear: 2027,
      milestone,
      date,
      countedFrom,
      timeZone: 'America/New_York',
    })
  const computedEvidence = () => {
    const tool = loadFixture('f11c-timeline-from-filing-date', 'ToolResult')
    if (tool.tool !== 'appealTimeline' || tool.result.status !== 'success') throw new Error('f11c is a successful timeline')
    return tool.result.evidence.find((e) => e.type === 'appeal-timeline')!
  }

  it('with no filing date, renders no fixed date at all', () => {
    const awaiting = loadFixture('f11d-timeline-awaiting-filing-date', 'Evidence')
    const container = renderClaim(timelineClaim('deemed-denial', '2027-04-20', 'filing-date', awaiting.evidenceId), ctxWith([awaiting]))
    expect(container.textContent).toMatch(/run from the day you file/)
    expect(container.textContent).toMatch(/jurisdictional/)
    expect(container.textContent).not.toMatch(ANY_DATE)
  })

  it('an insufficient-evidence timeline claim renders no date either', () => {
    const awaiting = loadFixture('f11d-timeline-awaiting-filing-date', 'Evidence')
    const claim = parseClaim({
      claimId: 'clm_test_awaiting',
      evidenceIds: [awaiting.evidenceId],
      type: 'insufficient-evidence',
      subject: 'appeal-timeline',
      found: null,
      needed: null,
    })
    expect(renderClaim(claim, ctxWith([awaiting])).textContent).not.toMatch(ANY_DATE)
  })

  it('from a filing date: the deemed denial is shown, counted from that date', () => {
    const evidence = computedEvidence()
    const container = renderClaim(timelineClaim('deemed-denial', '2027-04-20', 'filing-date', evidence.evidenceId), ctxWith([evidence]))
    expect(container.textContent).toContain(longDate(day('2027-04-20')))
    expect(container.textContent).toContain(`from the day you filed, ${prettyDate('2027-01-20')}`)
  })

  it('an ATB last day moved past a Sunday or holiday says why, as appealTimeline() gives it', () => {
    // Find a filing date whose ATB period ends on a closed day, using the deadline rules themselves.
    const base = computedEvidence()
    let filed = day('2027-01-04')
    let rules = appealTimeline({ filedOn: filed })
    while (toISO(rules.atbPetitionNominal!) === toISO(rules.atbPetitionBy!)) {
      filed = addDays(filed, 1)
      rules = appealTimeline({ filedOn: filed })
    }
    const evidence = parseEvidence({
      ...base,
      data: { ...base.data, filedOn: toISO(filed), deemedDeniedOn: toISO(rules.deemedDeniedOn!), atbPetitionBy: toISO(rules.atbPetitionBy!) },
    })
    const claim = timelineClaim('atb-petition-deadline', toISO(rules.atbPetitionBy!), 'deemed-denial', evidence.evidenceId)
    const text = renderClaim(claim, ctxWith([evidence])).textContent
    const reason = atbRollReason(rules.atbPetitionNominal!)!
    expect(text).toContain(longDate(rules.atbPetitionBy!))
    expect(text).toContain(`end on ${longDate(rules.atbPetitionNominal!)}, which is ${CLOSED_DAY_WORDS[reason]}`)
  })

  it('an ATB date the deadline rules do not give is not printed', () => {
    const base = computedEvidence()
    const wrong = '2027-07-21' // f11c's rules give 2027-07-20
    const evidence = parseEvidence({ ...base, data: { ...base.data, atbPetitionBy: wrong } })
    const container = renderClaim(timelineClaim('atb-petition-deadline', wrong, 'deemed-denial', evidence.evidenceId), ctxWith([evidence]))
    expect(container.querySelector('[data-timeline]')!.getAttribute('data-timeline')).toBe('disagrees')
    expect(container.textContent).not.toMatch(ANY_DATE)
  })
})

/* ------------------------------------------------------------------ *
 * Exhaustiveness
 * ------------------------------------------------------------------ */

describe('every claim type has a renderer', () => {
  it('the table covers the contract, and a new claim type would not compile', () => {
    const types: ClaimType[] = [
      'assessed-value',
      'estimated-value-range',
      'recorded-attribute',
      'comparable-count',
      'assessment-position',
      'difference-above-range',
      'record-discrepancy',
      'exemption-lead',
      'filing-deadline',
      'appeal-timeline',
      'appeal-fee',
      'legal-fact',
      'homeowner-statement',
      'insufficient-evidence',
      'parcel-lookup-outcome',
    ]
    expect(Object.keys(CLAIM_RENDERERS).sort()).toEqual([...types].sort())

    // Checked by `tsc -b` (npm run build): if the contract gained a claim type, the
    // renderer table would be missing a key. Simulated here with a widened union.
    type Widened = { readonly [T in ClaimType | 'future-claim']: unknown }
    // @ts-expect-error a table without a renderer for every type does not compile
    const widened: Widened = CLAIM_RENDERERS
    const complete: ClaimRenderers = CLAIM_RENDERERS
    expect(widened).toBe(complete)
  })

  it('a claim with no renderer renders nothing, not a blank row or a raw object', () => {
    const rogue = { claimId: 'clm_rogue', type: 'future-claim', evidenceIds: ['ev_x'] } as unknown as Claim
    const { container } = render(
      <ul>
        <ClaimView claim={rogue} verification={null} ctx={ctxWith()} />
      </ul>,
    )
    expect(container.querySelector('li')).toBeNull()
    expect(container.textContent).toBe('')
  })
})
