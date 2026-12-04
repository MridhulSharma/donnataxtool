/**
 * The interactive part of #/assist, loaded only when that route is opened so
 * the manual tool's first paint never carries the contracts or this code.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { btnSecondary } from '../components/ui'
import { nextFilingDeadline, useToday } from '../lib/deadline'
import { ConsentPanel } from './components/ConsentPanel'
import { IntakeForm } from './components/IntakeForm'
import { Dossier } from './components/Dossier'
import { Progress } from './components/Progress'
import { QuestionPanel } from './components/QuestionPanel'
import { Transcript } from './components/Transcript'
import { defaultAgentUrl, httpTransport } from './httpTransport'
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
        <h2 id="assist-progress-h" className="m-0 text-[1.3rem]">
          What Donna has done
        </h2>
        <p role="status" className="m-0 mt-2 font-semibold" data-testid="assist-status">
          {statusSentence(state)}
        </p>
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
          <Progress investigation={state.investigation} onRetry={retry} />
        </div>
        {state.transcript.length > 0 ? (
          <div className="mt-4">
            <Transcript entries={state.transcript} />
          </div>
        ) : null}
      </section>

      {state.investigation.result ? (
        <Dossier result={state.investigation.result} asOf={state.investigation.session?.asOf ?? null} onRetry={retry} />
      ) : null}
    </div>
  )
}

/** One sentence for each distinct state: empty, working, waiting, finished, stopped, failed. Never colour alone. */
function statusSentence(state: IntakeState): string {
  const { investigation: inv, connection, transportError } = state
  if (state.stoppedByUser) return 'Stopped: you cancelled this check. Nothing more will arrive.'
  if (transportError) {
    const server = transportError.server?.retryable ? ' You can try again.' : ''
    return `Stopped: ${TRANSPORT_WORDS[transportError.code]}${server}`
  }
  if (connection === 'idle') {
    return state.consent === 'given'
      ? 'Nothing checked yet. Enter a parcel ID above to start.'
      : 'Nothing checked yet, and nothing sent.'
  }
  switch (inv.phase) {
    case 'idle':
      return connection === 'open' ? 'Working: waiting for the first reply.' : 'Stopped: no reply arrived.'
    case 'working':
      return connection === 'open' ? 'Working: looking at the public records.' : 'Stopped before finishing.'
    case 'awaiting-clarification':
      return 'Waiting for you: answer the question above to continue.'
    case 'verifying':
      return 'Working: checking each statement against the evidence.'
    case 'partial': {
      const withheld = inv.result?.kind === 'partial' ? inv.result.incomplete.withheldClaimCount : 0
      return connection === 'open'
        ? `Partly done: ${statements(withheld)} still being checked.`
        : `Finished with gaps: ${statements(withheld)} could not be confirmed and are not shown.`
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
