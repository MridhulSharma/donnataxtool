/**
 * What the investigation is doing: one step per tool call, then the check of
 * the statements, then how it ended. Worded only from codes, through
 * ../progress; nothing here renders an id or anything the agent wrote. (A
 * tool call id is used as a React key, which never reaches the DOM.)
 *
 * The panel is one polite live region, so a new step, a step that finishes and
 * the way the check ended are each announced as they appear. The spinner on a
 * running step is decoration: it is aria-hidden, and the word beside it
 * ("In progress") says the same thing.
 */
import type { ReactNode } from 'react'
import { btnSecondary } from '../../components/ui'
import {
  CANCEL_REASON,
  ERROR_MESSAGE,
  OUTCOME_RESULT,
  STEP_STATE,
  TOOL_ACTIVITY,
  offerRetry,
  statementsAre,
  statementsWere,
} from '../progress'
import type { InvestigationState, ToolStep } from '../types'
import { statements } from '../words'

type Mark = 'running' | 'done' | 'other'

/** Icons are aria-hidden: the state word next to them carries the meaning. */
function Icon({ mark }: { mark: Mark }) {
  if (mark === 'running') return <span className="step-spinner" aria-hidden="true" />
  return (
    <span aria-hidden="true" className="step-icon">
      {mark === 'done' ? '✓' : '–'}
    </span>
  )
}

function Row({ mark, state, children }: { mark: Mark; state: string; children: ReactNode }) {
  return (
    <li className="step-item flex items-start gap-3 rounded-xl border border-lines bg-paper px-4 py-3 text-[0.95rem]">
      <Icon mark={mark} />
      <p className="m-0">
        <strong>{state}:</strong> {children}
      </p>
    </li>
  )
}

function markOf(status: ToolStep['status']): Mark {
  if (status === 'running') return 'running'
  return status === 'success' ? 'done' : 'other'
}

export function Progress({
  investigation,
  ended = false,
  onRetry,
}: {
  investigation: InvestigationState
  /** The stream closed with no terminal event: nothing more will arrive, so nothing is "still being checked". */
  ended?: boolean
  onRetry: () => void
}) {
  const { tools, phase, claimsBeingChecked, result, failure, cancellation } = investigation
  if (tools.length === 0 && claimsBeingChecked === null && !failure && !cancellation) return null
  const checking = phase === 'verifying'

  return (
    <div aria-live="polite" className="step-list flex flex-col gap-3" data-testid="assist-progress">
      {tools.length > 0 || claimsBeingChecked !== null ? (
        <ol aria-label="Steps Donna has taken" className="m-0 flex list-none flex-col gap-2 p-0">
          {tools.map((step) => (
            <Row key={step.toolCallId} mark={markOf(step.status)} state={STEP_STATE[step.status]}>
              {TOOL_ACTIVITY[step.tool]}.{step.status === 'running' ? null : ` ${OUTCOME_RESULT[step.status]}`}
            </Row>
          ))}
          {claimsBeingChecked !== null ? (
            <Row mark={checking ? 'running' : 'done'} state={checking ? STEP_STATE.running : STEP_STATE.success}>
              {checking ? 'Checking' : 'Checked'} {statements(claimsBeingChecked)} against the evidence.
            </Row>
          ) : null}
        </ol>
      ) : null}

      {result?.kind === 'partial' ? (
        <p className="m-0 rounded-xl border border-lines bg-paper px-4 py-3" data-testid="assist-partial">
          {partialWords(result.incomplete.withheldClaimCount, result.claims.length, ended)}
        </p>
      ) : null}

      {failure ? (
        <div className="rounded-xl border border-[var(--bad)] bg-[var(--bad-soft)] px-4 py-3 text-ink" data-testid="assist-failure">
          <p className="m-0">
            <strong>Stopped: the check could not finish.</strong> {ERROR_MESSAGE[failure.code].text}
          </p>
          {offerRetry(failure) ? (
            <p className="m-0 mt-3">
              <button type="button" className={btnSecondary} onClick={onRetry}>
                Try the check again
              </button>
            </p>
          ) : (
            <p className="m-0 mt-2">Trying again will not help with this one. The step-by-step tool below still works.</p>
          )}
        </div>
      ) : null}

      {cancellation ? (
        <p className="m-0 rounded-xl border border-lines bg-paper px-4 py-3" data-testid="assist-cancelled">
          <strong>Cancelled.</strong> {CANCEL_REASON[cancellation.reason]} Nothing went wrong. You can start a
          new check whenever you like.
        </p>
      ) : null}
    </div>
  )
}

function partialWords(withheld: number, shown: number, ended: boolean): ReactNode {
  const verb = withheld === 1 ? 'is' : 'are'
  if (!ended) {
    return (
      <>
        <strong>Partly checked.</strong> Only the statements shown are verified. {statementsAre(withheld)} still being
        checked and {verb} not shown.
      </>
    )
  }
  if (shown === 0) {
    return (
      <>
        <strong>Nothing confirmed.</strong> {statementsWere(withheld)} withheld because Donna could not confirm{' '}
        {withheld === 1 ? 'it' : 'them'} against the evidence.
      </>
    )
  }
  return (
    <>
      <strong>Finished with gaps.</strong> Only the statements shown are verified. {statementsWere(withheld)} not
      confirmed and {verb} not shown.
    </>
  )
}
