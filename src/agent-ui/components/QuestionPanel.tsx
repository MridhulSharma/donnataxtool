/**
 * One question from a `clarification-required` event, as a real form. The
 * question is worded here from `question.kind`; candidates are shown by
 * address and ZIP, never by id. Every control is native, so the whole panel
 * works from the keyboard: Tab between controls, arrows within the radio
 * group, Space to choose, Enter to send.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { btnPrimary, btnSecondary } from '../../components/ui'
import { fiscalYearLabel, titleCase } from '../../lib/format'
import type { PendingQuestion } from '../types'
import type { AnswerChoice } from '../useInvestigation'
import { QUESTION_WORDS } from '../words'

export function QuestionPanel({
  pending,
  fiscalYears,
  onAnswer,
}: {
  pending: PendingQuestion
  fiscalYears: readonly number[]
  onAnswer: (choice: AnswerChoice) => void
}) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const { question, candidates } = pending

  // The homeowner has to act, so focus comes here when a new question arrives.
  useEffect(() => {
    heading.current?.focus()
  }, [question.questionId])

  return (
    <section aria-labelledby={`${id}-h`} className="rounded-card border-2 border-brand bg-surface p-5 sm:p-6">
      <h2 id={`${id}-h`} ref={heading} tabIndex={-1} className="m-0 text-[1.3rem]">
        Donna needs an answer from you
      </h2>
      <div className="mt-3">
        <Answer key={question.questionId} pending={pending} candidates={candidates} fiscalYears={fiscalYears} onAnswer={onAnswer} />
      </div>
    </section>
  )
}

function Answer({
  pending,
  candidates,
  fiscalYears,
  onAnswer,
}: {
  pending: PendingQuestion
  candidates: PendingQuestion['candidates']
  fiscalYears: readonly number[]
  onAnswer: (choice: AnswerChoice) => void
}) {
  const id = useId()
  const [value, setValue] = useState('')
  const [missing, setMissing] = useState(false)
  const kind = pending.question.kind
  const legend = QUESTION_WORDS[kind]

  const send = (choice: AnswerChoice | null) => {
    if (!choice) return setMissing(true)
    onAnswer(choice)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    send(choiceFor(kind, value))
  }

  let body: ReactNode
  let actions: ReactNode = (
    <button type="submit" className={btnPrimary}>
      Send answer
    </button>
  )

  switch (kind) {
    case 'choose-parcel':
      body = (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {candidates.map((c, i) => (
            <li key={c.parcelId}>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name={`${id}-parcel`}
                  value={c.parcelId}
                  checked={value === c.parcelId}
                  onChange={() => setValue(c.parcelId)}
                  className="mt-1"
                />
                <span>
                  {titleCase(c.address)}
                  {c.zip ? `, ${c.zip}` : ''}
                  <span className="sr-only">, option {i + 1} of {candidates.length}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )
      actions = (
        <>
          {actions}
          <button type="button" className={btnSecondary} onClick={() => send({ kind: 'decline', declined: true } as AnswerChoice)}>
            None of these
          </button>
        </>
      )
      break
    case 'confirm-parcel':
    case 'confirm-owner-occupancy': {
      const yes = (v: boolean): AnswerChoice =>
        (kind === 'confirm-parcel' ? { kind: 'confirmation', confirmed: v } : { kind: 'owner-occupancy', occupies: v }) as AnswerChoice
      body =
        kind === 'confirm-parcel' && candidates[0] ? (
          <p className="m-0">
            {titleCase(candidates[0].address)}
            {candidates[0].zip ? `, ${candidates[0].zip}` : ''}
          </p>
        ) : null
      actions = (
        <>
          <button type="button" className={btnPrimary} onClick={() => send(yes(true))}>
            Yes
          </button>
          <button type="button" className={btnSecondary} onClick={() => send(yes(false))}>
            No
          </button>
        </>
      )
      break
    }
    case 'confirm-fiscal-year':
      body = (
        <select
          aria-labelledby={`${id}-legend`}
          className="mt-1 block rounded-xl border border-muted bg-surface px-3 py-2 text-ink"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          <option value="">Choose a year</option>
          {fiscalYears.map((fy) => (
            <option key={fy} value={fy}>
              {fiscalYearLabel(fy)}
            </option>
          ))}
        </select>
      )
      break
    case 'provide-filing-date':
    case 'provide-written-denial-date':
    case 'provide-bill-due-date':
      body = (
        <input
          type="date"
          aria-labelledby={`${id}-legend`}
          className="mt-1 block rounded-xl border border-muted bg-surface px-3 py-2 text-ink"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      )
      break
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <fieldset className="m-0 border-0 p-0">
        <legend id={`${id}-legend`} className="p-0 text-[1.05rem] font-semibold">
          {legend}
        </legend>
        <div className="mt-2">{body}</div>
      </fieldset>
      {missing ? (
        <p role="alert" className="m-0 mt-3 font-semibold">
          Choose or enter an answer first.
        </p>
      ) : null}
      <p className="m-0 mt-4 flex flex-wrap gap-2">{actions}</p>
    </form>
  )
}

/** The answer a form value stands for, or null when nothing usable was given. */
function choiceFor(kind: PendingQuestion['question']['kind'], value: string): AnswerChoice | null {
  if (value === '') return null
  switch (kind) {
    case 'choose-parcel':
      return { kind: 'parcel-choice', parcelId: value } as AnswerChoice
    case 'confirm-fiscal-year':
      return { kind: 'fiscal-year', fiscalYear: Number(value) }
    case 'provide-filing-date':
    case 'provide-written-denial-date':
    case 'provide-bill-due-date':
      return { kind: 'date', date: value } as AnswerChoice
    case 'confirm-parcel':
    case 'confirm-owner-occupancy':
      return null // answered by their own buttons
  }
}
