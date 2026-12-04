/**
 * The interactive part of #/assist, loaded only when that route is opened so
 * the manual tool's first paint never carries the contracts or this code.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { btnSecondary } from '../components/ui'
import { nextFilingDeadline, useToday } from '../lib/deadline'
import { ConsentPanel } from './components/ConsentPanel'
import { IntakeForm } from './components/IntakeForm'
import { Dossier } from './components/Dossier'
import { Progress } from './components/Progress'
import { QuestionPanel } from './components/QuestionPanel'
import { Transcript } from './components/Transcript'
import { defaultAgentUrl, httpTransport } from './httpTransport'
import { ERROR_MESSAGE, offerTransportRetry, statementsWere } from './progress'
import type { AgentTransport } from './transport'
import { isSynthetic, useInvestigation, type IntakeState, type StartInput } from './useInvestigation'
import { TRANSPORT_WORDS, statements } from './words'

export default function AssistBody({ transport }: { transport?: AgentTransport }) {
  const active = useMemo(() => transport ?? httpTransport(), [transport])
  // Building the transport sends nothing; useInvestigation refuses to start one without consent.
  const { state, start, answer, cancel, setConsent, clear } = useInvestigation(active)
  // The details of the last check started, so a retry sends exactly the same request.
  const lastInput = useRef<StartInput | null>(null)
  const startCheck = useCallback(
    (input: StartInput) => {
      const result = start(input)
      if (result.ok) lastInput.current = input
      return result
    },
    [start],
  )
  const retry = useCallback(() => {
    if (lastInput.current) start(lastInput.current)
  }, [start])
  // After clearing, the button pressed is gone; focus goes to the consent question that replaces it.
  const [clears, setClears] = useState(0)
  const clearSession = useCallback(() => {
    lastInput.current = null
    clear()
    setClears((n) => n + 1)
  }, [clear])
  const today = useToday()
  // The year the next deadline belongs to, and the one before it: the homeowner picks the one on their bill.
  const fiscalYears = useMemo(() => {
    const next = nextFilingDeadline(today).fiscalYear
    return [next, next - 1]
  }, [today])

  const open = state.connection === 'open'
  const pending = open ? state.investigation.question : null
  const ended = endedQuietly(state)
  const error = state.transportError

  // Answering a question removes the panel the homeowner was in, and focus would fall to the
  // page itself. Put it on the progress heading, where the next step appears. Only focus that
  // was lost is moved: a result never takes focus, it is announced by the status line.
  const progressHeading = useRef<HTMLHeadingElement>(null)
  const asking = pending !== null
  const wasAsking = useRef(asking)
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body
    if (wasAsking.current && !asking && lost) progressHeading.current?.focus()
    wasAsking.current = asking
  }, [asking])

  return (
    <div className="flex flex-col gap-6">
      {isSynthetic(state.investigation) ? <SampleDataBanner /> : null}

      {state.consent === 'given' ? (
        <section aria-labelledby="assist-start-h" className="rounded-card border border-lines bg-surface p-5 shadow-card sm:p-6">
          <h2 id="assist-start-h" className="m-0 text-[1.3rem]">
            Start a check
          </h2>
          <div className="mt-4">
            <IntakeForm busy={open} fiscalYears={fiscalYears} onStart={startCheck} />
          </div>
        </section>
      ) : (
        <ConsentPanel consent={state.consent} serverUrl={defaultAgentUrl()} clears={clears} onChoose={setConsent} />
      )}

      {pending ? <QuestionPanel pending={pending} fiscalYears={fiscalYears} onAnswer={answer} /> : null}

      <section aria-labelledby="assist-progress-h" className="rounded-card border border-lines bg-surface p-5 shadow-card sm:p-6">
        <h2 id="assist-progress-h" ref={progressHeading} tabIndex={-1} className="m-0 text-[1.3rem]">
          What Donna has done
        </h2>
        <p role="status" className="m-0 mt-2 font-semibold" data-testid="assist-status">
          {statusSentence(state)}
        </p>
        {ended || (error && offerTransportRetry(error.code, error.server)) ? (
          <p className="m-0 mt-3">
            <button type="button" className={btnSecondary} onClick={retry}>
              {ended ? 'Start the check again' : 'Try the check again'}
            </button>
          </p>
        ) : null}
        {open ? (
          <p className="m-0 mt-3">
            <button type="button" className={btnSecondary} onClick={cancel}>
              Cancel this check
            </button>
          </p>
        ) : null}
        {state.consent !== 'unasked' || state.connection !== 'idle' ? (
          <>
            <p className="m-0 mt-3">
              <button type="button" className={btnSecondary} onClick={clearSession}>
                Clear this session
              </button>
            </p>
            <p className="m-0 mt-2 text-[0.9rem] text-muted">
              Clearing stops any check that is running and forgets it, its transcript and your
              agreement to send.
            </p>
          </>
        ) : null}
        <div className="mt-4">
          <Progress investigation={state.investigation} ended={ended} onRetry={retry} />
        </div>
        {state.transcript.length > 0 ? (
          <div className="mt-4">
            <Transcript entries={state.transcript} />
          </div>
        ) : null}
      </section>

      {state.investigation.result ? (
        <Dossier
          result={state.investigation.result}
          asOf={state.investigation.session?.asOf ?? null}
          ended={ended}
          onRetry={retry}
        />
      ) : null}
    </div>
  )
}

/**
 * The session ended with no terminal event, no error and no cancel: the
 * server closed the stream (or sent a 204). Nothing more will arrive, so this
 * is neither still running nor a failure. When every claim was rejected this
 * is the only way the contract can say so.
 */
