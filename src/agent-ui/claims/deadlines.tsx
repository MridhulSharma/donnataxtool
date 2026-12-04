/**
 * Renderers for dates and the fee. A wrong filing date costs a homeowner the
 * whole year, so these fail closed:
 *
 *   filing-deadline  The deadline is read through filingDeadlineForFiscalYear,
 *                    and whether the window is open through filingWindow. The
 *                    claim's date is printed only when it IS the date the
 *                    function gives. If the function abstains, or the two
 *                    disagree, no date is printed at all. A presumed date is
 *                    never printed without the word "presumed" beside it.
 *   appeal-timeline  Dates run from the FILING DATE. One is printed only when
 *                    the cited timeline evidence was computed from a filing
 *                    date, and the claim, that evidence and appealTimeline()
 *                    all give the same day.
 *
 * All dates are Boston calendar days, formatted without any time zone shift.
 */
import { appealTimeline, filingDeadlineForFiscalYear, filingWindow, parseISO, toISO } from '../../lib/deadline'
import { atbRollReason } from '../../lib/holidays'
import { fiscalYearLabel, longDate, money, months, prettyDate } from '../../lib/format'
import { ASSESSORS_MONTHS, ATB_MONTHS, PASSED_PRESUMED_NOTE } from '../../lib/legal'
import { ABSTENTION_WORDS, BASIS_WORDS } from '../words'
import { citedOfType, type ClaimProps } from './context'
import { ATB_UNRESOLVED_WORDS, CLOSED_DAY_WORDS, closedDays } from './vocab'

function ReviewLink() {
  return (
    <a href="#/review" className="font-semibold text-brand underline underline-offset-2">
      what a navigator or clinic reviewer sees
    </a>
  )
}

export function FilingDeadlineView({ claim, ctx }: ClaimProps<'filing-deadline'>) {
  const fy = fiscalYearLabel(claim.fiscalYear)
  const deadline = filingDeadlineForFiscalYear(claim.fiscalYear, ctx.bill)

  if (deadline.status === 'undetermined') {
    return (
      <p className="m-0" data-deadline="abstained">
        <strong>No filing deadline can be stated for {fy} from the bill facts available.</strong>{' '}
        {ABSTENTION_WORDS[deadline.reason]} Check the due date printed on your actual tax bill, and have a navigator check
        it with you: see <ReviewLink />.
      </p>
    )
  }

  if (toISO(deadline.date) !== claim.date) {
    return (
      <p className="m-0" data-deadline="disagrees">
        <strong>The filing deadline for {fy} is not shown.</strong> The date in this result does not match the date
        Donna’s deadline rules give, so neither is shown. Check the due date printed on your actual tax bill, and have a
        navigator check it with you: see <ReviewLink />.
      </p>
    )
  }

  const presumed = deadline.basis === 'presumed-february-1'
  const date = longDate(deadline.date)
  const window = ctx.asOf ? filingWindow(claim.fiscalYear, ctx.asOf, ctx.bill) : null
  let windowWords: string | null = null
  if (window) {
    switch (window.timing) {
      case 'upcoming':
        windowWords = 'This filing window is open.'
        break
      case 'due-today':
        windowWords = 'Today is the last day of this filing window.'
        break
      case 'passed':
        windowWords = presumed ? `This presumed date has passed. ${PASSED_PRESUMED_NOTE}` : 'This filing window has closed.'
        break
      case 'undetermined':
        windowWords = null // unreachable: the deadline above is determined
        break
    }
  }

  return (
    <>
      <p className="m-0" data-deadline={deadline.basis}>
        <strong>{presumed ? 'Presumed filing deadline' : 'Filing deadline'} for {fy}:</strong>{' '}
        <span className="tnum">{date}</span>
        {presumed ? ' (presumed)' : ''} (Boston date). {BASIS_WORDS[deadline.basis]}
      </p>
      {deadline.rolled ? (
        <p className="m-0 mt-1">
          The ordinary date, {longDate(deadline.nominal)}, falls on {closedDays(deadline.rolledPast)}, so the deadline moves
          to the next day City Hall is open.
        </p>
      ) : null}
      {windowWords ? <p className="m-0 mt-1">{windowWords}</p> : null}
    </>
  )
}

