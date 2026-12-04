/**
 * Parcel id, fiscal year and an optional message. Validation errors are
 * worded here; the contract's own issues are never shown.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { btnPrimary } from '../../components/ui'
import { count, fiscalYearLabel, valuationDateLabel } from '../../lib/format'
import { MESSAGE_LIMIT, type StartInput, type StartResult } from '../useInvestigation'

/** How long typing must pause before the remaining count is announced. */
const ANNOUNCE_AFTER_MS = 1200

const REFUSALS = {
  'message-too-long': `Your message is longer than ${count(MESSAGE_LIMIT)} characters. Shorten it and try again.`,
  'check-parcel-id': 'Check the parcel ID: it is the 10 digits on your tax bill, including any zero at the start.',
  'no-transport': 'Assisted mode is not available in this version of Donna.',
  'choose-year': 'Choose the fiscal year printed on your tax bill.',
} as const

export function IntakeForm({
  busy,
  fiscalYears,
  onStart,
}: {
  busy: boolean
  fiscalYears: readonly number[]
  onStart: (input: StartInput) => StartResult
}) {
  const id = useId()
  const [parcelId, setParcelId] = useState('')
  const [fiscalYear, setFiscalYear] = useState('')
  const [message, setMessage] = useState('')
  const [refusal, setRefusal] = useState<keyof typeof REFUSALS | null>(null)
  const [announced, setAnnounced] = useState('')
  const parcelRef = useRef<HTMLInputElement>(null)
  const yearRef = useRef<HTMLSelectElement>(null)
  const messageRef = useRef<HTMLTextAreaElement>(null)

  const remaining = MESSAGE_LIMIT - message.length
  const countText =
    remaining >= 0
      ? `${count(message.length)} of ${count(MESSAGE_LIMIT)} characters used`
      : `${count(-remaining)} characters over the ${count(MESSAGE_LIMIT)} limit`

  // Announce the count once typing pauses, never per keystroke.
  useEffect(() => {
    if (message.length === 0) return
    const timer = setTimeout(() => setAnnounced(countText), ANNOUNCE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [message.length, countText])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (fiscalYear === '') {
      setRefusal('choose-year')
      yearRef.current?.focus()
      return
    }
    const result = onStart({ parcelId, fiscalYear: Number(fiscalYear), message })
    if (result.ok) return setRefusal(null)
    setRefusal(result.reason)
    if (result.reason === 'message-too-long') messageRef.current?.focus()
    else parcelRef.current?.focus()
  }

  const errorId = `${id}-error`
  const field = 'mt-1 block w-full max-w-[28rem] rounded-xl border border-lines bg-surface px-3 py-2 text-ink'

  return (
    <form onSubmit={submit} noValidate aria-describedby={refusal ? errorId : undefined}>
      <div className="flex flex-col gap-4">
        <div>
          <label htmlFor={`${id}-parcel`} className="font-semibold">
            Parcel ID
          </label>
          <p id={`${id}-parcel-hint`} className="m-0 text-[0.9rem] text-muted">
            The 10 digits on your tax bill. Keep any zero at the start.
          </p>
          <input
            ref={parcelRef}
            id={`${id}-parcel`}
            className={`${field} tnum`}
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={parcelId}
            onChange={(e) => setParcelId(e.target.value)}
            aria-describedby={`${id}-parcel-hint`}
            aria-invalid={refusal === 'check-parcel-id' || undefined}
          />
        </div>

        <div>
          <label htmlFor={`${id}-year`} className="font-semibold">
            Fiscal year on your tax bill
          </label>
          <select
            ref={yearRef}
            id={`${id}-year`}
            className={field}
            value={fiscalYear}
            onChange={(e) => setFiscalYear(e.target.value)}
            aria-invalid={refusal === 'choose-year' || undefined}
          >
            <option value="">Choose a year</option>
            {fiscalYears.map((fy) => (
              <option key={fy} value={fy}>
                {fiscalYearLabel(fy)} (valued as of {valuationDateLabel(fy)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`${id}-message`} className="font-semibold">
            Anything Donna should know (optional)
          </label>
          <p id={`${id}-message-hint`} className="m-0 text-[0.9rem] text-muted">
            Please do not type names, phone numbers or account details. Up to {count(MESSAGE_LIMIT)}{' '}
            characters.
          </p>
          <textarea
            ref={messageRef}
            id={`${id}-message`}
            className={`${field} min-h-[6rem]`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-describedby={`${id}-message-hint`}
            aria-invalid={refusal === 'message-too-long' || undefined}
          />
          {/* Visible count, updated as you type. Screen readers get the sentence below instead. */}
          <p aria-hidden="true" className={`tnum m-0 mt-1 text-[0.88rem] ${remaining < 0 ? 'font-semibold text-ink' : 'text-muted'}`}>
            {remaining < 0 ? '⚠ ' : ''}
            {countText}
          </p>
          <p className="sr-only" aria-live="polite" data-testid="message-count-announcement">
            {announced}
          </p>
        </div>

        {refusal ? (
          <p id={errorId} role="alert" className="m-0 rounded-xl border border-bad bg-bad-soft px-4 py-3 text-ink">
            <strong>Not sent.</strong> {REFUSALS[refusal]}
          </p>
        ) : null}

        <p className="m-0">
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy ? 'A check is running' : 'Start the check'}
          </button>
        </p>
      </div>
    </form>
  )
}