function endedQuietly(state: IntakeState): boolean {
  return state.connection === 'closed' && !state.transportError && !state.stoppedByUser && !state.investigation.closed
}

function endedSentence(state: IntakeState): string {
  const inv = state.investigation
  if (inv.phase === 'idle') return 'Ended: the assisted service sent nothing back, so nothing was checked.'
  if (inv.result?.kind === 'partial') {
    const withheld = inv.result.incomplete.withheldClaimCount
    if (inv.result.claims.length === 0) {
      return withheld === 1
        ? 'Ended: Donna could not confirm its 1 statement against the evidence, so it is not shown.'
        : `Ended: Donna could not confirm any of its ${statements(withheld)} against the evidence, so none is shown.`
    }
    return `Finished with gaps: ${statementsWere(withheld)} not confirmed and ${withheld === 1 ? 'is' : 'are'} not shown.`
  }
  return 'Ended before Donna confirmed anything. The evidence listed is not a conclusion.'
}

/** One sentence for each distinct state: empty, working, waiting, finished, ended, stopped, failed. Never colour alone. */
function statusSentence(state: IntakeState): string {
  const { investigation: inv, connection, transportError } = state
  if (state.stoppedByUser) return 'Stopped: you cancelled this check. Nothing more will arrive.'
  if (transportError) {
    const { code, server } = transportError
    // A server error is worded from its own ErrorCode, never shown as the code.
    const detail = code === 'server-error' && server ? ` ${ERROR_MESSAGE[server.code].text}` : ''
    const retry = offerTransportRetry(code, server) ? ' You can try again.' : ''
    return `Stopped: ${TRANSPORT_WORDS[code]}${detail}${retry}`
  }
  if (connection === 'idle') {
    return state.consent === 'given'
      ? 'Nothing checked yet. Enter a parcel ID above to start.'
      : 'Nothing checked yet, and nothing sent.'
  }
  if (endedQuietly(state)) return endedSentence(state)
  switch (inv.phase) {
    case 'idle':
      return 'Working: waiting for the first reply.'
    case 'working':
      return 'Working: looking at the public records.'
    case 'awaiting-clarification':
      return 'Waiting for you: answer the question above to continue.'
    case 'verifying':
      return 'Working: checking each statement against the evidence.'
    case 'partial': {
      const withheld = inv.result?.kind === 'partial' ? inv.result.incomplete.withheldClaimCount : 0
      return `Partly done: ${statements(withheld)} still being checked.`
    }
    case 'complete':
      return `Finished: ${statements(inv.result?.claims.length ?? 0)} checked and confirmed. They are shown under What Donna found.`
    case 'failed':
      return 'Stopped: the check could not finish. The message below says why.'
    case 'cancelled':
      return 'Stopped: this check was cancelled.'
  }
}

function SampleDataBanner() {
  return (
    <div role="alert" className="rounded-card border-4 border-warn bg-warn-soft px-5 py-4 text-ink">
      <p className="m-0 text-[1.2rem] font-bold uppercase tracking-[0.06em]">⚠ Sample data</p>
      <p className="m-0 mt-1">
        Everything below is made-up test data, not real City of Boston records. Do not use it for
        any decision or filing.
      </p>
    </div>
  )
}
