/**
 * Parcel id and fiscal year. There is deliberately no free-text box: the
 * server never passes a homeowner's own words to the model, so a box would
 * collect text that goes nowhere. Validation errors are worded here; the
 * contract's own issues are never shown.
 */
import { useId, useRef, useState, type FormEvent } from 'react'
import { btnPrimary } from '../../components/ui'
import { fiscalYearLabel, valuationDateLabel } from '../../lib/format'
import type { StartInput, StartResult } from '../useInvestigation'

const REFUSALS = {
  'no-consent': 'Agree to send your details above before starting a check.',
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
  const [refusal, setRefusal] = useState<keyof typeof REFUSALS | null>(null)
  const parcelRef = useRef<HTMLInputElement>(null)
  const yearRef = useRef<HTMLSelectElement>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (fiscalYear === '') {
      setRefusal('choose-year')
      yearRef.current?.focus()
      return
    }
    const result = onStart({ parcelId, fiscalYear: Number(fiscalYear) })
    if (result.ok) return setRefusal(null)
    setRefusal(result.reason)
    parcelRef.current?.focus()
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

        <p className="m-0 max-w-[60ch] text-[0.95rem] text-muted">
          There is no message box. When Donna needs something from you, it asks a question on this
          page, and your answer to that question is what reaches the check.
        </p>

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