export function AppealTimelineView({ claim, ctx }: ClaimProps<'appeal-timeline'>) {
  const evidence = citedOfType(claim, ctx, 'appeal-timeline')
  const jurisdictional = 'Both time limits are jurisdictional. Have a navigator check these dates: see '
  if (!evidence || evidence.data.status !== 'computed') {
    return (
      <p className="m-0" data-timeline="awaiting">
        <strong>No dates after filing yet.</strong> They run from the day you file your application, not from the filing
        deadline, so none can be given until you have filed. {jurisdictional}
        <ReviewLink />.
      </p>
    )
  }
  const t = evidence.data
  // Recomputed through the deadline rules from the filing date the evidence carries. A date is
  // printed only if the claim, its evidence and appealTimeline() all give the same day.
  const filedOn = parseISO(t.filedOn)
  const deniedOn = t.writtenDenialOn ? parseISO(t.writtenDenialOn) : null
  const rules = filedOn ? appealTimeline({ filedOn, deniedOn }) : null
  const evidenceDate = claim.milestone === 'deemed-denial' ? t.deemedDeniedOn : t.atbPetitionBy
  const rulesDay = rules ? (claim.milestone === 'deemed-denial' ? rules.deemedDeniedOn : rules.atbPetitionBy) : null
  const day = parseISO(claim.date)
  if (!day || !rules || !rulesDay || evidenceDate !== claim.date || toISO(rulesDay) !== claim.date) {
    return (
      <p className="m-0" data-timeline="disagrees">
        <strong>This date is not shown.</strong> It does not match the deadline rules for the filing date it rests on. Have
        a navigator work it out with you: see <ReviewLink />.
      </p>
    )
  }

  if (claim.milestone === 'deemed-denial') {
    return (
      <>
        <p className="m-0">
          <strong>Deemed denied on:</strong> <span className="tnum">{longDate(day)}</span> (Boston date), if the assessors have
          not acted by then.
        </p>
        <p className="m-0 mt-1">
          That is {months(ASSESSORS_MONTHS)} from the day you filed, <span className="tnum">{prettyDate(t.filedOn)}</span>{' '}
          (the date you gave us). {jurisdictional}
          <ReviewLink />.
        </p>
      </>
    )
  }

  // Why the last day moved, if it did, and whether it is only provisional: both from appealTimeline().
  const from = rules.atbCountedFrom === 'written-denial' ? t.writtenDenialOn : t.deemedDeniedOn
  const nominal = rules.atbPetitionNominal
  const reason = nominal && toISO(nominal) !== claim.date ? atbRollReason(nominal) : null
  const unresolved = rules.atbPetitionUnresolved
  return (
    <>
      <p className="m-0">
        <strong>Last day to petition the Appellate Tax Board:</strong> <span className="tnum">{longDate(day)}</span> (Boston
        date).
      </p>
      <p className="m-0 mt-1">
        {rules.atbCountedFrom === 'written-denial' && from ? (
          <>
            That is {months(ATB_MONTHS)} from the written denial dated <span className="tnum">{prettyDate(from)}</span>.
          </>
        ) : rules.atbCountedFrom === 'deemed-denial' && from ? (
          <>
            That is {months(ATB_MONTHS)} from the deemed denial on <span className="tnum">{prettyDate(from)}</span>, which is{' '}
            {months(ASSESSORS_MONTHS)} after the day you filed, <span className="tnum">{prettyDate(t.filedOn)}</span> (the date
            you gave us).
          </>
        ) : (
          <>
            Counted from the day you filed, <span className="tnum">{prettyDate(t.filedOn)}</span> (the date you gave us).
          </>
        )}
      </p>
      {nominal && reason ? (
        <p className="m-0 mt-1">
          The {months(ATB_MONTHS)} end on {longDate(nominal)}, which is {CLOSED_DAY_WORDS[reason]}, so the last day moves to
          the next business day.
        </p>
      ) : null}
      {unresolved.length > 0 ? (
        <p className="m-0 mt-1">
          Treat this as the last safe day. {unresolved.map((r) => ATB_UNRESOLVED_WORDS[r]).join(' ')}
        </p>
      ) : null}
      <p className="m-0 mt-1">
        {jurisdictional}
        <ReviewLink />.
      </p>
    </>
  )
}

export function AppealFee({ claim }: ClaimProps<'appeal-fee'>) {
  return (
    <p className="m-0">
      <strong>Appellate Tax Board entry fee ({fiscalYearLabel(claim.fiscalYear)}):</strong>{' '}
      <span className="tnum">{money(claim.value.amount)}</span>, from the Board’s fee schedule, which is set by the assessed
      value.
    </p>
  )
}
